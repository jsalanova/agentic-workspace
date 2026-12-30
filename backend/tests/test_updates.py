import json
import subprocess
import sys
from pathlib import Path

HOST_DIR = Path(__file__).resolve().parents[2] / "host"
if str(HOST_DIR) not in sys.path:
    sys.path.insert(0, str(HOST_DIR))

import terminal_bridge as tb


def _git(cwd: Path, *args: str) -> str:
    r = subprocess.run(["git", *args], cwd=str(cwd), check=True, capture_output=True, text=True)
    return r.stdout.strip()


def test_check_updates_detects_up_to_date_behind_and_dirty(tmp_path):
    origin = tmp_path / "origin.git"
    _git(tmp_path, "init", "--bare", "-b", "main", str(origin))

    seed = tmp_path / "seed"
    _git(tmp_path, "clone", str(origin), str(seed))
    _git(seed, "config", "user.email", "test@example.com")
    _git(seed, "config", "user.name", "Test")
    (seed / "README.md").write_text("v1\n")
    _git(seed, "add", ".")
    _git(seed, "commit", "-m", "chore: initial")
    _git(seed, "push", "-u", "origin", "main")

    local = tmp_path / "local"
    _git(tmp_path, "clone", str(origin), str(local))

    res0 = tb.check_updates(local)
    assert res0["branch"] == "main"
    assert res0["up_to_date"] is True
    assert res0["behind"] == 0
    assert res0["dirty"] is False
    assert res0["commits"] == []

    # Push two new commits to origin/main
    (seed / "README.md").write_text("v2\n")
    _git(seed, "commit", "-am", "feat: second commit")
    (seed / "README.md").write_text("v3\n")
    _git(seed, "commit", "-am", "fix: third commit")
    _git(seed, "push", "origin", "main")

    # Dirty local working tree + 2 incoming commits
    (local / "local-untracked.txt").write_text("wip\n")
    res1 = tb.check_updates(local)
    assert res1["up_to_date"] is False
    assert res1["behind"] == 2
    assert res1["dirty"] is True
    assert [c["subject"] for c in res1["commits"]] == ["fix: third commit", "feat: second commit"]


def test_load_update_job_recovers_persisted_state(monkeypatch, tmp_path):
    state_file = tmp_path / "aw-update.json"
    monkeypatch.setattr(tb, "_UPDATE_STATE_FILE", state_file)
    monkeypatch.setitem(tb.UPDATE_JOB, "state", "idle")
    monkeypatch.setitem(tb.UPDATE_JOB, "running", False)

    state_file.write_text(json.dumps({
        "running": False, "state": "ok", "step": "Updated",
        "old_sha": "aaa1111", "new_sha": "bbb2222", "rebuilt_app": True, "pid": 999999,
    }), encoding="utf-8")
    loaded = tb._load_update_job()
    assert loaded["state"] == "ok"
    assert loaded["new_sha"] == "bbb2222"
    assert loaded["rebuilt_app"] is True
    assert "pid" not in loaded
