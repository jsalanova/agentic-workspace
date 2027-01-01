from pathlib import Path

from app.core.config import settings
from app.modules.workspace import checkpoints, git
from tests.conftest import mk_project, mk_repo, mk_task, write


def test_restore_preview_backup_and_compare(client):
    extra = mk_repo(client, "extra")
    p = mk_project(client, "Demo")
    task = mk_task(client, p, repo_ids=[extra])
    url = f"/api/tasks/{task}/checkpoints"
    root = Path(settings.repos_root) / "demo-repo"
    write("demo-repo", "tracked", "original\n")
    write("demo-repo", "removed", "original\n")
    write("demo-repo", ".gitignore", "ignored\n")
    git._git(str(root), "add", ".")
    git._git(str(root), "commit", "-m", "base")
    write("demo-repo", "ignored", "local only")
    write("demo-repo", "tracked", "work in progress\n")
    saved = client.post(url, json={"name": "Before Executor", "source": "executor"}).json()
    assert saved["repos"][0]["files"] == ["tracked"]
    assert client.post(f"/api/tasks/{task}/branch").status_code == 200
    write("demo-repo", "tracked", "new\n")
    (root / "removed").unlink()
    binary = Path(settings.repos_root) / "extra" / "new file"
    binary.write_bytes(b"\0\xff")
    key = f"{url}/{saved['id']}"
    preview = client.get(key + "/compare").json()
    assert [f["action"] for f in preview["files"]] == ["create", "modify", "delete"]
    assert "+work in progress" in preview["files"][1]["diff"]
    body = {"preview": preview["preview"], "confirm": True}
    assert client.post(key + "/restore", json={**body, "confirm": False}).status_code == 422
    backup = client.post(key + "/restore", json=body).json()
    assert backup["source"] == "backup"
    assert not binary.exists()
    assert (root / "tracked").read_text() == "work in progress\n"
    assert (root / "removed").read_text() == "original\n"
    assert (root / "ignored").read_text() == "local only"
    comparison = client.get(key + "/compare", params={"other": backup["id"]}).json()
    assert comparison["files"] == preview["files"] and comparison["preview"] is None
    undo = f"{url}/{backup['id']}"
    body["preview"] = client.get(undo + "/compare").json()["preview"]
    assert client.post(undo + "/restore", json=body).status_code == 200
    assert binary.read_bytes() == b"\0\xff" and not (root / "removed").exists()
    assert len(client.get(url).json()) == 3


def test_checkpoint_rejects_stale_preview_wrong_task_branch_index_and_head(client):
    project = mk_project(client, "Demo")
    task = mk_task(client, project)
    url = f"/api/tasks/{task}/checkpoints"
    root = Path(settings.repos_root) / "demo-repo"
    row = client.post(url, json={"name": "Start"}).json()
    other = mk_task(client, project)
    assert client.get(f"/api/tasks/{other}/checkpoints/{row['id']}/compare").status_code == 404
    key = f"{url}/{row['id']}"
    write("demo-repo", "file", "first")
    preview = client.get(key + "/compare").json()["preview"]
    write("demo-repo", "file", "second")
    assert client.post(key + "/restore", json={"preview": preview, "confirm": True}).status_code == 409
    assert (root / "file").read_text() == "second"
    git.checkout(str(root), "unrelated", True)
    assert client.get(key + "/compare").status_code == 409
    git.checkout(str(root), "main")
    git._git(str(root), "add", "file")
    assert client.get(key + "/compare").status_code == 409
    git._git(str(root), "commit", "-m", "other")
    assert client.get(key + "/compare").status_code == 409
    assert len(client.get(url).json()) == 1


def test_checkpoint_rolls_back_partial_writes_and_rejects_symlinks(client, monkeypatch):
    task = mk_task(client, mk_project(client, "Demo"))
    url = f"/api/tasks/{task}/checkpoints"
    root = Path(settings.repos_root) / "demo-repo"
    row = client.post(url, json={"name": "Empty"}).json()
    key = f"{url}/{row['id']}"
    write("demo-repo", "a", "one")
    write("demo-repo", "b", "two")
    preview = client.get(key + "/compare").json()["preview"]
    original = checkpoints._write

    def fail_second(path, item):
        if path.name == "b":
            raise OSError("disk failure")
        original(path, item)

    monkeypatch.setattr(checkpoints, "_write", fail_second)
    result = client.post(key + "/restore", json={"preview": preview, "confirm": True})
    assert result.status_code == 409 and "Rolled back" in result.json()["detail"]
    assert (root / "a").read_text() == "one" and (root / "b").read_text() == "two"
    assert client.get(url).json()[0]["source"] == "backup"
    (root / "link").symlink_to(root / "a")
    assert client.post(url, json={"name": "Unsafe"}).status_code == 409


