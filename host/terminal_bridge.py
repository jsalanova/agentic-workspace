"""Terminal bridge that runs on the HOST (your Mac), not in Docker.

Opens a pty with Copilot CLI / Claude CLI / shell in the repo folder of a task
and exposes it over WebSocket for xterm.js. It only listens on 127.0.0.1 and only opens
folders of repos registered in the workspace.

Usage: ./host/run.sh
"""
import asyncio
from contextlib import asynccontextmanager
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
import tempfile
import termios
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import httpx
import uvicorn
from fastapi import Depends, FastAPI, HTTPException, Request, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from cli_adapters import (
    AI_CLIS,
    CLIS,
    MODEL_RE,
    MODES,
    UUID_RE,
    agy_brain_ids,
    build_argv,
    cli_session_exists,
    parse_agy_models,
    parse_agy_usage,
)

ROOT = Path(__file__).resolve().parent.parent
HOST_DIR = str(Path(__file__).resolve().parent)
API = os.environ.get("WORKSPACE_API", "http://127.0.0.1:8000")
PORT = int(os.environ.get("BRIDGE_PORT", "8765"))
ALLOWED_ORIGINS = {
    o.strip() for o in os.environ.get(
        "BRIDGE_ORIGINS", "http://localhost:8000,http://127.0.0.1:8000,http://localhost:5173"
    ).split(",")
}
ALLOWED_HOSTS = {"localhost", "127.0.0.1", "[::1]"}  # anti DNS-rebinding: the bridge opens shells on the host

@asynccontextmanager
async def _lifespan(_: FastAPI):
    task = asyncio.create_task(reminders_loop())
    try:
        yield
    finally:
        task.cancel()
        # Only the attach clients are released; the tmux sessions stay alive so they can be reattached.
        for info in list(SESSIONS.values()):
            kill_group(info["pid"], signal.SIGKILL)


app = FastAPI(title="Agentic Workspace terminal bridge", lifespan=_lifespan)
app.add_middleware(CORSMiddleware, allow_origins=sorted(ALLOWED_ORIGINS), allow_methods=["GET", "POST", "DELETE"])

# sid -> `tmux attach` client of a WebSocket (leader of its group via pty.fork); the real session lives in tmux.
SESSIONS: Dict[int, dict] = {}
SESSION_IDS = itertools.count(1)


def read_env_file() -> Dict[str, str]:
    env = {}
    f = ROOT / ".env"
    if f.exists():
        for line in f.read_text().splitlines():
            k, sep, v = line.partition("=")
            if sep and not k.strip().startswith("#"):
                env[k.strip()] = v.strip().strip("\"'")
    return env


def load_mounts() -> List[Tuple[str, str]]:
    """(container path, host path) pairs: the repos root from WORKSPACE_REPOS_HOST (.env) plus any extra
    /repos/... mount still listed in docker-compose.yml (the most specific one wins)."""
    mounts = []
    for line in (ROOT / "docker-compose.yml").read_text().splitlines():
        m = re.match(r"\s*-\s*(\S+):(/repos\S*?)(?::\w+)?\s*$", line)
        if m and not line.lstrip().startswith("#") and "${" not in m.group(1):
            mounts.append((m.group(2).rstrip("/"), os.path.expanduser(m.group(1))))
    root = os.environ.get("WORKSPACE_REPOS_HOST") or read_env_file().get("WORKSPACE_REPOS_HOST")
    if root:
        mounts.append(("/repos", os.path.expanduser(root).rstrip("/")))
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
CLI_ENV_KEEP = re.compile(r"^(COPILOT_|GH_TOKEN$|GITHUB_TOKEN$|ANTHROPIC_|CLAUDE_|ANTIGRAVITY_|GEMINI_|GOOGLE_)")  # the CLIs' own credentials


def agent_env() -> dict:
    """Agent environment: the bridge's own, minus variables that look like secrets (except supported CLI ones)."""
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


def scroll_pane(name: str, lines: int, col: int = 1, row: int = 1) -> bool:
    """Scrolls a tmux pane by `lines` (<0 up, >0 down) without needing tmux mouse mode (keeps native browser selection).

    Returns True if the pane is now in tmux copy-mode, False otherwise.
    - If the inner app requested mouse reporting (e.g. Copilot CLI), forwards SGR/X10 wheel events to it.
    - If the inner app is in alternate screen without mouse (e.g. less/vim), sends Up/Down arrows.
    - Otherwise (normal buffer: agy, claude, shell), scrolls tmux's 50k-line history via `copy-mode -e`.
    """
    lines = max(-50, min(50, int(lines)))
    if lines == 0:
        return False
    target = f"={name}:"
    info = tmux_run(
        "list-panes", "-t", target, "-F",
        "#{pane_in_mode}|#{alternate_on}|#{mouse_any_flag}|#{mouse_sgr_flag}|#{history_size}",
    )
    if info.returncode != 0 or not info.stdout.strip():
        return False
    parts = info.stdout.strip().splitlines()[0].split("|")
    if len(parts) < 5:
        return False
    in_mode, alt_on, mouse_any, mouse_sgr, hist_size = (int(x or 0) for x in parts[:5])
    count = abs(lines)

    if mouse_any and not in_mode:
        c = max(1, int(col))
        r = max(1, int(row))
        btn = 64 if lines < 0 else 65
        if mouse_sgr:
            seq = f"\x1b[<{btn};{c};{r}M"
        else:
            seq = f"\x1b[M{chr(32 + btn)}{chr(32 + min(c, 95))}{chr(32 + min(r, 95))}"
        tmux_run("send-keys", "-t", target, "-l", seq * min(count, 10))
        return False

    if alt_on and not in_mode:
        arrow = "\x1b[A" if lines < 0 else "\x1b[B"
        tmux_run("send-keys", "-t", target, "-l", arrow * min(count, 10))
        return False

    if lines < 0:
        if in_mode:
            tmux_run("send-keys", "-t", target, "-X", "-N", str(count), "scroll-up")
            return True
        if hist_size <= 0:
            return False
        tmux_run("copy-mode", "-e", "-t", target, ";", "send-keys", "-t", target, "-X", "-N", str(count), "scroll-up")
        return True

    if not in_mode:
        return False
    res = tmux_run(
        "send-keys", "-t", target, "-X", "-N", str(count), "scroll-down",
        ";", "display-message", "-p", "-t", target, "#{pane_in_mode}",
    )
    return res.stdout.strip() == "1"


PROMPTS_DIR = Path(__file__).parent / "prompts"


DOC_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
FOCUS_PROMPT = (
    "The user opened this session to plan the work from the task document «{doc}» (usually the output of a research session). "
    "FIRST run `aw doc show {doc}` and read it fully; it is the primary input, then continue with `aw context`, `aw doc list` and `aw board`. "
    "Tell the user in one or two sentences what the document covers and which of the task's documents already exist, then ask which path "
    "they want: (A) derive the missing proposal, spec and design from this document, one phase at a time (aw-proposal, aw-spec, "
    "aw-design) and then create the subtasks with `aw-subtasks`; or (B) quick plan: create the subtasks straight from this document. "
    "Choose B only if the user says so; in that case the user explicitly authorizes using `{doc}` as the sole source in place of "
    "proposal/spec/design, which overrides the aw-subtasks prerequisite check. Slice it into vertical subtasks with `aw add` (title, "
    "description, verifiable acceptance criteria, dependencies), cite `{doc}` in each description, and finish with `aw board` "
    "to review the plan with the user."
)


CREDITS_RE = re.compile(r"^\d{1,6}(\.\d{1,2})?$")
EFFORTS = {"none", "minimal", "low", "medium", "high", "xhigh", "max"}


def copilot_account() -> Optional[str]:
    """GitHub login active in the Copilot CLI (what `/user` switches)."""
    return copilot_accounts()["active"]


def copilot_config() -> dict:
    try:
        text = (Path.home() / ".copilot" / "config.json").read_text()
        return json.loads("\n".join(l for l in text.splitlines() if not l.lstrip().startswith("//")))
    except Exception:
        return {}


LOGIN_RE = re.compile(r"^[A-Za-z0-9_.@-]{1,100}$")


def copilot_accounts() -> dict:
    """Accounts signed in to the Copilot CLI (what `/user list` shows) and the active one."""
    cfg = copilot_config()
    logins = [u.get("login") for u in cfg.get("loggedInUsers") or [] if (u.get("host") or "").endswith("github.com")]
    active = (cfg.get("lastLoggedInUser") or {}).get("login")
    logins = [l for l in dict.fromkeys(logins) if isinstance(l, str) and LOGIN_RE.match(l)]
    return {"accounts": logins, "active": active if active in logins else None}


