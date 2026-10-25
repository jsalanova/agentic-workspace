"""Terminal bridge that runs on the HOST (your Mac), not in Docker.

Opens a pty with Copilot CLI / Claude CLI / shell in the repo folder of an epic
and exposes it over WebSocket for xterm.js. It only listens on 127.0.0.1 and only opens
folders of repos registered in the workspace.

Usage: ./host/run.sh
"""
import asyncio
import fcntl
import json
import os
import pty
import itertools
import re
import shlex
import subprocess
import time
import uuid
import shutil
import signal
from pathlib import Path
import struct
import sys
import termios
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import httpx
import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Request, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

ROOT = Path(__file__).resolve().parent.parent
HOST_DIR = str(Path(__file__).resolve().parent)
API = os.environ.get("WORKSPACE_API", "http://127.0.0.1:8000")
PORT = int(os.environ.get("BRIDGE_PORT", "8765"))
ALLOWED_ORIGINS = {
    o.strip() for o in os.environ.get(
        "BRIDGE_ORIGINS", "http://localhost:8000,http://127.0.0.1:8000,http://localhost:5173"
    ).split(",")
}
ALLOWED_HOSTS = {"localhost", "127.0.0.1", "[::1]"}  # anti DNS-rebinding: the bridge opens shells on your Mac
CLIS = {"copilot": "copilot", "claude": "claude", "shell": os.environ.get("SHELL", "/bin/zsh")}

app = FastAPI(title="Agentic Workspace terminal bridge")
app.add_middleware(CORSMiddleware, allow_origins=sorted(ALLOWED_ORIGINS), allow_methods=["GET", "POST", "DELETE"])

# sid -> `tmux attach` client of a WebSocket (leader of its group via pty.fork); the real session lives in tmux.
SESSIONS: Dict[int, dict] = {}
SESSION_IDS = itertools.count(1)


def load_mounts() -> List[Tuple[str, str]]:
    """(container path, host path) pairs read from docker-compose.yml."""
    mounts = []
    text = (ROOT / "docker-compose.yml").read_text()
    for line in text.splitlines():
        m = re.match(r"\s*-\s*(\S+):(/repos\S*?)(?::\w+)?\s*$", line)
        if m and not line.lstrip().startswith("#"):
            mounts.append((m.group(2).rstrip("/"), os.path.expanduser(m.group(1))))
    return sorted(mounts, key=lambda p: -len(p[0]))


def to_host_path(container_path: str) -> Optional[str]:
    for cpath, hpath in load_mounts():
        if container_path == cpath or container_path.startswith(cpath + "/"):
            return hpath + container_path[len(cpath):]
    return None


# Sessions live in a DEDICATED tmux server (socket "aw-workspace", no user config):
# it shares no sessions, settings or shortcuts with your everyday tmux. The default server is never used.
TMUX = shutil.which("tmux")
TMUX_SOCKET = "aw-workspace"
SESSION_PREFIX = "aw-"
KEY_RE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")
TMUX_SETUP = [  # global options of the isolated server; the UI is xterm.js, so no status bar or prefix
    ["set-option", "-g", "status", "off"],
    ["set-option", "-g", "prefix", "None"],
    ["set-option", "-g", "mouse", "off"],
    ["set-option", "-g", "history-limit", "50000"],
    ["set-option", "-g", "escape-time", "0"],
    ["set-option", "-g", "window-size", "latest"],
    ["set-option", "-g", "default-terminal", "screen-256color"],
    ["set-option", "-ga", "terminal-features", ",xterm-256color:RGB"],
]


SECRET_NAME = re.compile(r"(TOKEN|SECRET|PASSW|PASSWD|API_?KEY|CREDENTIAL|PRIVATE|_KEY$|^AWS_|^NPM_CONFIG_)", re.I)
CLI_ENV_KEEP = re.compile(r"^(COPILOT_|GH_TOKEN$|GITHUB_TOKEN$|ANTHROPIC_|CLAUDE_)")  # the CLIs' own credentials


