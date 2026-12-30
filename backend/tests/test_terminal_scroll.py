import shutil
import sys
import time
import uuid
from pathlib import Path

import pytest

HOST_DIR = Path(__file__).resolve().parents[2] / "host"
if str(HOST_DIR) not in sys.path:
    sys.path.insert(0, str(HOST_DIR))

import terminal_bridge as tb


def test_scroll_pane_logic_without_tmux(monkeypatch):
    calls = []

    class Res:
        def __init__(self, stdout="", returncode=0):
            self.stdout = stdout
            self.returncode = returncode

    state = {"pane": "0|0|0|0|100", "after_down": "1"}

    def fake_tmux(*args):
        calls.append(args)
        if args[0] == "list-panes":
            return Res(state["pane"] + "\n")
        if "display-message" in args:
            return Res(state["after_down"] + "\n")
        return Res()

    monkeypatch.setattr(tb, "tmux_run", fake_tmux)

    # Normal buffer, scroll up -> enters copy-mode -e and scrolls up
    assert tb.scroll_pane("s1", -4) is True
    assert calls[-1] == ("copy-mode", "-e", "-t", "=s1:", ";", "send-keys", "-t", "=s1:", "-X", "-N", "4", "scroll-up")

    # Normal buffer, already in copy-mode, scroll down reaching bottom -> exits copy-mode
    state["pane"] = "1|0|0|0|100"
    state["after_down"] = "0"
    assert tb.scroll_pane("s1", 4) is False
    assert "scroll-down" in calls[-1]

    # Normal buffer, not in copy-mode, scroll down -> safe no-op
    calls.clear()
    state["pane"] = "0|0|0|0|100"
    assert tb.scroll_pane("s1", 3) is False
    assert len(calls) == 1  # only list-panes

    # Mouse-aware app (e.g. Copilot CLI) -> forwards SGR wheel sequence
    calls.clear()
    state["pane"] = "0|1|1|1|0"
    assert tb.scroll_pane("s1", -2, col=15, row=8) is False
    assert calls[-1] == ("send-keys", "-t", "=s1:", "-l", "\x1b[<64;15;8M\x1b[<64;15;8M")

    # Alt-screen pager without mouse (e.g. less) -> forwards Up/Down arrows
    calls.clear()
    state["pane"] = "0|1|0|0|0"
    assert tb.scroll_pane("s1", 2) is False
    assert calls[-1] == ("send-keys", "-t", "=s1:", "-l", "\x1b[B\x1b[B")


@pytest.mark.skipif(not shutil.which("tmux"), reason="tmux not installed")
def test_scroll_pane_normal_history_and_mouse_forwarding(monkeypatch, tmp_path):
    sock = f"aw-test-scroll-{uuid.uuid4().hex[:8]}"
    monkeypatch.setattr(tb, "TMUX_SOCKET", sock)
    try:
        # 1. Normal-buffer session with scrollback (like agy / claude / shell)
        r = tb.tmux_run(
            "start-server", ";",
            "set-option", "-g", "status", "off", ";",
            "set-option", "-g", "mouse", "off", ";",
            "set-option", "-g", "history-limit", "5000", ";",
            "new-session", "-d", "-s", "normal", "-x", "80", "-y", "10",
            "bash -c 'for i in $(seq 1 40); do echo line-$i; done; sleep 15'",
        )
        assert r.returncode == 0, r.stderr
        time.sleep(0.4)

        # Scrolling down when not in copy-mode is a safe no-op (never sends arrows).
        assert tb.scroll_pane("normal", 3) is False

        # Scrolling up enters copy-mode and moves up through tmux history.
        assert tb.scroll_pane("normal", -5) is True
        pos = tb.tmux_run("list-panes", "-t", "=normal:", "-F", "#{pane_in_mode}|#{scroll_position}").stdout.strip()
        assert pos == "1|5"

        # Scrolling down back to the bottom exits copy-mode automatically (-e).
        assert tb.scroll_pane("normal", 5) is False
        pos = tb.tmux_run("list-panes", "-t", "=normal:", "-F", "#{pane_in_mode}|#{scroll_position}").stdout.strip()
        assert pos.startswith("0|")

        # 2. Normal-buffer session with zero scrollback does not enter copy-mode unnecessarily.
        tb.tmux_run("new-session", "-d", "-s", "empty", "-x", "80", "-y", "10", "sleep 15")
        time.sleep(0.2)
        assert tb.scroll_pane("empty", -3) is False
        assert tb.tmux_run("list-panes", "-t", "=empty:", "-F", "#{pane_in_mode}").stdout.strip() == "0"

        # 3. Mouse-aware alternate-screen app (like Copilot CLI): forwards SGR wheel sequences.
        out_file = tmp_path / "mouse_seq.bin"
        expected = b"\x1b[<64;12;7M\x1b[<65;12;7M"
        py_script = (
            "import sys, tty, termios; "
            "fd=sys.stdin.fileno(); old=termios.tcgetattr(fd); tty.setraw(fd); "
            "sys.stdout.write('\\x1b[?1049h\\x1b[?1003h\\x1b[?1006h'); sys.stdout.flush(); "
            f"data=sys.stdin.buffer.read({len(expected)}); open({str(out_file)!r}, 'wb').write(data); "
            "termios.tcsetattr(fd, termios.TCSADRAIN, old)"
        )
        tb.tmux_run("new-session", "-d", "-s", "copilot_like", "-x", "80", "-y", "10",
                    f"python3 -c {py_script!r}")
        time.sleep(0.5)
        assert tb.scroll_pane("copilot_like", -1, col=12, row=7) is False
        assert tb.scroll_pane("copilot_like", 1, col=12, row=7) is False
        time.sleep(0.3)
        assert out_file.read_bytes() == expected
    finally:
        tb.tmux_run("kill-server")