def force_active_account(login: str) -> None:
    """Last-resort repair of the CLI's active account if the in-CLI switch back did not stick."""
    path = Path.home() / ".copilot" / "config.json"
    text = path.read_text()
    new = re.sub(r'("lastLoggedInUser": \{[^}]*?"login": ")[^"]*(")', lambda m: m.group(1) + login + m.group(2), text, count=1)
    if new != text:
        path.write_text(new)


_ACCOUNT_LOCK = asyncio.Lock()


def gh_token_for_account(login: str) -> Optional[str]:
    """Fetch an OAuth token for `login` from `gh auth` so Copilot runs under that account without mutating global config."""
    gh = shutil.which("gh")
    if not gh or not login or not LOGIN_RE.match(login):
        return None
    try:
        r = subprocess.run([gh, "auth", "token", "--user", login], capture_output=True, text=True, timeout=5)
        tok = (r.stdout or "").strip()
        return tok if r.returncode == 0 and tok else None
    except Exception:
        return None


async def _start_tmux_with_account(create: List[str], cli: str, account: str) -> subprocess.CompletedProcess:
    """Run tmux new-session; for Copilot with a non-active account, inject gh token or briefly lock config.json."""
    if cli != "copilot" or not account or account == copilot_account():
        return await asyncio.to_thread(tmux_run, *create)
    # Token already injected in `create` if gh had one; otherwise fall back to safe locked switch in ~/.copilot/config.json.
    if any(arg.startswith("COPILOT_GITHUB_TOKEN=") for arg in create):
        return await asyncio.to_thread(tmux_run, *create)
    info = copilot_accounts()
    if account not in info["accounts"]:
        return await asyncio.to_thread(tmux_run, *create)
    async with _ACCOUNT_LOCK:
        prev = info["active"]
        try:
            force_active_account(account)
            res = await asyncio.to_thread(tmux_run, *create)
            if res.returncode == 0:
                await asyncio.sleep(1.5)  # give copilot time to read lastLoggedInUser on boot
            return res
        finally:
            if prev and prev != account:
                try:
                    force_active_account(prev)
                except Exception:
                    pass


def read_copilot_usage(sid: str) -> Optional[dict]:
    """AI credits, requests and tokens of a Copilot conversation, from its session log.

    The log keeps a running credit total (`totalNanoAiu`) that survives resumes, so the last one wins;
    requests and tokens are summed per model from the per-call records."""
    path = Path.home() / ".copilot" / "session-state" / sid / "events.jsonl"
    if not path.is_file():
        return None
    nano, models = 0, {}
    with path.open(errors="replace") as f:
        for line in f:
            if '"session.usage_record"' in line[:60]:
                try:
                    u = json.loads(line)["data"]["usage"]
                except (ValueError, KeyError, TypeError):
                    continue
                m = models.setdefault(str(u.get("model") or "unknown")[:60], {"requests": 0, "tokens": 0})
                m["requests"] += 1
                m["tokens"] += int(u.get("inputTokens") or 0) + int(u.get("outputTokens") or 0)
            elif '"session.usage_checkpoint"' in line[:60] or '"session.shutdown"' in line[:60]:
                try:
                    d = json.loads(line)["data"]
                except (ValueError, KeyError, TypeError):
                    continue
                nano = (d.get("accountingSnapshot") or d).get("totalNanoAiu", nano) or nano
    return {"aic": nano / 1e9, "requests": sum(m["requests"] for m in models.values()),
            "tokens": sum(m["tokens"] for m in models.values()), "models": models}


TEMPLATE_PROMPT = (
    "The user created this task to plan it with a ticket template. The task description holds their short idea and the task document "
    "«template» holds the structure they want. FIRST run `aw context`, then `aw doc show template`, `aw doc list` and `aw board`. "
    "Tell the user in one or two sentences what you understood from the idea. Then interview them one question at a time, always with your "
    "recommendation, to fill EVERY section of the template: sections marked Mandatory cannot stay empty; write 'N/A' for optional ones that "
    "do not apply; for lists of options (e.g. Subtask Type) propose one. Explore with `aw search` before asking what the knowledge base can answer. "
    "When the user approves the filled ticket: 1) save it with `aw doc write spec`, keeping the template's headings and order; 2) set a concise "
    "task description (Goal & Context plus Scope) with `aw describe`. The filled ticket is the spec, so do not rerun the aw-spec interview: "
    "its Acceptance Criteria are the scenarios. Then ask the user to continue with the `proposal` (derived from Goal & Scope), the `design` "
    "(skill aw-design) and finally the subtasks (skill aw-subtasks, one subtask per vertical slice with the Acceptance Criteria as criteria). "
    "The user explicitly authorizes using the ticket as the source of the spec in place of the aw-spec phase."
)


IMPORT_PROMPT = (
    "The human brought an existing document to import: source #{source}. Start by reading it with `aw initiative source {source}`, then "
    "`aw initiative context` and `aw initiative sections`. Map its content to the document sections: for each section the source covers, "
    "draft it with `aw initiative draft <id>`, rewriting for the overview audience (keep the facts, drop noise, no invented data). "
    "If the source proposes or lists features (a backlog from the PAL, a list of ideas), first run `aw feature list`, then register each one that is not there yet with `aw feature add 'title' -d 'description' -v 'value' -c 'acceptance criteria' -q 'open questions' --source {source}` (one per feature, faithful to the source, do not invent criteria: leave them empty and ask). They stay PROPOSED until the human decides. Where the source has information no section fits, say so and propose a new section or ask. Where the source is silent, leave the "
    "section alone and list those gaps at the end, with the questions that would fill them. Do it in one pass without asking first, "
    "then summarise which sections have drafts awaiting approval."
)


def bootstrap_prompt(task_id: int, title: str, mode: str = "executor", focus: str = "") -> str:  # task_id: initiative id in initiative mode
    """Re-read from host/prompts/<mode>.md on every session: editing the prompt does not require restarting the bridge."""
    text = (PROMPTS_DIR / f"{mode}.md").read_text(encoding="utf-8")
    prompt = " ".join(text.split()).replace("{task_id}", str(task_id)).replace("{title}", title)
    kb = PROMPTS_DIR / "_knowledge.md"
    if kb.exists():
        prompt = f"{prompt} {' '.join(kb.read_text(encoding='utf-8').split())}"
    if mode == "initiative" and focus:
        return f"{prompt} {IMPORT_PROMPT.format(source=focus.split('-', 1)[1])}"
    if focus == "template":
        return f"{prompt} {TEMPLATE_PROMPT}"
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


MODEL_ROW_LEGACY = re.compile(r"^\s*(?:❯\s*)?(?P<label>\S.*?)\s{2,}(?P<cat>Powerful|Versatile|Lightweight)\s+\S+\s+\S+")
MODEL_ROW_V2 = re.compile(
    r"^\s*(?:❯\s*)?(?P<label>\S.*?)\s{2,}(?P<ctx>\d+(?:\.\d+)?[KM])\s{2,}(?P<reason>Low|Medium|High|XHigh|Max|—|-)(?:\s{2,}(?P<status>\S.*))?$",
    re.I,
)
MODEL_SECTIONS = {
    "recent models": "Recent",
    "local and self-hosted": "Local",
    "recommended models": "Recommended",
    "new models": "New",
    "other models": "Other",
    "unavailable models": "Unavailable",
}


def model_id_from_label(label: str) -> str:
    """Copilot lists display names; the id is the lowercased name (e.g. 'GPT-6.1 Sol' -> gpt-6.1-sol).
    Local model identifiers that already contain ':' (e.g. 'qwen3.6:27b-q4_K_M') are kept intact."""
    clean = re.sub(r"\s*(?:\((?:default|preview)\)|!\s*Retiring|✓|\*)", "", label, flags=re.I).strip()
    if ":" in clean and " " not in clean:
        return clean
    clean = clean.replace("(fast mode)", "fast")
    return re.sub(r"[^a-z0-9.]+", "-", clean.lower()).strip("-")