def agent_env() -> dict:
    """Agent environment: the bridge's own, minus variables that look like secrets (except Copilot/Claude ones)."""
    return {k: v for k, v in os.environ.items() if CLI_ENV_KEEP.match(k) or not SECRET_NAME.search(k)}


def tmux_env() -> dict:
    env = dict(agent_env(), TERM="xterm-256color")
    env.pop("TMUX", None)  # in case the bridge was launched from inside your tmux
    env.pop("TMUX_PANE", None)
    return env


def tmux_cmd(*args: str) -> List[str]:
    return [TMUX, "-L", TMUX_SOCKET, "-f", "/dev/null", *args]


def tmux_run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(tmux_cmd(*args), capture_output=True, text=True, env=tmux_env(), timeout=10)


def tmux_sessions() -> List[dict]:
    r = tmux_run("list-sessions", "-F", "#{session_name}\t#{session_created}\t#{session_attached}")
    out = []
    for line in r.stdout.splitlines() if r.returncode == 0 else []:
        name, created, attached = (line.split("\t") + ["", ""])[:3]
        if name.startswith(SESSION_PREFIX):
            out.append({"key": name[len(SESSION_PREFIX):], "created": int(created or 0), "attached": attached not in ("", "0")})
    return out


def tmux_has(name: str) -> bool:
    return tmux_run("has-session", "-t", f"={name}").returncode == 0


def tmux_kill(name: str):
    tmux_run("kill-session", "-t", f"={name}")


NET_DENY = ["shell(curl:*)", "shell(wget:*)", "shell(nc:*)"]  # the agent uses `aw`, not the API by hand (e.g. verify_command)
READ_ONLY_DENY = ["write", "shell(git commit:*)", "shell(git push:*)", "shell(git checkout:*)",
                  "shell(git reset:*)", "shell(rm:*)", "shell(sudo:*)"] + NET_DENY
DESTRUCTIVE_DENY = ["shell(git push:*)", "shell(git reset --hard:*)", "shell(git clean:*)", "shell(git branch -D:*)",
                    "shell(git checkout:*)", "shell(git switch:*)", "shell(rm -rf:*)", "shell(sudo:*)"] + NET_DENY
MODES = {  # mode -> Copilot --deny-tool flags (aw also applies its own per-mode list)
    "executor": DESTRUCTIVE_DENY,
    "planner": READ_ONLY_DENY,
    "reviewer": READ_ONLY_DENY,
    "researcher": READ_ONLY_DENY,
}
PROMPTS_DIR = Path(__file__).parent / "prompts"


DOC_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
FOCUS_PROMPT = (
    "The user opened this session to plan the work from the epic document «{doc}» (usually the output of a research session). "
    "FIRST run `aw doc show {doc}` and read it fully; it is the primary input, then continue with `aw context`, `aw doc list` and `aw board`. "
    "Tell the user in one or two sentences what the document covers and which of the epic's documents already exist, then ask which path "
    "they want: (A) derive the missing proposal, spec and design from this document, one phase at a time (aw-proposal, aw-spec, "
    "aw-design) and then create the tasks with `aw-tasks`; or (B) quick plan: create the tasks straight from this document. "
    "Choose B only if the user says so; in that case the user explicitly authorizes using `{doc}` as the sole source in place of "
    "proposal/spec/design, which overrides the aw-tasks prerequisite check. Slice it into vertical tasks with `aw add` (title, "
    "description, verifiable acceptance criteria, dependencies), cite `{doc}` in each description, and finish with `aw board` "
    "to review the plan with the user."
)


MODEL_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,60}$")
CREDITS_RE = re.compile(r"^\d{1,6}(\.\d{1,2})?$")
EFFORTS = {"none", "minimal", "low", "medium", "high", "xhigh", "max"}
UUID_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")


