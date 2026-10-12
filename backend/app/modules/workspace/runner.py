"""Subprocess execution with timeout and process-group kill. No DB or HTTP knowledge."""
import os
import signal
import subprocess
import time
from dataclasses import dataclass
from typing import List, Union

MAX_OUTPUT = 20000  # keep the tail: errors are usually at the end


@dataclass
class RunResult:
    exit_code: int
    output: str
    duration_ms: int
    timed_out: bool = False

    @property
    def ok(self) -> bool:
        return self.exit_code == 0


def _env() -> dict:
    env = dict(os.environ)
    env.setdefault("GIT_AUTHOR_NAME", "Agentic Workspace")
    env.setdefault("GIT_AUTHOR_EMAIL", "agent@workspace.local")
    env.setdefault("GIT_COMMITTER_NAME", env["GIT_AUTHOR_NAME"])
    env.setdefault("GIT_COMMITTER_EMAIL", env["GIT_AUTHOR_EMAIL"])
    env["GIT_TERMINAL_PROMPT"] = "0"
    return env


def _tail(text: str, limit: int) -> str:
    return text if len(text) <= limit else "...[truncated]...\n" + text[-limit:]


def run(cmd: Union[List[str], str], cwd: str, timeout: int, shell: bool = False,
        max_output: int = MAX_OUTPUT) -> RunResult:
    start = time.monotonic()
    proc = subprocess.Popen(
        cmd, cwd=cwd, shell=shell, env=_env(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, errors="replace", start_new_session=True,
    )
    try:
        out, _ = proc.communicate(timeout=timeout)
        code, timed_out = proc.returncode, False
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)
        out, _ = proc.communicate()
        out += "\n[timed out after {}s]".format(timeout)
        code, timed_out = -1, True
    return RunResult(code, _tail(out or "", max_output), int((time.monotonic() - start) * 1000), timed_out)
