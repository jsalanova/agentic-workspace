import os
import shutil

import pytest
from fastapi.testclient import TestClient

import app.modules.kanban.models  # noqa: F401
import app.modules.workspace.models  # noqa: F401
from app.core.config import settings
from app.core.database import Base, engine
from app.main import app


@pytest.fixture()
def client():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    for entry in os.listdir(settings.projects_dir):
        shutil.rmtree(os.path.join(settings.projects_dir, entry), ignore_errors=True)
    return TestClient(app)


def setup_project(c, verify=None, repo="repo"):
    pid = c.post("/api/projects", json={"name": "W"}).json()["id"]
    r = c.put("/api/projects/{}/workspace".format(pid), json={"repo_path": repo, "verify_command": verify})
    assert r.status_code == 200, r.text
    tid = c.post("/api/projects/{}/tasks".format(pid), json={"title": "Add Feature X"}).json()["id"]
    return pid, tid


def write(repo, name, content):
    with open(os.path.join(settings.projects_dir, "repo", name), "w") as f:
        f.write(content)


def test_workspace_status_and_traversal(client):
    pid, _ = setup_project(client)
    st = client.get("/api/projects/{}/workspace".format(pid)).json()
    assert st["is_repo"] and st["current_branch"] == "main" and st["clean"] is True
    r = client.put("/api/projects/{}/workspace".format(pid), json={"repo_path": "../escape"})
    assert r.status_code == 409
    r = client.put("/api/projects/{}/workspace".format(pid), json={"repo_path": "x", "clone_url": "ext::sh -c id"})
    assert r.status_code == 409


def test_branch_commit_diff(client):
    pid, tid = setup_project(client)
    assert client.post("/api/tasks/{}/commit".format(tid), json={"message": "x"}).status_code == 409
    b = client.post("/api/tasks/{}/branch".format(tid)).json()
    assert b["branch"] == "task-{}-add-feature-x".format(tid) and b["base_branch"] == "main"
    assert client.post("/api/tasks/{}/branch".format(tid)).status_code == 200  # idempotent
    assert client.post("/api/tasks/{}/commit".format(tid), json={"message": "x"}).status_code == 409  # nothing

    write("repo", "a.txt", "hello\n")
    c = client.post("/api/tasks/{}/commit".format(tid), json={"message": "add a"})
    assert c.status_code == 201 and c.json()["message"] == "[task #{}] add a".format(tid)
    write("repo", "b.txt", "wip\n")
    d = client.get("/api/tasks/{}/diff".format(tid)).json()
    assert "+hello" in d["diff"] and len(d["commits"]) == 1 and d["uncommitted_changes"] is True
    notes = client.get("/api/tasks/{}/notes".format(tid)).json()
    assert any(n["author"] == "system" and "add a" in n["content"] for n in notes)
    assert len(client.get("/api/projects/{}/commands".format(pid)).json()) >= 3


def test_review_gate_runs_verification(client):
    pid, tid = setup_project(client, verify="test -f ok.txt")
    st = lambda s: client.patch("/api/tasks/{}/status".format(tid), json={"status": s})
    assert st("IN_PROGRESS").status_code == 200
    r = st("IN_REVIEW")
    assert r.status_code == 409 and "Verification failed" in r.json()["detail"]
    assert client.get("/api/tasks/{}".format(tid)).json()["status"] == "IN_PROGRESS"

    write("repo", "ok.txt", "1")
    assert st("IN_REVIEW").status_code == 200
    runs = client.get("/api/projects/{}/commands".format(pid), params={"task_id": tid}).json()
    assert [r["exit_code"] for r in runs if r["kind"] == "verify"] == [0, 1]
    assert client.post("/api/tasks/{}/verify".format(tid)).json()["exit_code"] == 0


def test_verify_timeout_and_no_gate(client):
    pid, tid = setup_project(client, verify="sleep 30")
    r = client.post("/api/tasks/{}/verify".format(tid)).json()
    assert r["exit_code"] == -1 and "timed out" in r["output"]
    client.put("/api/projects/{}/workspace".format(pid), json={"repo_path": "repo"})
    assert client.patch("/api/tasks/{}/status".format(tid), json={"status": "IN_REVIEW"}).status_code == 200