def cli_session_exists(cli: str, sid: str) -> bool:
    """Does the CLI still keep the conversation `sid` on this Mac? (it may have been pruned or deleted)"""
    home = Path.home()
    if cli == "copilot":
        return (home / ".copilot" / "session-state" / sid).is_dir()
    if cli == "claude":
        return any((home / ".claude" / "projects").glob(f"*/{sid}.jsonl"))
    return False


def bootstrap_prompt(epic_id: int, title: str, mode: str = "executor", focus: str = "") -> str:
    """Re-read from host/prompts/<mode>.md on every session: editing the prompt does not require restarting the bridge."""
    text = (PROMPTS_DIR / f"{mode}.md").read_text(encoding="utf-8")
    prompt = " ".join(text.split()).replace("{epic_id}", str(epic_id)).replace("{title}", title)
    kb = PROMPTS_DIR / "_knowledge.md"
    if kb.exists():
        prompt = f"{prompt} {' '.join(kb.read_text(encoding='utf-8').split())}"
    return f"{prompt} {FOCUS_PROMPT.format(doc=focus)}" if focus else prompt


def kill_group(pid: int, sig: int) -> bool:
    try:
        os.killpg(pid, sig)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return False


async def reap(pid: int):
    """Kills the process group without blocking the event loop: SIGHUP, then SIGKILL if it does not exit."""
    for sig, wait in ((signal.SIGHUP, 3), (signal.SIGKILL, 2)):
        if not kill_group(pid, sig):
            break
        for _ in range(wait * 10):
            try:
                done, _status = os.waitpid(pid, os.WNOHANG)
            except ChildProcessError:
                return
            if done:
                kill_group(pid, signal.SIGKILL)  # leftovers of the group
                return
            await asyncio.sleep(0.1)
    try:
        os.waitpid(pid, os.WNOHANG)
    except ChildProcessError:
        pass


async def reap_session(info: dict):
    if info.get("reaped"):  # avoids killing a pgid reused after waitpid
        return
    info["reaped"] = True
    await reap(info["pid"])


def host_ok(host_header: Optional[str]) -> bool:
    h = (host_header or "").strip().lower()
    return (h.split("]")[0] + "]" if h.startswith("[") else h.split(":")[0]) in ALLOWED_HOSTS


def check_origin(request: Request):
    """Only workspace pages (allowed Origin) and a local Host; a browser always sends Origin."""
    if not host_ok(request.headers.get("host")):
        raise HTTPException(403, "Host not allowed")
    if request.headers.get("origin") not in ALLOWED_ORIGINS:
        raise HTTPException(403, "Origin not allowed")


@app.get("/sessions", dependencies=[Depends(check_origin)])
def list_sessions():
    """Live tmux sessions of the workspace (they survive a page reload)."""
    return tmux_sessions() if TMUX else []


@app.delete("/sessions/{key}", dependencies=[Depends(check_origin)])
async def kill_session(key: str):
    if not KEY_RE.match(key):
        raise HTTPException(400, "Invalid key")
    name = SESSION_PREFIX + key
    for info in [i for i in SESSIONS.values() if i["key"] == key]:
        await reap_session(info)
    tmux_kill(name)
    return {"killed": [key]}


@app.delete("/sessions", dependencies=[Depends(check_origin)])
async def kill_all_sessions():
    keys = [s["key"] for s in tmux_sessions()] if TMUX else []
    await asyncio.gather(*(reap_session(info) for info in list(SESSIONS.values())))
    for k in keys:
        tmux_kill(SESSION_PREFIX + k)
    return {"killed": keys}


MODEL_ROW = re.compile(r"^\s*(?:❯\s*)?(?P<label>\S.*?)\s{2,}(?P<cat>Powerful|Versatile|Lightweight)\s+\S+\s+\S+")


