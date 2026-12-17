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
