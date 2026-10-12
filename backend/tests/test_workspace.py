from tests.conftest import mk_epic, mk_project, mk_repo, mk_task, write


def test_multi_repo_branch_commit_diff(client):
    extra = mk_repo(client, "extra")
    p = mk_project(client, "P")
    e = mk_epic(client, p, title="Add Feature X", repo_ids=[extra])
    t = mk_task(client, e)
    prim = client.get("/api/projects/{}".format(p)).json()["repo_id"]

    assert client.post("/api/epics/{}/repos/{}/commit".format(e, extra), json={"message": "x"}).status_code == 409
    branches = client.post("/api/epics/{}/branch".format(e)).json()
    assert [b["repo_name"] for b in branches] == ["p-repo", "extra"]
    assert all(b["branch"] == "epic-{}-add-feature-x".format(e) and b["base_branch"] == "main" for b in branches)
    assert client.post("/api/epics/{}/branch".format(e)).status_code == 200  # idempotent

    url = "/api/epics/{}/repos/{}/commit".format(e, extra)
    assert client.post(url, json={"message": "x"}).status_code == 409  # nothing to commit
    write("extra", "a.txt", "hello\n")
    c = client.post(url, json={"message": "add a", "task_id": t})
    assert c.status_code == 201 and c.json()["message"] == "[epic #{}][task #{}] add a".format(e, t)
    assert client.post(url, json={"message": "x", "task_id": 999}).status_code == 409
    assert client.post("/api/epics/{}/repos/999/commit".format(e), json={"message": "x"}).status_code == 409

    write("extra", "b.txt", "wip\n")
    diffs = client.get("/api/epics/{}/diff".format(e)).json()
    by = {d["repo_name"]: d for d in diffs}
    assert "+hello" in by["extra"]["diff"] and len(by["extra"]["commits"]) == 1 and by["extra"]["uncommitted_changes"]
    assert by["p-repo"]["commits"] == []

    ws = {w["repo_id"]: w for w in client.get("/api/epics/{}/workspace".format(e)).json()}
    assert ws[extra]["epic_branch"] and ws[extra]["clean"] is False and ws[prim]["clean"] is True
    notes = client.get("/api/tasks/{}/notes".format(t)).json()
    assert any(n["author"] == "system" and "add a" in n["content"] for n in notes)
    hist = client.get("/api/projects/{}/commands".format(p), params={"epic_id": e}).json()
    assert len(hist) >= 3


def test_review_gate_runs_per_repo_verification(client):
    r1 = mk_repo(client, "one", verify="test -f ok.txt")
    r2 = mk_repo(client, "two", verify="true")
    p = mk_project(client, repo=r1)
    e = mk_epic(client, p, repo_ids=[r2])
    t = mk_task(client, e)
    st = lambda s: client.patch("/api/tasks/{}/status".format(t), json={"status": s})
    assert st("IN_PROGRESS").status_code == 200
    r = st("IN_REVIEW")
    assert r.status_code == 409 and "Verification failed" in r.json()["detail"] and "[one]" in r.json()["detail"]
    assert client.get("/api/tasks/{}".format(t)).json()["status"] == "IN_PROGRESS"

    write("one", "ok.txt", "1")
    assert st("IN_REVIEW").status_code == 200
    runs = client.get("/api/projects/{}/commands".format(p), params={"task_id": t}).json()
    assert sorted(r["exit_code"] for r in runs if r["kind"] == "verify") == [0, 0, 0, 1]
    assert len(client.post("/api/epics/{}/verify".format(e)).json()) == 2


def test_verify_timeout_and_no_gate(client):
    r = mk_repo(client, "slow", verify="sleep 30")
    p = mk_project(client, repo=r)
    e = mk_epic(client, p)
    t = mk_task(client, e)
    out = client.post("/api/epics/{}/verify".format(e)).json()[0]
    assert out["exit_code"] == -1 and "timed out" in out["output"]
    client.patch("/api/repos/{}".format(r), json={"verify_command": ""})
    assert client.post("/api/epics/{}/verify".format(e)).status_code == 409
    assert client.patch("/api/tasks/{}/status".format(t), json={"status": "IN_REVIEW"}).status_code == 200


def test_monorepo_folders_are_scoped(client):
    import os
    from app.core.config import settings
    from app.modules.workspace import git
    mono = os.path.join(settings.repos_root, "mono")
    git.ensure_repo(mono)
    for d in ("svc-a", "svc-b"):
        os.makedirs(os.path.join(mono, d))
    a = mk_repo(client, "svc-a", None) if False else client.post(
        "/api/repos", json={"name": "svc-a", "path": "mono/svc-a"}).json()["id"]
    b = client.post("/api/repos", json={"name": "svc-b", "path": "mono/svc-b"}).json()["id"]
    assert client.post("/api/repos", json={"name": "bad", "path": "mono/nope"}).status_code == 409
    p = mk_project(client, repo=a)
    e = mk_epic(client, p, repo_ids=[b])
    assert client.post("/api/epics/{}/branch".format(e)).status_code == 200
    write("mono/svc-a", "a.txt", "A\n")
    write("mono/svc-b", "b.txt", "B\n")
    assert client.post("/api/epics/{}/repos/{}/commit".format(e, a), json={"message": "a"}).status_code == 201
    by = {d["repo_name"]: d for d in client.get("/api/epics/{}/diff".format(e)).json()}
    assert "a.txt" in by["svc-a"]["diff"] and "b.txt" not in by["svc-a"]["diff"]
    assert by["svc-b"]["commits"] == [] and by["svc-b"]["uncommitted_changes"]