def parse_copilot_models(screen: str) -> List[dict]:
    out, seen = [{"model_id": "auto", "label": "Auto", "category": ""}], {"auto"}
    section = ""
    for line in screen.splitlines():
        stripped = line.strip()
        if stripped.lower() in MODEL_SECTIONS:
            section = MODEL_SECTIONS[stripped.lower()]
            continue
        if section == "Unavailable":
            continue
        m = MODEL_ROW_LEGACY.match(line)
        if m:
            cat = m["cat"]
            raw_label = m["label"]
        else:
            m = MODEL_ROW_V2.match(line)
            if not m:
                continue
            cat = section
            raw_label = m["label"]
        label = re.sub(r"\s*(?:\((?:default|preview)\)|!\s*Retiring|✓|\*)", "", raw_label, flags=re.I).strip()
        mid = model_id_from_label(raw_label)
        if mid and mid not in seen and MODEL_RE.match(mid):
            seen.add(mid)
            out.append({"model_id": mid, "label": label[:100], "category": cat[:30]})
    return out


USER_ROW = re.compile(r"^\s*(❯)?\s*\d+\.\s+(\S+)\s+(?:—|\()")


async def copilot_screen(binary: str, command: str, ready: str) -> str:
    """Runs a slash command in a throwaway Copilot session (no LLM call) and returns the screen once `ready` shows up."""
    out = await copilot_screens(binary, command, ready, [None])
    if isinstance(out[None], Exception):
        raise out[None]
    return out[None]


async def copilot_screens(binary: str, command: str, ready: str, logins: List[Optional[str]], on_done=None) -> dict:
    """Like copilot_screen for several GitHub accounts using ONE throwaway session: the CLI is switched to each
    account in turn (None = the active one) and back to the original at the end. The switch is global (it rewrites
    the CLI's active account), so the original account is verified and repaired at the end.
    Returns {login: screen | Exception}; `on_done(login, result)` is awaited as soon as each one is ready."""
    name, target = "probe-models", "=probe-models:"
    original = copilot_account()
    results: dict = {}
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

    async def run(text: str) -> None:
        tmux_run("send-keys", "-t", target, "-l", text)
        await asyncio.sleep(0.5)
        tmux_run("send-keys", "-t", target, "Enter")

    async def switch_to(login: str) -> None:
        if ran:  # the previous command's screen (e.g. /usage) must be closed first
            tmux_run("send-keys", "-t", target, "Escape")
            await asyncio.sleep(0.6)
        await run("/user switch")
        if not await wait_for("Switch User:", 10):
            raise RuntimeError("Could not open the account picker")
        await asyncio.sleep(0.3)
        rows = [m for m in map(USER_ROW.match, (await screen()).split("Switch User:")[-1].splitlines()) if m]
        names = [m.group(2) for m in rows]
        if login not in names:
            raise RuntimeError(f"Account {login} is not in the CLI's account list")
        cur = next((i for i, m in enumerate(rows) if m.group(1)), 0)
        step = names.index(login) - cur
        for _ in range(abs(step)):
            tmux_run("send-keys", "-t", target, "Down" if step > 0 else "Up")
            await asyncio.sleep(0.2)
        tmux_run("send-keys", "-t", target, "Enter")
        if not await wait_for(f"Switched to {login}", 15):
            raise RuntimeError(f"Could not switch to {login}")
        await asyncio.sleep(1)

    switched, current, ran = False, original, False
    try:
        if not await wait_for("❯", 25):
            raise RuntimeError("Copilot did not start in time")
        await asyncio.sleep(1)
        if "remember this folder" in await screen():
            tmux_run("send-keys", "-t", target, "Enter")  # trust this folder for the probe only
            await asyncio.sleep(3)
        for login in logins:
            try:
                if login and login != current:
                    switched = True
                    await switch_to(login)
                    current = login
                if ran:  # wipe the previous account's output, or its numbers would be mistaken for this one's
                    await run("/clear")
                    await asyncio.sleep(1.5)
                for attempt in range(2):  # the CLI sometimes swallows input right after a switch: retry once
                    await run(command)
                    if await wait_for(ready, 12):
                        break
                    tmux_run("send-keys", "-t", target, "Escape")
                    await asyncio.sleep(1)
                else:
                    raise RuntimeError(f"Could not read the output of {command}")
                ran = True
                await asyncio.sleep(0.7)
                results[login] = await screen()
            except Exception as e:
                results[login] = e
            if on_done:
                await on_done(login, results[login])
        return results
    finally:
        if switched and original:
            try:
                await switch_to(original)
            except Exception:
                pass
            if copilot_account() != original:
                force_active_account(original)
        tmux_kill(name)


async def read_copilot_models(binary: str) -> List[dict]:
    """Reads the list of models from the /model screen."""
    models = parse_copilot_models(await copilot_screen(binary, "/model", "Search models"))
    if len(models) < 2:
        raise RuntimeError("No models found on the /model screen (did the CLI's layout change?)")
    return models


def live_quotas(max_files: int = 40, tail_bytes: int = 600_000) -> Dict[int, dict]:
    """Newest plan quota per plan size, from the `quotaSnapshots` Copilot logs on every model call.

    The /usage screen can show a cached figure; these snapshots are refreshed with each request."""
    root = Path.home() / ".copilot" / "session-state"
    files = sorted(root.glob("*/events.jsonl"), key=lambda f: f.stat().st_mtime, reverse=True)[:max_files]
    best: Dict[int, dict] = {}
    for f in files:
        try:
            with open(f, "rb") as fh:
                fh.seek(0, os.SEEK_END)
                fh.seek(max(0, fh.tell() - tail_bytes))
                lines = fh.read().decode("utf-8", "ignore").splitlines()
        except OSError:
            continue
        for line in lines:
            if "premium_interactions" not in line:
                continue
            try:
                ev = json.loads(line)
                snap = ev["data"]["quotaSnapshots"]["premium_interactions"]
                limit, used, at = int(snap["entitlementRequests"]), float(snap["usedRequests"]), ev["timestamp"]
            except (ValueError, KeyError, TypeError):
                continue
            if limit > 0 and (limit not in best or at > best[limit]["at"]):
                best[limit] = {"used": round(used), "at": at}
    return best


PLAN_RE = re.compile(r"(\d[\d.,\u00a0 ]*)\s*/\s*(\d[\d.,\u00a0 ]*)\s*AIC")


def _parse_aic_int(raw: str) -> int:
    """Parses locale-formatted integers like '5,700', '20.000', or '20 000'."""
    s = raw.replace("\u00a0", "").replace(" ", "").strip()
    if re.fullmatch(r"\d{1,3}([.,]\d{3})+", s):
        return int(re.sub(r"[.,]", "", s))
    return round(float(s.replace(",", ".")))


def parse_copilot_plan(screen: str) -> Optional[dict]:
    """`5,700 / 20,000 AIC` or `20.000 / 20.000 AIC` on the /usage screen: credits used and plan limit."""
    found = PLAN_RE.findall(screen)  # the last one: older output may still be on screen above
    if not found:
        return None
    m = found[-1]
    used, limit = _parse_aic_int(m[0]), _parse_aic_int(m[1])
    return {"used": used, "limit": limit} if limit > 0 else None


def read_agy_models(binary: str) -> List[dict]:
    """Reads available models directly from `agy models` (no tmux scraping needed)."""
    res = subprocess.run([binary, "models"], capture_output=True, text=True, env=agent_env(), timeout=30)
    if res.returncode != 0:
        raise RuntimeError((res.stderr or res.stdout or "agy models failed").strip()[:300])
    models = parse_agy_models(res.stdout)
    if not models:
        raise RuntimeError("No models returned by `agy models`")
    return models


def read_agy_usage(binary: str) -> dict:
    """Reads quota buckets directly from `agy usage --json`."""
    res = subprocess.run([binary, "usage", "--json"], capture_output=True, text=True, env=agent_env(), timeout=30)
    if res.returncode != 0:
        raise RuntimeError((res.stderr or res.stdout or "agy usage failed").strip()[:300])
    return parse_agy_usage(res.stdout)


@app.post("/models/sync/{cli}", dependencies=[Depends(check_origin)])
async def sync_models(cli: str):
    """Reads the models the CLI offers on this host and stores them in the workspace (Tools → Agent modes)."""
    if cli not in ("copilot", "agy"):
        raise HTTPException(400, "Only Copilot and Antigravity (agy) can be synced; Claude uses built-in aliases (opus, sonnet, haiku).")
    binary = shutil.which(CLIS[cli])
    if not binary or (cli == "copilot" and not TMUX):
        raise HTTPException(400, f"Cannot find '{CLIS[cli]}'{' (and tmux)' if cli == 'copilot' else ''} in your host PATH")
    try:
        models = await (read_copilot_models(binary) if cli == "copilot" else asyncio.to_thread(read_agy_models, binary))
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.put(f"{API}/api/model-catalog/{cli}", json={"models": models})
            r.raise_for_status()
    except RuntimeError as e:
        raise HTTPException(502, str(e))
    except Exception as e:
        raise HTTPException(502, f"Could not save the models: {e}")
    return {"cli": cli, "count": len(models)}