def model_id_from_label(label: str) -> str:
    """Copilot lists display names; the id is the lowercased name (e.g. 'GPT-6.1 Sol' -> gpt-6.1-sol)."""
    label = re.sub(r"\s*\((default|preview)\)|\s*✓", "", label, flags=re.I)
    label = label.replace("(fast mode)", "fast")
    return re.sub(r"[^a-z0-9.]+", "-", label.lower()).strip("-")


def parse_copilot_models(screen: str) -> List[dict]:
    out, seen = [{"model_id": "auto", "label": "Auto", "category": ""}], {"auto"}
    for line in screen.splitlines():
        m = MODEL_ROW.match(line)
        if not m:
            continue
        label = re.sub(r"\s*\(default\)|\s*✓", "", m["label"]).strip()
        mid = model_id_from_label(label)
        if mid and mid not in seen and MODEL_RE.match(mid):
            seen.add(mid)
            out.append({"model_id": mid, "label": label.replace("(Preview)", "").strip(), "category": m["cat"]})
    return out


async def read_copilot_models(binary: str) -> List[dict]:
    """Opens Copilot in a throwaway tmux session, runs /model (no LLM call) and reads the list from the screen."""
    name, target = "probe-models", "=probe-models:"
    tmux_kill(name)
    create = ["start-server"]
    for opt in TMUX_SETUP:
        create += [";", *opt]
    path = f"{HOST_DIR}{os.pathsep}{os.environ.get('PATH', '')}"
    create += [";", "new-session", "-d", "-s", name, "-c", os.path.expanduser("~"), "-x", "200", "-y", "120",
               shlex.join(["env", f"PATH={path}", binary, "--no-color"])]
    if tmux_run(*create).returncode != 0:
        raise RuntimeError("Could not start a probe session")

    async def screen() -> str:
        return tmux_run("capture-pane", "-p", "-t", target).stdout

    async def wait_for(text: str, seconds: int) -> bool:
        for _ in range(seconds * 4):
            if text in await screen():
                return True
            await asyncio.sleep(0.25)
        return False

    try:
        if not await wait_for("❯", 25):
            raise RuntimeError("Copilot did not start in time")
        await asyncio.sleep(1.5)
        if "remember this folder" in await screen():
            tmux_run("send-keys", "-t", target, "Enter")  # trust this folder for the probe only
            await asyncio.sleep(3)
        tmux_run("send-keys", "-t", target, "-l", "/model")
        await asyncio.sleep(0.5)
        tmux_run("send-keys", "-t", target, "Enter")
        if not await wait_for("Search models", 15):
            raise RuntimeError("Could not open the /model list")
        await asyncio.sleep(0.5)
        models = parse_copilot_models(await screen())
    finally:
        tmux_kill(name)
    if len(models) < 2:
        raise RuntimeError("No models found on the /model screen (did the CLI's layout change?)")
    return models


@app.post("/models/sync/{cli}", dependencies=[Depends(check_origin)])
async def sync_models(cli: str):
    """Reads the models the CLI offers on this Mac and stores them in the workspace (Tools → Agent modes)."""
    if cli != "copilot":
        raise HTTPException(400, "Only Copilot can be synced for now; Claude uses the built-in aliases (opus, sonnet, haiku).")
    binary = shutil.which(CLIS[cli])
    if not binary or not TMUX:
        raise HTTPException(400, "Cannot find 'copilot' (and tmux) in your Mac's PATH")
    try:
        models = await read_copilot_models(binary)
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.put(f"{API}/api/model-catalog/{cli}", json={"models": models})
            r.raise_for_status()
    except RuntimeError as e:
        raise HTTPException(502, str(e))
    except Exception as e:
        raise HTTPException(502, f"Could not save the models: {e}")
    return {"cli": cli, "count": len(models)}


@app.on_event("shutdown")
def cleanup():
    # Only the attach clients are released; the tmux sessions stay alive so they can be reattached.
    for info in list(SESSIONS.values()):
        kill_group(info["pid"], signal.SIGKILL)