def test_checkpoint_and_git_on_unborn_repo_without_commits(client):
    unborn = Path(settings.repos_root) / "fresh-empty"
    unborn.mkdir()
    git._git(str(unborn), "init", "-b", "main")
    assert git.has_head(str(unborn)) is False
    assert git.current_branch(str(unborn)) == "main"

    repo_id = mk_repo(client, "fresh-empty")
    status = client.get(f"/api/repos/{repo_id}/status").json()
    assert status["is_repo"] is True and status["current_branch"] == "main"

    project_id = mk_project(client, "Fresh", repo=repo_id)
    task_id = mk_task(client, project_id)
    url = f"/api/tasks/{task_id}/checkpoints"

    # Digest works with untracked & staged files on an unborn repo.
    write("fresh-empty", "hello.txt", "v1\n")
    d1 = git.worktree_digest(str(unborn))
    write("fresh-empty", "hello.txt", "v2\n")
    assert git.worktree_digest(str(unborn)) != d1

    # Executor auto-checkpoint succeeds on an unborn repo with head == "".
    saved = client.post(url, json={"name": "Before Executor", "source": "executor"}).json()
    assert saved["repos"][0]["branch"] == "main"
    assert saved["repos"][0]["head"] == ""
    assert saved["repos"][0]["files"] == ["hello.txt"]

    # Compare and restore work before any commit exists.
    write("fresh-empty", "hello.txt", "mutated\n")
    write("fresh-empty", "extra.txt", "new\n")
    key = f"{url}/{saved['id']}"
    preview = client.get(key + "/compare").json()
    assert [(f["path"], f["action"]) for f in preview["files"]] == [
        ("extra.txt", "delete"),
        ("hello.txt", "modify"),
    ]
    res = client.post(key + "/restore", json={"preview": preview["preview"], "confirm": True})
    assert res.status_code == 200
    assert (unborn / "hello.txt").read_text() == "v2\n"
    assert not (unborn / "extra.txt").exists()

    # Worktrees enabled on an unborn repo returns a clear actionable error (not raw git fatal).
    assert client.patch(f"/api/projects/{project_id}", json={"use_worktrees": True}).status_code == 200
    wt_err = client.post(f"/api/tasks/{task_id}/branch")
    assert wt_err.status_code == 409 and "initial commit" in wt_err.json()["detail"].lower()

    # Non-worktree branch creation on an unborn repo is idempotent (Run next works before first commit).
    assert client.patch(f"/api/projects/{project_id}", json={"use_worktrees": False}).status_code == 200
    b1 = client.post(f"/api/tasks/{task_id}/branch")
    assert b1.status_code == 200, b1.text
    b2 = client.post(f"/api/tasks/{task_id}/branch")
    assert b2.status_code == 200, b2.text
    assert b2.json()[0]["branch"] == b1.json()[0]["branch"]
    assert git.current_branch(str(unborn)) == b1.json()[0]["branch"]

    # Once an initial commit is made, HEAD changes from "" to a SHA, invalidating pre-commit restore.
    git._git(str(unborn), "add", "hello.txt")
    git._git(str(unborn), "commit", "-m", "initial")
    assert git.has_head(str(unborn)) is True
    assert client.get(key + "/compare").status_code == 409


def test_checkpoint_supports_relative_in_repo_symlinks_and_flags_limits(client, monkeypatch):
    project = mk_project(client, "SymDemo")
    task = mk_task(client, project)
    url = f"/api/tasks/{task}/checkpoints"
    root = Path(settings.repos_root) / "symdemo-repo"
    write("symdemo-repo", "target.txt", "cursor data\n")
    (root / "alias").symlink_to("target.txt")
    git._git(str(root), "add", ".")
    git._git(str(root), "commit", "-m", "base with symlink")

    # Modify tracked symlink and add an untracked relative symlink
    (root / "alias").unlink()
    (root / "alias").symlink_to("other.txt")
    (root / "extra-link").symlink_to("target.txt")

    saved = client.post(url, json={"name": "With relative symlinks"})
    assert saved.status_code == 201, saved.text
    cp = saved.json()
    assert set(cp["repos"][0]["files"]) == {"alias", "extra-link"}

    # Mutate both symlinks and restore back to checkpoint
    (root / "alias").unlink()
    (root / "alias").symlink_to("mutated.txt")
    (root / "extra-link").unlink()
    key = f"{url}/{cp['id']}"
    preview = client.get(key + "/compare").json()
    assert len(preview["files"]) == 2
    assert any("symlink -> other.txt" in f["diff"] for f in preview["files"])
    res = client.post(key + "/restore", json={"preview": preview["preview"], "confirm": True})
    assert res.status_code == 200, res.text
    assert (root / "alias").is_symlink() and (root / "alias").readlink() == Path("other.txt")
    assert (root / "extra-link").is_symlink() and (root / "extra-link").readlink() == Path("target.txt")

    # Escaping relative symlink MUST still be rejected (without limit header)
    (root / "escape").symlink_to("../../etc/passwd")
    esc = client.post(url, json={"name": "Escape"})
    assert esc.status_code == 409
    assert esc.headers.get("x-aw-checkpoint-limit") is None
    (root / "escape").unlink()

    # Limit exceeded returns 409 WITH X-AW-Checkpoint-Limit: 1 so Executor can soft-warn instead of blocking
    monkeypatch.setattr(checkpoints, "MAX_FILES", 1)
    write("symdemo-repo", "f1", "a")
    write("symdemo-repo", "f2", "b")
    lim = client.post(url, json={"name": "TooMany"})
    assert lim.status_code == 409
    assert lim.headers.get("x-aw-checkpoint-limit") == "1"
    assert "More than 1 local changes" in lim.json()["detail"]