@app.get("/accounts", dependencies=[Depends(check_origin)])
def accounts():
    """GitHub accounts signed in to the Copilot CLI on this Mac (`/user list`) and the active one."""
    return copilot_accounts()


QUOTA_JOB: dict = {"running": False, "accounts": {}, "started_at": None}


async def store_quota(login: str, q: dict) -> dict:
    live = (await asyncio.to_thread(live_quotas)).get(q["limit"])
    if live and live["used"] > q["used"]:  # /usage can be stale; usage only grows within a month
        q = {**q, "used": live["used"]}
    async with httpx.AsyncClient(timeout=10) as client:
        (await client.put(f"{API}/api/account-quota/{login}", json=q)).raise_for_status()
    return q


async def run_quota_job(binary: str, logins: List[str]) -> None:
    """Reads /usage of each account in one probe session; each result is stored the moment it is ready."""
    async def done(login, result):
        st = QUOTA_JOB["accounts"][login]
        try:
            if isinstance(result, Exception):
                raise result
            q = parse_copilot_plan(result)
            if not q:
                raise RuntimeError("The plan credits were not on the /usage screen")
            st.update(state="ok", used=(await store_quota(login, q))["used"], limit=q["limit"], error=None)
        except Exception as e:
            st.update(state="error", error=str(e) or type(e).__name__)
        st["at"] = time.time()
        st["current"] = False
        nxt = next((l for l in logins if QUOTA_JOB["accounts"][l]["state"] == "waiting"), None)
        if nxt:
            QUOTA_JOB["accounts"][nxt].update(state="reading", current=True)
    try:
        QUOTA_JOB["accounts"][logins[0]].update(state="reading", current=True)
        await copilot_screens(binary, "/usage", "AI Credits", logins, on_done=done)
    except Exception as e:  # the probe itself failed: mark whatever is still pending
        for l in logins:
            st = QUOTA_JOB["accounts"][l]
            if st["state"] in ("waiting", "reading"):
                st.update(state="error", error=str(e) or type(e).__name__, current=False)
    finally:
        QUOTA_JOB["running"] = False


@app.post("/usage/sync", dependencies=[Depends(check_origin)])
async def sync_usage(others: bool = False):
    """Syncs Copilot session/account usage (if present) and Antigravity (`agy usage --json`) quota (if installed)."""
    usage = []
    agy_synced, agy_error = False, None
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.get(f"{API}/api/terminal-sessions", params={"cli": "copilot"})
            r.raise_for_status()
            for rec in r.json():
                if UUID_RE.match(rec["cli_session"]):
                    u = await asyncio.to_thread(read_copilot_usage, rec["cli_session"])
                    if u:
                        usage.append({"cli_session": rec["cli_session"], **u})
            if usage:
                r = await client.put(f"{API}/api/terminal-usage", json={"sessions": usage})
                r.raise_for_status()
    except Exception as e:
        raise HTTPException(502, f"Could not sync the usage: {e}")

    agy_bin = shutil.which(CLIS["agy"])
    if agy_bin:
        try:
            payload = await asyncio.to_thread(read_agy_usage, agy_bin)
            async with httpx.AsyncClient(timeout=10) as client:
                r = await client.put(f"{API}/api/cli-quota/agy", json={"payload": payload})
                r.raise_for_status()
            agy_synced = True
        except Exception as e:
            agy_error = str(e)

    info = copilot_accounts()
    binary = shutil.which(CLIS["copilot"])
    wanted = sorted((a for a in info["accounts"] if a == info["active"] or others), key=lambda a: a != info["active"]) if info["active"] else []
    if wanted and binary and TMUX and not QUOTA_JOB["running"]:
        QUOTA_JOB.update(running=True, started_at=time.time(),
                         accounts={l: {"state": "waiting", "current": False, "error": None} for l in wanted})
        asyncio.create_task(run_quota_job(binary, wanted))
    return {"sessions": len(usage), "active": info["active"], "job": QUOTA_JOB,
            "agy": {"synced": agy_synced, "error": agy_error}}


@app.get("/usage/sync/status", dependencies=[Depends(check_origin)])
def sync_usage_status():
    return QUOTA_JOB


@app.post("/accounts/active", dependencies=[Depends(check_origin)])
def set_active_account(body: dict):
    """Makes an account the active one of the Copilot CLI for the terminals opened from now on (same as /user switch)."""
    login = str(body.get("login") or "")
    info = copilot_accounts()
    if login not in info["accounts"]:
        raise HTTPException(404, "That account is not signed in to the Copilot CLI")
    if QUOTA_JOB["running"]:
        raise HTTPException(409, "The usage is being read (it switches accounts); try again in a moment")
    force_active_account(login)
    return copilot_accounts()


# ---------- Self-updater (backed by host/update.sh) ----------
_UPDATE_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_UPDATE_STATE_FILE = Path(tempfile.gettempdir()) / f"aw-update-job-{os.getuid() if hasattr(os, 'getuid') else 0}.json"
UPDATE_JOB: dict = {
    "running": False, "state": "idle", "step": "", "old_sha": "", "new_sha": "",
    "rebuilt_app": False, "restarting_bridge": False, "manual_bridge_restart": False,
    "error": None, "log": "", "started_at": None, "finished_at": None,
}


def _persist_update_job() -> None:
    try:
        tmp = _UPDATE_STATE_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps({**UPDATE_JOB, "pid": os.getpid()}), encoding="utf-8")
        os.replace(tmp, _UPDATE_STATE_FILE)
    except OSError:
        pass


def _load_update_job() -> dict:
    if UPDATE_JOB["state"] != "idle":
        return UPDATE_JOB
    try:
        if _UPDATE_STATE_FILE.is_file():
            saved = json.loads(_UPDATE_STATE_FILE.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                # If a previous bridge process died mid-update, don't report it as still running.
                if saved.get("running") and saved.get("pid") != os.getpid():
                    saved["running"] = False
                    if saved.get("state") == "running":
                        saved["state"] = "idle"
                saved.pop("pid", None)
                return {**UPDATE_JOB, **saved}
    except Exception:
        pass
    return UPDATE_JOB


def _bridge_service_installed() -> bool:
    if sys.platform == "darwin":
        return (Path.home() / "Library" / "LaunchAgents" / "com.agentic-workspace.bridge.plist").is_file()
    if sys.platform.startswith("linux"):
        cfg = Path(os.environ.get("XDG_CONFIG_HOME") or (Path.home() / ".config"))
        return (cfg / "systemd" / "user" / "agentic-workspace-bridge.service").is_file()
    return False


def _git_root_run(repo_dir: Path, *args: str, timeout: int = 20) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", "--no-optional-locks", *args],
        cwd=str(repo_dir), capture_output=True, text=True, timeout=timeout,
    )