@app.get("/health")
def health():
    return {"ok": True, "tmux": TMUX is not None, "clis": {k: shutil.which(v) is not None for k, v in CLIS.items()}}


@app.websocket("/ws/terminal")
async def terminal(ws: WebSocket, epic: int = Query(...), cli: str = Query("copilot"), mode: str = Query("executor"),
                   session: str = Query(...), focus: str = "", resume: bool = False, reopen: bool = False, rec_id: int = Query(0, alias="rec"),
                   title: str = "", model: str = "", effort: str = "", credits: str = "", cols: int = 100, rows: int = 30):
    if not host_ok(ws.headers.get("host")) or ws.headers.get("origin") not in ALLOWED_ORIGINS:
        await ws.close(code=1008)
        return
    await ws.accept()

    async def fail(msg: str):
        await ws.send_text(f"\r\n\x1b[31m{msg}\x1b[0m\r\n")
        await ws.close()

    if not TMUX:
        return await fail("tmux is required on your Mac (brew install tmux). It uses its own server and does not touch your tmux.")
    if not KEY_RE.match(session):
        return await fail("Invalid session key")
    cli_session = ""
    if reopen:  # reopen an ended session: the registry knows its CLI, mode and conversation id
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                r = await client.get(f"{API}/api/terminal-sessions/{rec_id}" if rec_id else f"{API}/api/terminal-sessions/by-key/{session}")
                r.raise_for_status()
                rec = r.json()
        except Exception as e:
            return await fail(f"Cannot read the saved session '{session}': {e}")
        if rec["epic_id"] != epic or not UUID_RE.match(rec["cli_session"]):
            return await fail("The saved session does not match this epic")
        cli, mode, focus, cli_session = rec["cli"], rec["mode"], rec["focus"], rec["cli_session"]
        model, effort, credits = (model or rec.get("model") or "", effort or rec.get("effort") or "",
                                  credits or rec.get("max_credits") or "")
    if not (model or effort or credits) and not reopen:  # API callers that send no options get the mode's defaults
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                for s in (await client.get(f"{API}/api/mode-settings")).json():
                    if s["mode"] == mode:
                        model, effort, credits = s["model"] or "", s["effort"] or "", s["max_credits"] or ""
        except Exception:
            pass
    if (model and not MODEL_RE.match(model)) or (effort and effort not in EFFORTS) or (credits and not CREDITS_RE.match(credits)):
        return await fail("Invalid model, reasoning effort or credit limit")
    if mode not in MODES:
        return await fail(f"Unknown mode: {mode}")
    if cli not in CLIS:
        return await fail(f"Unknown CLI: {cli}")
    if focus and (mode != "planner" or not DOC_RE.match(focus)):
        return await fail("Invalid focus document")
    name = SESSION_PREFIX + session
    exists = tmux_has(name)
    if resume and not exists:
        return await fail("The session no longer exists (it ended or you killed it). Press «Restart» to open a new one.")
    binary = shutil.which(CLIS[cli])
    if not exists and not binary:
        return await fail(f"Cannot find '{CLIS[cli]}' in your Mac's PATH.")

    if not exists:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                r = await client.get(f"{API}/api/epics/{epic}")
                r.raise_for_status()
                data = r.json()
        except Exception as e:
            return await fail(f"Cannot read epic {epic} at {API}: {e}")

        host_paths = [to_host_path(r["path"]) for r in data["repos"]]
        missing = [r["name"] for r, p in zip(data["repos"], host_paths) if not p or not os.path.isdir(p)]
        if missing:
            return await fail(f"Repos with no mount in docker-compose.yml or missing on the host: {', '.join(missing)}")

        cwd, extra = host_paths[0], host_paths[1:]
        argv = [binary]
        if cli in ("copilot", "claude"):
            # Reopening continues the CLI's own conversation (no bootstrap prompt again); if the CLI no longer has
            # it, the same id starts a fresh conversation with the bootstrap prompt.
            resumable = reopen and cli_session_exists(cli, cli_session)
            cli_session = cli_session or str(uuid.uuid4())
            for p in extra:
                argv += ["--add-dir", p]
            if model:
                argv += [f"--model={model}"]
            if cli == "copilot":
                argv += ([f"--reasoning-effort={effort}"] if effort else []) + ([f"--max-ai-credits={credits}"] if credits else [])
            prompt = bootstrap_prompt(epic, data["title"], mode, focus)
            if cli == "copilot":
                argv += ["--allow-tool=shell(aw:*)"] + [f"--deny-tool={d}" for d in MODES[mode]]
                argv += [f"--session-id={cli_session}"] + ([] if resumable else ["-i", prompt])
            elif resumable:
                argv += ["--resume", cli_session]
            else:
                argv += ["--session-id", cli_session, prompt]

        session_env = {"WORKSPACE_API": API, "WORKSPACE_EPIC_ID": str(epic), "WORKSPACE_MODE": mode,
                       "PATH": f"{HOST_DIR}{os.pathsep}{os.environ.get('PATH', '')}"}
        create = ["start-server"]
        for opt in TMUX_SETUP:
            create += [";", *opt]
        create += [";", "new-session", "-d", "-s", name, "-c", cwd, "-x", str(cols), "-y", str(rows)]
        for k, v in session_env.items():
            create += ["-e", f"{k}={v}"]
        # tmux does not apply PATH via -e (it keeps the server's), so it is passed through `env` in the command.
        create += [shlex.join(["env", f"PATH={session_env['PATH']}", *argv])]
        r = tmux_run(*create)
        if r.returncode != 0:
            return await fail(f"Could not create the tmux session: {r.stderr.strip()}")
        if cli_session:
            try:
                async with httpx.AsyncClient(timeout=5) as client:
                    await client.post(f"{API}/api/epics/{epic}/terminal-sessions", json={
                        "key": session, "cli_session": cli_session, "cli": cli, "mode": mode, "focus": focus,
                        "title": title[:300] or data["title"],
                        "model": model or None, "effort": effort or None, "max_credits": credits or None})
            except Exception:
                pass  # the registry only powers "reopen"; never block the terminal because of it

    attach = tmux_cmd("attach-session", "-d", "-t", f"={name}")
    pid, fd = pty.fork()
    if pid == 0:
        os.closerange(3, 1024)
        os.execve(TMUX, attach, tmux_env())

    sid = next(SESSION_IDS)
    SESSIONS[sid] = {"pid": pid, "key": session, "epic": epic, "cli": cli, "mode": mode, "started": time.time()}

    def resize(c: int, r: int):
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))

    resize(cols, rows)
    loop = asyncio.get_running_loop()
    queue: "asyncio.Queue[bytes]" = asyncio.Queue()

    def on_readable():
        try:
            chunk = os.read(fd, 65536)
        except OSError:
            chunk = b""
        queue.put_nowait(chunk)
        if not chunk:
            loop.remove_reader(fd)

    loop.add_reader(fd, on_readable)

    async def pump_out():
        decoder = __import__("codecs").getincrementaldecoder("utf-8")(errors="replace")
        while True:
            chunk = await queue.get()
            if not chunk:
                break
            await ws.send_text(decoder.decode(chunk))
        await ws.send_text("\r\n\x1b[90m[session ended]\x1b[0m\r\n")
        await ws.close()

    out_task = asyncio.create_task(pump_out())
    try:
        while True:
            msg = json.loads(await ws.receive_text())
            if msg.get("type") == "input":
                os.write(fd, msg["data"].encode())
            elif msg.get("type") == "resize":
                resize(int(msg["cols"]), int(msg["rows"]))
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        out_task.cancel()
        try:
            loop.remove_reader(fd)
        except Exception:
            pass
        try:
            os.close(fd)
        except OSError:
            pass
        asyncio.create_task(reap_session(SESSIONS.pop(sid)))


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="info")
