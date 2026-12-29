"""CLI-specific command builders, session checks, and output parsers for the host terminal bridge."""
import json
import os
import re
from pathlib import Path
from typing import Dict, List, Optional, Set

MODEL_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,60}$")
UUID_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")

DEFAULT_SHELL = os.environ.get("SHELL") or ("/bin/bash" if Path("/bin/bash").exists() else "/bin/sh")
CLIS: Dict[str, str] = {
    "copilot": "copilot",
    "agy": "agy",
    "claude": "claude",
    "shell": DEFAULT_SHELL,
}
AI_CLIS = ("copilot", "agy", "claude")

# Copilot --deny-tool rules (aw also applies its own per-mode command list).
NET_DENY = ["shell(curl:*)", "shell(wget:*)", "shell(nc:*)"]
READ_ONLY_DENY = [
    "write", "shell(git commit:*)", "shell(git push:*)", "shell(git checkout:*)",
    "shell(git reset:*)", "shell(rm:*)", "shell(sudo:*)",
] + NET_DENY
DESTRUCTIVE_DENY = [
    "shell(git push:*)", "shell(git reset --hard:*)", "shell(git clean:*)", "shell(git branch -D:*)",
    "shell(git checkout:*)", "shell(git switch:*)", "shell(rm -rf:*)", "shell(sudo:*)",
] + NET_DENY
MODES = {
    "executor": DESTRUCTIVE_DENY,
    "planner": READ_ONLY_DENY,
    "reviewer": READ_ONLY_DENY,
    "researcher": READ_ONLY_DENY,
    "initiative": READ_ONLY_DENY,
}

# Antigravity (`agy`) ephemeral --settings permission rules.
AGY_EFFORTS = {"none", "low", "medium", "high", "xhigh", "max"}
AGY_NET_DENY = ["command(curl)", "command(wget)", "command(nc)"]
AGY_READ_ONLY_DENY = [
    "command(git commit)", "command(git push)", "command(git checkout)",
    "command(git reset)", "command(rm)", "command(sudo)",
] + AGY_NET_DENY
AGY_DESTRUCTIVE_DENY = [
    "command(git push)", "command(git reset --hard)", "command(git clean)",
    "command(git branch -D)", "command(git checkout)", "command(git switch)",
    "command(rm -rf)", "command(sudo)",
] + AGY_NET_DENY


def agy_session_settings(mode: str) -> str:
    """Ephemeral per-session JSON passed to `agy --settings` (never persisted to settings.json)."""
    deny = AGY_DESTRUCTIVE_DENY if mode == "executor" else AGY_READ_ONLY_DENY
    return json.dumps({"permissions": {"allow": ["command(aw)"], "deny": deny}}, separators=(",", ":"))


def agy_brain_dir(home: Optional[Path] = None) -> Path:
    return (home or Path.home()) / ".gemini" / "antigravity-cli" / "brain"


def agy_brain_ids(home: Optional[Path] = None) -> Set[str]:
    root = agy_brain_dir(home)
    if not root.is_dir():
        return set()
    return {p.name for p in root.iterdir() if p.is_dir() and UUID_RE.match(p.name)}


def cli_session_exists(cli: str, sid: str, home: Optional[Path] = None) -> bool:
    """Does the CLI still keep conversation `sid` locally on the host?"""
    base = home or Path.home()
    if cli == "copilot":
        return (base / ".copilot" / "session-state" / sid).is_dir()
    if cli == "claude":
        return any((base / ".claude" / "projects").glob(f"*/{sid}.jsonl"))
    if cli == "agy":
        return (agy_brain_dir(base) / sid).is_dir()
    return False


def build_argv(
    cli: str,
    binary: str,
    mode: str,
    extra_dirs: List[str],
    shots_dir: Optional[str],
    model: str,
    effort: str,
    credits: str,
    prompt: str,
    cli_session: str,
    resumable: bool,
) -> List[str]:
    """Builds the CLI command line for a workspace terminal session."""
    argv = [binary]
    if cli == "shell":
        return argv

    dirs = list(extra_dirs) + ([shots_dir] if shots_dir else [])
    for p in dirs:
        argv += ["--add-dir", p]

    if cli == "copilot":
        if model:
            argv += [f"--model={model}"]
        if effort:
            argv += [f"--reasoning-effort={effort}"]
        if credits:
            argv += [f"--max-ai-credits={credits}"]
        argv += ["--allow-tool=shell(aw:*)"] + [f"--deny-tool={d}" for d in MODES[mode]]
        argv += [f"--session-id={cli_session}"] + ([] if resumable else ["-i", prompt])
        return argv

    if cli == "claude":
        if model:
            argv += [f"--model={model}"]
        if resumable:
            argv += ["--resume", cli_session]
        else:
            argv += ["--session-id", cli_session, prompt]
        return argv

    if cli == "agy":
        if model:
            argv += ["--model", model]
        if effort and effort in AGY_EFFORTS:
            argv += ["--effort", effort]
        argv += ["--mode", "auto" if mode == "executor" else "plan"]
        argv += ["--settings", agy_session_settings(mode)]
        if resumable and cli_session:
            argv += ["--conversation", cli_session]
        else:
            argv += ["-i", prompt]
        return argv

    raise ValueError(f"Unsupported CLI: {cli}")


def _agy_category(model_id: str, label: str) -> str:
    low = f"{model_id} {label}".lower()
    if "orchestrator" in low:
        return "Orchestrator"
    if "gemini" in low:
        return "Gemini"
    if "claude" in low:
        return "Claude"
    if "gpt" in low:
        return "GPT"
    return ""


def parse_agy_models(stdout: str) -> List[dict]:
    """Parses `agy models` stdout (`<model-id>\\t<Display Name>` or whitespace-separated columns)."""
    out, seen = [], set()
    for raw in stdout.splitlines():
        line = ANSI_RE.sub("", raw.split("\r")[-1]).strip()
        if not line or line.lower().startswith("fetching "):
            continue
        parts = re.split(r"\t+|\s{2,}", line, maxsplit=1)
        if len(parts) < 2:
            continue
        mid, label = parts[0].strip(), parts[1].strip()
        if mid and mid not in seen and MODEL_RE.match(mid):
            seen.add(mid)
            out.append({"model_id": mid, "label": label[:100], "category": _agy_category(mid, label)})
    return out


def parse_agy_usage(stdout: str) -> dict:
    """Parses `agy usage --json` output into a clean quota payload (`groups`, `description`)."""
    text = ANSI_RE.sub("", stdout).strip()
    start = text.find("{")
    if start < 0:
        raise RuntimeError("Unexpected output from `agy usage --json`")
    data = json.loads(text[start:])
    cmd = (data.get("command") or {}).get("data") or {}
    groups = cmd.get("groups")
    if not isinstance(groups, list):
        raise RuntimeError("No quota groups returned by `agy usage --json`")
    cleaned = []
    for g in groups:
        buckets = []
        for b in g.get("buckets") or []:
            frac = b.get("remaining_fraction")
            if frac is None:
                continue
            buckets.append({
                "id": str(b.get("id") or ""),
                "name": str(b.get("name") or ""),
                "window": str(b.get("window") or ""),
                "remaining_fraction": max(0.0, min(1.0, float(frac))),
                "reset_time": b.get("reset_time") or None,
                "description": str(b.get("description") or ""),
            })
        cleaned.append({
            "name": str(g.get("name") or ""),
            "description": str(g.get("description") or ""),
            "buckets": buckets,
        })
    return {"description": str(cmd.get("description") or ""), "groups": cleaned}