def check_updates(repo_dir: Path = ROOT) -> dict:
    """Fetches origin and reports whether the workspace repo is behind its upstream (origin/main)."""
    fetch = _git_root_run(repo_dir, "fetch", "--quiet", "origin", timeout=25)
    if fetch.returncode != 0:
        raise RuntimeError((fetch.stderr or fetch.stdout or "git fetch origin failed").strip()[:300])

    branch_r = _git_root_run(repo_dir, "rev-parse", "--abbrev-ref", "HEAD")
    sha_r = _git_root_run(repo_dir, "rev-parse", "--short", "HEAD")
    if branch_r.returncode != 0 or sha_r.returncode != 0:
        raise RuntimeError("Could not read current Git branch/commit.")
    branch = branch_r.stdout.strip()
    current_sha = sha_r.stdout.strip()

    up_r = _git_root_run(repo_dir, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
    if up_r.returncode == 0 and up_r.stdout.strip():
        upstream = up_r.stdout.strip()
    else:
        has_origin_main = _git_root_run(repo_dir, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/main").returncode == 0
        upstream = "origin/main" if has_origin_main else f"origin/{branch}"

    dirty = bool(_git_root_run(repo_dir, "status", "--porcelain").stdout.strip())
    log_r = _git_root_run(repo_dir, "log", "--pretty=format:%h\t%s", f"HEAD..{upstream}")
    commits = []
    if log_r.returncode == 0:
        for line in log_r.stdout.splitlines():
            if "\t" in line:
                h, subj = line.split("\t", 1)
                commits.append({"sha": h.strip(), "subject": subj.strip()})
    ahead_r = _git_root_run(repo_dir, "rev-list", "--count", f"{upstream}..HEAD")
    ahead = int(ahead_r.stdout.strip()) if ahead_r.returncode == 0 and ahead_r.stdout.strip().isdigit() else 0

    return {
        "branch": branch,
        "current_sha": current_sha,
        "upstream": upstream,
        "up_to_date": len(commits) == 0,
        "behind": len(commits),
        "ahead": ahead,
        "dirty": dirty,
        "commits": commits,
    }


async def _run_update_job(cmd: List[str], old_sha: str, old_short: str) -> None:
    lines: List[str] = []
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            cwd=str(ROOT),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            env=dict(os.environ, WORKSPACE_API=API, WORKSPACE_BRIDGE_URL=f"http://127.0.0.1:{PORT}"),
        )
        assert proc.stdout is not None
        while True:
            raw = await proc.stdout.readline()
            if not raw:
                break
            line = _UPDATE_ANSI_RE.sub("", raw.decode("utf-8", "replace")).rstrip("\r\n")
            if line:
                lines.append(line)
                if len(lines) > 160:
                    lines = lines[-160:]
                if line.startswith("==>"):
                    UPDATE_JOB["step"] = line.lstrip("=> ").strip()
                UPDATE_JOB["log"] = "\n".join(lines)
                _persist_update_job()
        rc = await proc.wait()
        if rc != 0:
            err_line = next((l.lstrip("✗ ").strip() for l in reversed(lines) if "✗" in l), None)
            UPDATE_JOB.update(
                running=False, state="error",
                error=err_line or (lines[-1] if lines else f"update.sh exited with status {rc}"),
                log="\n".join(lines), finished_at=time.time(),
            )
            _persist_update_job()
            return

        new_sha_r = await asyncio.to_thread(_git_root_run, ROOT, "rev-parse", "HEAD")
        new_short_r = await asyncio.to_thread(_git_root_run, ROOT, "rev-parse", "--short", "HEAD")
        new_sha = new_sha_r.stdout.strip() if new_sha_r.returncode == 0 else old_sha
        new_short = new_short_r.stdout.strip() if new_short_r.returncode == 0 else old_short

        changed: List[str] = []
        if old_sha and new_sha and old_sha != new_sha:
            diff_r = await asyncio.to_thread(_git_root_run, ROOT, "diff", "--name-only", f"{old_sha}..{new_sha}")
            if diff_r.returncode == 0:
                changed = [l.strip() for l in diff_r.stdout.splitlines() if l.strip()]

        rebuilt_app = any(
            f in ("Dockerfile", "docker-compose.yml") or f.startswith(("backend/", "frontend/"))
            for f in changed
        )
        needs_bridge_restart = any(
            f in ("host/terminal_bridge.py", "host/cli_adapters.py", "host/requirements.txt", "host/service.sh", "host/launchagent.sh")
            for f in changed
        )
        svc_installed = _bridge_service_installed()
        restarting_bridge = needs_bridge_restart and svc_installed
        manual_bridge_restart = needs_bridge_restart and not svc_installed

        UPDATE_JOB.update(
            running=False, state="ok", step="Updated",
            new_sha=new_short, rebuilt_app=rebuilt_app,
            restarting_bridge=restarting_bridge, manual_bridge_restart=manual_bridge_restart,
            error=None, log="\n".join(lines), finished_at=time.time(),
        )
        _persist_update_job()

        if restarting_bridge:
            svc_script = shlex.quote(str(Path(HOST_DIR) / "service.sh"))
            subprocess.Popen(
                ["bash", "-c", f"sleep 2 && exec {svc_script} restart"],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
    except Exception as exc:
        UPDATE_JOB.update(
            running=False, state="error", error=str(exc) or type(exc).__name__,
            log="\n".join(lines), finished_at=time.time(),
        )
        _persist_update_job()


@app.get("/updates/check", dependencies=[Depends(check_origin)])
async def updates_check():
    """Fetches origin and checks if newer commits are available on main."""
    try:
        return await asyncio.to_thread(check_updates, ROOT)
    except Exception as exc:
        raise HTTPException(502, str(exc))


@app.get("/updates/status", dependencies=[Depends(check_origin)])
def updates_status():
    """Returns current or last automatic update job state."""
    return _load_update_job()


@app.post("/updates/apply", dependencies=[Depends(check_origin)])
async def updates_apply(body: Optional[dict] = None):
    """Runs host/update.sh --yes in the background: backup -> pull -> migrate/rebuild -> verify."""
    if UPDATE_JOB["running"]:
        raise HTTPException(409, "An update is already in progress.")
    script = Path(HOST_DIR) / "update.sh"
    if not script.is_file():
        raise HTTPException(500, "host/update.sh not found.")

    old_sha_r = await asyncio.to_thread(_git_root_run, ROOT, "rev-parse", "HEAD")
    old_short_r = await asyncio.to_thread(_git_root_run, ROOT, "rev-parse", "--short", "HEAD")
    old_sha = old_sha_r.stdout.strip() if old_sha_r.returncode == 0 else ""
    old_short = old_short_r.stdout.strip() if old_short_r.returncode == 0 else ""

    cmd = ["bash", str(script), "--yes", "--no-bridge-restart"]
    if isinstance(body, dict) and body.get("stash"):
        cmd.append("--stash")

    UPDATE_JOB.update(
        running=True, state="running", step="Starting update…",
        old_sha=old_short, new_sha="", rebuilt_app=False,
        restarting_bridge=False, manual_bridge_restart=False,
        error=None, log="", started_at=time.time(), finished_at=None,
    )
    _persist_update_job()
    asyncio.create_task(_run_update_job(cmd, old_sha, old_short))
    return UPDATE_JOB


def notify_host(title: str, message: str) -> None:
    """Native desktop notification (macOS via osascript, Linux via notify-send if installed)."""
    if sys.platform == "darwin" and shutil.which("osascript"):
        esc = lambda t: t.replace("\\", "\\\\").replace('"', '\\"')
        script = 'display notification "{}" with title "Agentic Workspace" subtitle "{}" sound name "Glass"'.format(esc(message), esc(title))
        subprocess.run(["osascript", "-e", script], capture_output=True, timeout=10)
    elif shutil.which("notify-send"):
        subprocess.run(["notify-send", f"Agentic Workspace — {title}", message], capture_output=True, timeout=10)


async def reminders_loop():
    """Every 30 s asks the workspace for due reminders (it marks them as notified) and shows them as notifications.
    Also re-attaches the Autopilot orchestrator to any running tasks after a bridge restart."""
    reattached = False
    while True:
        if not reattached:
            try:
                async with httpx.AsyncClient(timeout=5) as client:
                    r = await client.get(f"{API}/api/autopilot/active")
                    if r.status_code == 200:
                        for run in r.json().get("runs") or []:
                            if run.get("status") == "running":
                                _ensure_autopilot_driver(int(run["task_id"]))
                        reattached = True
            except Exception:
                pass
        await asyncio.sleep(30)
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                due = (await client.post(f"{API}/api/reminders/claim-due")).json()
            for r in due:
                await asyncio.to_thread(notify_host, "Reminder", r["title"])
        except Exception:
            pass  # the workspace may be restarting: try again next tick


# ---------- Autonomous Multi-Agent Autopilot Orchestrator ----------

AUTOPILOT_TASKS: Dict[int, asyncio.Task] = {}


def _pick_default_cli() -> str:
    for cand in AI_CLIS:
        if shutil.which(CLIS[cand]):
            return cand
    return "copilot"


async def _spawn_autopilot_session(
    task_id: int,
    task_data: dict,
    mode: str,
    session_key: str,
    subtask_id: int,
    round_num: int,
    max_rounds: int,
    profile: dict,
    default_cli: str = "",
) -> tuple[bool, str]:
    """Create a visible tmux session for an Autopilot turn (Executor or Reviewer). Returns (ok, error_or_empty)."""
    if not TMUX:
        return False, "tmux is not installed on the host"
    cli = profile.get("cli") or default_cli or _pick_default_cli()
    if cli not in AI_CLIS:
        cli = _pick_default_cli()
    binary = shutil.which(CLIS[cli])
    if not binary:
        return False, f"CLI '{CLIS[cli]}' is not installed on the host"

    account = profile.get("account") or ""
    model = profile.get("model") or ""
    effort = profile.get("effort") or ""
    credits = profile.get("max_credits") or ""

    # Resolve working directories (and worktree if enabled)
    data = task_data
    if data.get("use_worktrees") and not all(r.get("worktree_path") for r in data.get("repos") or []):
        try:
            async with httpx.AsyncClient(timeout=30) as client:
                br = await client.post(f"{API}/api/tasks/{task_id}/branch")
                if br.status_code == 200:
                    refreshed = await client.get(f"{API}/api/tasks/{task_id}")
                    if refreshed.status_code == 200:
                        data = refreshed.json()
        except Exception:
            pass
    host_paths = [to_host_path(r.get("worktree_path") or r["path"]) for r in data.get("repos") or []]
    missing = [r["name"] for r, p in zip(data.get("repos") or [], host_paths) if not p or not os.path.isdir(p)]
    if missing:
        return False, f"Repos missing on host: {', '.join(missing)}"
    cwd, extra = host_paths[0], host_paths[1:]

    shots = Path(HOST_DIR) / ".ui-shots"
    shots.mkdir(exist_ok=True)
    shots_dir = str(shots)

    if mode == "executor":
        # Take best-effort checkpoint before Executor (soft-skip if over 32 MiB/2000-file cap)
        try:
            async with httpx.AsyncClient(timeout=120) as client:
                cp = await client.post(f"{API}/api/tasks/{task_id}/checkpoints", json={
                    "name": f"Autopilot · before #{subtask_id} (r{round_num})",
                    "source": "executor",
                    "agent": f"autopilot:{cli}",
                })
                if cp.status_code == 409 and cp.headers.get("x-aw-checkpoint-limit") != "1":
                    return False, f"Checkpoint failed: {cp.json().get('detail', 'conflict')}"
        except Exception:
            pass

    base_prompt = bootstrap_prompt(task_id, data["title"], mode, "")
    if mode == "executor":
        addendum = (
            f" AUTOPILOT TURN (round {round_num}/{max_rounds}): focus strictly on subtask #{subtask_id}. "
            f"FIRST run `aw handoffs` and `aw show {subtask_id}` to read any Reviewer feedback or human decision from prior rounds. "
            f"Implement/fix cleanly, run `aw verify`, record a Design check note, and finish by running `aw review {subtask_id}` "
            f"(or `aw block {subtask_id} \"reason\"` if a human decision is genuinely required)."
        )
    else:
        addendum = (
            f" AUTOPILOT REVIEW TURN (round {round_num}/{max_rounds}) for subtask #{subtask_id}: "
            f"FIRST run `aw handoffs`, `aw show {subtask_id}`, and `aw review-diff`. "
            f"Publish findings via `aw findings SNAPSHOT '[...]'`, then YOU MUST conclude with ONE verdict: "
            f"`aw verdict approve --subtask {subtask_id} --summary \"...\"` (if acceptance criteria are satisfied and no CRITICAL/HIGH issues), "
            f"`aw verdict request-changes --subtask {subtask_id} --summary \"...\"` (if concrete fixes are needed), or "
            f"`aw verdict escalate --subtask {subtask_id} --summary \"...\" --question \"...\"` (if spec ambiguity or a human decision is needed)."
        )
    prompt = base_prompt + addendum

    cli_session = str(uuid.uuid4()) if cli in ("copilot", "claude") else ""
    before_agy_ids = agy_brain_ids() if cli == "agy" else set()
    argv = build_argv(
        cli=cli, binary=binary, mode=mode, extra_dirs=extra, shots_dir=shots_dir,
        model=model, effort=effort, credits=credits, prompt=prompt,
        cli_session=cli_session, resumable=False,
    )

    name = SESSION_PREFIX + session_key
    if tmux_has(name):
        await asyncio.to_thread(tmux_run, "kill-session", "-t", f"={name}")

    effective_account = account if cli == "copilot" else ""
    gh_tok = (await asyncio.to_thread(gh_token_for_account, effective_account)) if effective_account else None
    session_env = {
        "WORKSPACE_API": API,
        "WORKSPACE_MODE": mode,
        "WORKSPACE_TASK_ID": str(task_id),
        "WORKSPACE_CLI": cli,
        "WORKSPACE_MODEL": model,
        "WORKSPACE_ACCOUNT": effective_account or (copilot_account() or "" if cli == "copilot" else ""),
        "WORKSPACE_SESSION_KEY": session_key,
        "PATH": f"{HOST_DIR}{os.pathsep}{os.environ.get('PATH', '')}",
    }
    if gh_tok:
        session_env["COPILOT_GITHUB_TOKEN"] = gh_tok
        session_env["GH_TOKEN"] = gh_tok

    create = ["start-server"]
    for opt in TMUX_SETUP:
        create += [";", *opt]
    create += [";", "new-session", "-d", "-s", name, "-c", cwd, "-x", "120", "-y", "36"]
    for k, v in session_env.items():
        create += ["-e", f"{k}={v}"]
    env_prefix = ["env", f"PATH={session_env['PATH']}"]
    if gh_tok:
        env_prefix += [f"COPILOT_GITHUB_TOKEN={gh_tok}", f"GH_TOKEN={gh_tok}"]
    create += [shlex.join([*env_prefix, *argv])]

    res = await _start_tmux_with_account(create, cli, effective_account)
    if res.returncode != 0:
        return False, f"Could not create tmux session: {(res.stderr or '').strip()}"

    reg_base = {
        "key": session_key, "cli": cli, "mode": mode, "focus": "",
        "title": f"⚡ Autopilot · #{subtask_id} r{round_num} ({mode})",
        "model": model or None, "effort": effort or None, "max_credits": credits or None,
        "account": session_env["WORKSPACE_ACCOUNT"] or None,
    }
    if cli_session:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                await client.post(f"{API}/api/tasks/{task_id}/terminal-sessions", json={**reg_base, "cli_session": cli_session})
        except Exception:
            pass
    elif cli == "agy":
        asyncio.create_task(register_agy_when_ready(task_id, before_agy_ids, reg_base))

    return True, ""


async def _drive_autopilot(task_id: int, default_cli: str = "") -> None:
    """Background orchestrator driving Executor -> Verify -> Reviewer loops in visible tmux sessions."""
    try:
        while True:
            async with httpx.AsyncClient(timeout=15) as client:
                st_r = await client.get(f"{API}/api/tasks/{task_id}/autopilot")
                if st_r.status_code != 200:
                    return
                state = st_r.json()
                run = state.get("run")
                if not run:
                    return
                status = run.get("status")
                if status == "waiting_human":
                    q = run.get("escalation_question") or "Human decision needed"
                    await asyncio.to_thread(notify_host, f"Autopilot needs you (Task #{task_id})", q[:160])
                    return
                if status == "completed":
                    await asyncio.to_thread(notify_host, f"Autopilot complete (Task #{task_id})", "All subtasks are DONE — ready for final human review.")
                    return
                if status != "running":
                    return

                phase = run.get("current_phase")
                sub_id = run.get("current_subtask_id")
                rnd = int(run.get("round") or 1)
                max_rnd = int(run.get("max_rounds") or 2)
                if phase not in ("executor", "reviewer") or not sub_id:
                    return

                task_r = await client.get(f"{API}/api/tasks/{task_id}")
                if task_r.status_code != 200:
                    return
                task_data = task_r.json()

            profiles = state.get("effective_profiles") or {}
            prof = profiles.get(phase) or {}
            suffix = "ex" if phase == "executor" else "rv"
            session_key = f"ap-t{task_id}-s{sub_id}-r{rnd}-{suffix}"

            # Spawn session if it's not already running (e.g. fresh turn or reattached)
            if not tmux_has(SESSION_PREFIX + session_key):
                ok, err_msg = await _spawn_autopilot_session(
                    task_id, task_data, phase, session_key, sub_id, rnd, max_rnd, prof, default_cli=default_cli
                )
                async with httpx.AsyncClient(timeout=10) as client:
                    if not ok:
                        await client.post(f"{API}/api/tasks/{task_id}/autopilot/step", json={
                            "status": "waiting_human",
                            "phase": "human",
                            "escalation_reason": "spawn_failed",
                            "escalation_question": f"Could not launch {phase} session: {err_msg}",
                            "escalation_context": phase,
                            "last_error": err_msg,
                        })
                        await asyncio.to_thread(notify_host, f"Autopilot paused (Task #{task_id})", err_msg[:160])
                        return
                    await client.post(f"{API}/api/tasks/{task_id}/autopilot/step", json={
                        "active_session_key": session_key,
                        "phase": phase,
                    })

            # Poll until the turn completes via DB transition or tmux exit
            while True:
                await asyncio.sleep(3)
                async with httpx.AsyncClient(timeout=10) as client:
                    cur_r = await client.get(f"{API}/api/tasks/{task_id}/autopilot")
                    if cur_r.status_code != 200:
                        return
                    cur_run = (cur_r.json() or {}).get("run")
                    if not cur_run or cur_run.get("status") != "running":
                        break
                    # Check if state already moved (e.g. Reviewer called `aw verdict`, or human intervened)
                    if (
                        cur_run.get("current_phase") != phase
                        or cur_run.get("current_subtask_id") != sub_id
                        or int(cur_run.get("round") or 1) != rnd
                    ):
                        break

                    if phase == "executor":
                        sub_r = await client.get(f"{API}/api/subtasks/{sub_id}")
                        if sub_r.status_code == 200:
                            sub = sub_r.json()
                            sst = sub.get("status")
                            if sst == "IN_REVIEW":
                                await client.post(f"{API}/api/tasks/{task_id}/autopilot/step", json={
                                    "phase": "reviewer",
                                    "active_session_key": "",
                                    "handoff_from": "executor",
                                    "handoff_to": "reviewer",
                                    "handoff_verdict": "ready_for_review",
                                    "handoff_summary": f"Subtask #{sub_id} ({sub.get('title', '')}) verified and moved to IN_REVIEW.",
                                    "cli": prof.get("cli") or default_cli or None,
                                    "account": prof.get("account") or None,
                                    "model": prof.get("model") or None,
                                })
                                break
                            if sst == "BLOCKED":
                                reason = sub.get("blocked_reason") or f"Executor marked subtask #{sub_id} BLOCKED."
                                await client.post(f"{API}/api/tasks/{task_id}/autopilot/step", json={
                                    "status": "waiting_human",
                                    "phase": "human",
                                    "active_session_key": "",
                                    "escalation_reason": "blocked",
                                    "escalation_question": reason,
                                    "handoff_from": "executor",
                                    "handoff_to": "human",
                                    "handoff_verdict": "escalate_human",
                                    "handoff_summary": reason,
                                    "cli": prof.get("cli") or default_cli or None,
                                    "model": prof.get("model") or None,
                                })
                                break
                            if sst == "DONE":
                                # Human manually approved while watching! Advance cleanly.
                                await client.post(f"{API}/api/tasks/{task_id}/autopilot/answer", json={
                                    "action": "approve_slice",
                                    "answer": "Approved directly on the board.",
                                })
                                break

                if not tmux_has(SESSION_PREFIX + session_key):
                    # Session ended before completing its expected transition -> escalate cleanly
                    msg = (
                        f"Executor session ended before subtask #{sub_id} reached IN_REVIEW."
                        if phase == "executor"
                        else f"Reviewer session ended without running `aw verdict` for subtask #{sub_id}."
                    )
                    async with httpx.AsyncClient(timeout=10) as client:
                        await client.post(f"{API}/api/tasks/{task_id}/autopilot/step", json={
                            "status": "waiting_human",
                            "phase": "human",
                            "active_session_key": "",
                            "escalation_reason": "session_ended",
                            "escalation_question": msg,
                            "handoff_from": phase,
                            "handoff_to": "human",
                            "handoff_verdict": "escalate_human",
                            "handoff_summary": msg,
                        })
                    break
    except asyncio.CancelledError:
        return
    except Exception as exc:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                await client.post(f"{API}/api/tasks/{task_id}/autopilot/step", json={
                    "status": "waiting_human",
                    "phase": "human",
                    "escalation_reason": "orchestrator_error",
                    "escalation_question": f"Autopilot orchestrator encountered an error: {exc}",
                    "last_error": str(exc),
                })
        except Exception:
            pass
    finally:
        if AUTOPILOT_TASKS.get(task_id) is asyncio.current_task():
            AUTOPILOT_TASKS.pop(task_id, None)


def _ensure_autopilot_driver(task_id: int, default_cli: str = "") -> None:
    cur = AUTOPILOT_TASKS.get(task_id)
    if cur and not cur.done():
        return
    AUTOPILOT_TASKS[task_id] = asyncio.create_task(_drive_autopilot(task_id, default_cli=default_cli))


@app.post("/autopilot/drive/{task_id}", dependencies=[Depends(check_origin)])
async def drive_autopilot(task_id: int, request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}
    default_cli = str((body or {}).get("default_cli") or "")
    _ensure_autopilot_driver(task_id, default_cli=default_cli)
    return {"driving": True, "task_id": task_id}


@app.post("/autopilot/stop/{task_id}", dependencies=[Depends(check_origin)])
async def stop_autopilot_driver(task_id: int):
    t = AUTOPILOT_TASKS.pop(task_id, None)
    if t and not t.done():
        t.cancel()
    return {"driving": False, "task_id": task_id}


@app.get("/autopilot/driving", dependencies=[Depends(check_origin)])
def list_driving_autopilots():
    active = [tid for tid, t in list(AUTOPILOT_TASKS.items()) if not t.done()]
    return {"task_ids": active}


@app.get("/health")
def health():
    return {"ok": True, "tmux": TMUX is not None, "clis": {k: shutil.which(v) is not None for k, v in CLIS.items()}}


async def register_agy_when_ready(task_id: int, before_ids: set, payload_base: dict) -> None:
    """Polls ~/.gemini/antigravity-cli/brain/ for the newly allocated agy conversation ID and registers it."""
    for _ in range(60):  # up to 30 s
        await asyncio.sleep(0.5)
        new_ids = agy_brain_ids() - before_ids
        if new_ids:
            # Pick the most recently modified directory if multiple appeared simultaneously.
            root = Path.home() / ".gemini" / "antigravity-cli" / "brain"
            cid = max(new_ids, key=lambda i: (root / i).stat().st_mtime)
            try:
                async with httpx.AsyncClient(timeout=5) as client:
                    await client.post(f"{API}/api/tasks/{task_id}/terminal-sessions", json={
                        **payload_base, "cli_session": cid,
                    })
            except Exception:
                pass
            return


@app.websocket("/ws/terminal")
async def terminal(ws: WebSocket, task: int = Query(0), initiative: int = Query(0), cli: str = Query("copilot"), mode: str = Query("executor"),
                   session: str = Query(...), focus: str = "", resume: bool = False, reopen: bool = False, rec_id: int = Query(0, alias="rec"),
                   title: str = "", model: str = "", effort: str = "", credits: str = "", account: str = "", cols: int = 100, rows: int = 30):
    if not host_ok(ws.headers.get("host")) or ws.headers.get("origin") not in ALLOWED_ORIGINS:
        await ws.close(code=1008)
        return
    await ws.accept()

    async def fail(msg: str):
        await ws.send_text(f"\r\n\x1b[31m{msg}\x1b[0m\r\n")
        await ws.close()

    if not TMUX:
        return await fail("tmux is required on the host. It uses its own server and does not touch your tmux.")
    if not KEY_RE.match(session):
        return await fail("Invalid session key")
    if (mode == "initiative") != bool(initiative) or not (task or initiative):
        return await fail("Initiative sessions need `initiative`, task sessions need `task`")
    if initiative and reopen:
        return await fail("Initiative sessions cannot be reopened")
    cli_session = ""
    if reopen:  # reopen an ended session: the registry knows its CLI, mode and conversation id
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                r = await client.get(f"{API}/api/terminal-sessions/{rec_id}" if rec_id else f"{API}/api/terminal-sessions/by-key/{session}")
                r.raise_for_status()
                rec = r.json()
        except Exception as e:
            return await fail(f"Cannot read the saved session '{session}': {e}")
        if rec["task_id"] != task or not UUID_RE.match(rec["cli_session"]):
            return await fail("The saved session does not match this task")
        cli, mode, focus, cli_session = rec["cli"], rec["mode"], rec["focus"], rec["cli_session"]
        model, effort, credits = (model or rec.get("model") or "", effort or rec.get("effort") or "",
                                  credits or rec.get("max_credits") or "")
    if not (model or effort or credits or account) and not reopen and cli in AI_CLIS:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                if task and not initiative:
                    cfg_r = await client.get(f"{API}/api/tasks/{task}/agent-config")
                    if cfg_r.status_code == 200:
                        eff = (cfg_r.json().get("effective") or {}).get(mode) or {}
                        # Only inherit model/effort/credits if the effective CLI matches (or no explicit CLI was pinned)
                        if not eff.get("cli") or eff.get("cli") == cli:
                            model = model or eff.get("model") or ""
                            effort = effort or eff.get("effort") or ""
                            credits = credits or eff.get("max_credits") or ""
                            account = account or eff.get("account") or ""
                if not (model or effort or credits):
                    for s in (await client.get(f"{API}/api/mode-settings", params={"cli": cli})).json():
                        if s["mode"] == mode:
                            model, effort, credits = s["model"] or "", s["effort"] or "", s["max_credits"] or ""
        except Exception:
            pass
    if account and not LOGIN_RE.match(account):
        return await fail("Invalid account login")
    if (model and not MODEL_RE.match(model)) or (effort and effort not in EFFORTS) or (credits and not CREDITS_RE.match(credits)):
        return await fail("Invalid model, reasoning effort or credit limit")
    if mode not in MODES:
        return await fail(f"Unknown mode: {mode}")
    if cli not in CLIS:
        return await fail(f"Unknown CLI: {cli}")
    if focus and mode == "initiative" and not re.fullmatch(r"source-\d+", focus):
        return await fail("Invalid focus source")
    if focus and mode != "initiative" and (mode != "planner" or not DOC_RE.match(focus)):
        return await fail("Invalid focus document")
    name = SESSION_PREFIX + session
    exists = tmux_has(name)
    if resume and not exists:
        return await fail("The session no longer exists (it ended or you killed it). Press «Restart» to open a new one.")
    binary = shutil.which(CLIS[cli])
    if not exists and not binary:
        return await fail(f"Cannot find '{CLIS[cli]}' in your host PATH.")

    if not exists:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                r = await client.get(f"{API}/api/initiatives/{initiative}" if initiative else f"{API}/api/tasks/{task}")
                r.raise_for_status()
                data = r.json()
        except Exception as e:
            return await fail(f"Cannot read {'initiative ' + str(initiative) if initiative else 'task ' + str(task)} at {API}: {e}")
        if initiative:
            data["title"] = data["name"]  # the initiative overview is not technical: no repos, a scratch directory
            scratch = Path(HOST_DIR) / ".initiative-scratch"
            scratch.mkdir(exist_ok=True)
            cwd, extra = str(scratch), []
        else:
            if data.get("use_worktrees") and mode in ("executor", "reviewer") and not all(r.get("worktree_path") for r in data["repos"]):
                try:
                    async with httpx.AsyncClient(timeout=30) as client:
                        br = await client.post(f"{API}/api/tasks/{task}/branch")
                        if br.status_code == 200:
                            refreshed = await client.get(f"{API}/api/tasks/{task}")
                            if refreshed.status_code == 200:
                                data = refreshed.json()
                except Exception:
                    pass  # fall back to existing paths if branch creation is skipped/deferred
            host_paths = [to_host_path(r.get("worktree_path") or r["path"]) for r in data["repos"]]
            missing = [r["name"] for r, p in zip(data["repos"], host_paths) if not p or not os.path.isdir(p)]
            if missing:
                return await fail(f"Repos outside WORKSPACE_REPOS_HOST (.env) or missing on the host: {', '.join(missing)}")
            cwd, extra = host_paths[0], host_paths[1:]

        shots_dir = None
        if cli in AI_CLIS and mode in ("executor", "reviewer"):
            # screenshots from `aw shot` live here; the agent must be able to open them
            shots = Path(HOST_DIR) / ".ui-shots"
            shots.mkdir(exist_ok=True)
            shots_dir = str(shots)

        resumable = False
        before_agy_ids: set = set()
        prompt = bootstrap_prompt(initiative or task, data["title"], mode, focus) if cli in AI_CLIS else ""
        if cli in AI_CLIS:
            resumable = reopen and bool(cli_session) and cli_session_exists(cli, cli_session)
            if cli in ("copilot", "claude"):
                cli_session = cli_session or str(uuid.uuid4())
            elif cli == "agy" and not resumable:
                cli_session = ""
                before_agy_ids = agy_brain_ids()

        argv = build_argv(
            cli=cli, binary=binary, mode=mode, extra_dirs=extra, shots_dir=shots_dir,
            model=model, effort=effort, credits=credits, prompt=prompt,
            cli_session=cli_session, resumable=resumable,
        )

        if not initiative and mode == "executor" and cli != "shell":
            try:
                async with httpx.AsyncClient(timeout=120) as client:
                    response = await client.post(f"{API}/api/tasks/{task}/checkpoints", json={
                        "name": "Before Executor", "source": "executor", "agent": f"{cli} · {cli_session or session}"})
                    if response.status_code == 409:
                        detail = response.json().get("detail", "checkpoint conflict")
                        if response.headers.get("x-aw-checkpoint-limit") == "1":
                            await ws.send_text(
                                f"\r\n\x1b[33m⚠ Auto-checkpoint skipped: {detail}\r\n"
                                "  Executor will continue without a pre-run snapshot. Commit stable assets or update .gitignore to re-enable auto-checkpoints.\x1b[0m\r\n"
                            )
                        else:
                            return await fail(f"Executor checkpoint failed: {detail}")
                    else:
                        response.raise_for_status()
            except httpx.HTTPError as exc:
                return await fail(f"Cannot start Executor without a checkpoint: {exc}")

        effective_account = account if cli == "copilot" else ""
        gh_tok = (await asyncio.to_thread(gh_token_for_account, effective_account)) if effective_account else None
        session_env = {
            "WORKSPACE_API": API,
            "WORKSPACE_MODE": mode,
            "WORKSPACE_CLI": cli,
            "WORKSPACE_MODEL": model,
            "WORKSPACE_ACCOUNT": effective_account or (copilot_account() or "" if cli == "copilot" else ""),
            "WORKSPACE_SESSION_KEY": session,
            **({"WORKSPACE_INITIATIVE_ID": str(initiative)} if initiative else {"WORKSPACE_TASK_ID": str(task)}),
            "PATH": f"{HOST_DIR}{os.pathsep}{os.environ.get('PATH', '')}",
        }
        if gh_tok:
            session_env["COPILOT_GITHUB_TOKEN"] = gh_tok
            session_env["GH_TOKEN"] = gh_tok
        create = ["start-server"]
        for opt in TMUX_SETUP:
            create += [";", *opt]
        create += [";", "new-session", "-d", "-s", name, "-c", cwd, "-x", str(cols), "-y", str(rows)]
        for k, v in session_env.items():
            create += ["-e", f"{k}={v}"]
        # tmux does not apply PATH via -e (it keeps the server's), so it is passed through `env` in the command.
        env_prefix = ["env", f"PATH={session_env['PATH']}"]
        if gh_tok:
            env_prefix += [f"COPILOT_GITHUB_TOKEN={gh_tok}", f"GH_TOKEN={gh_tok}"]
        create += [shlex.join([*env_prefix, *argv])]
        r = await _start_tmux_with_account(create, cli, effective_account)
        if r.returncode != 0:
            return await fail(f"Could not create the tmux session: {r.stderr.strip()}")
        reg_base = {
            "key": session, "cli": cli, "mode": mode, "focus": focus,
            "title": title[:300] or data["title"],
            "model": model or None, "effort": effort or None, "max_credits": credits or None,
            "account": session_env["WORKSPACE_ACCOUNT"] or None,
        }
        if not initiative and cli_session:
            try:
                async with httpx.AsyncClient(timeout=5) as client:
                    await client.post(f"{API}/api/tasks/{task}/terminal-sessions", json={**reg_base, "cli_session": cli_session})
            except Exception:
                pass  # the registry only powers "reopen"; never block the terminal because of it
        elif not initiative and cli == "agy":
            asyncio.create_task(register_agy_when_ready(task, before_agy_ids, reg_base))

    attach = tmux_cmd("attach-session", "-d", "-t", f"={name}")
    pid, fd = pty.fork()
    if pid == 0:
        os.closerange(3, 1024)
        os.execve(TMUX, attach, tmux_env())

    sid = next(SESSION_IDS)
    SESSIONS[sid] = {"pid": pid, "key": session, "task": task, "cli": cli, "mode": mode, "started": time.time()}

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
    in_copy_mode = exists  # if reattaching to a session left scrolled up, first keystroke exits copy-mode cleanly
    try:
        while True:
            msg = json.loads(await ws.receive_text())
            mtype = msg.get("type")
            if mtype == "input":
                if in_copy_mode:
                    await asyncio.to_thread(tmux_run, "copy-mode", "-q", "-t", f"={name}:")
                    in_copy_mode = False
                os.write(fd, msg["data"].encode())
            elif mtype == "scroll":
                in_copy_mode = await asyncio.to_thread(
                    scroll_pane, name, int(msg.get("lines") or 0), int(msg.get("col") or 1), int(msg.get("row") or 1)
                )
            elif mtype == "resize":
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
