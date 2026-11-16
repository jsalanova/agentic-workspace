from tests.conftest import mk_task, mk_project, mk_repo, mk_subtask


def test_repo_registry(client):
    r = client.post("/api/repos", json={"name": "a", "path": "a"})
    assert r.status_code == 201
    assert client.post("/api/repos", json={"name": "a", "path": "b"}).status_code == 409  # name
    assert client.post("/api/repos", json={"name": "x", "path": "../escape"}).status_code == 409
    assert client.post("/api/repos", json={"name": "x", "path": "/etc"}).status_code == 409
    assert client.post("/api/repos", json={"name": "x", "path": "y", "clone_url": "ext::sh -c id"}).status_code == 409
    rid = r.json()["id"]
    assert client.get("/api/repos/{}/status".format(rid)).json()["current_branch"] == "main"
    assert [x["name"] for x in client.get("/api/repos").json()["repos"]] == ["a"]
    assert client.patch("/api/repos/{}".format(rid), json={"verify_command": "true"}).json()["verify_command"] == "true"

    pid = mk_project(client, repo=rid)
    assert client.delete("/api/repos/{}".format(rid)).status_code == 409  # in use
    client.delete("/api/projects/{}".format(pid))
    assert client.delete("/api/repos/{}".format(rid)).status_code == 204


def test_discover(client):
    import os
    from app.core.config import settings
    from app.modules.workspace import git
    git.ensure_repo(os.path.join(settings.repos_root, "found"))
    git.ensure_repo(os.path.join(settings.repos_root, "group", "nested"))
    mk_repo(client, "found")
    paths = sorted(d["path"] for d in client.get("/api/repos/discover").json())
    assert paths == ["group/nested"]


def test_hierarchy_and_isolation(client):
    p1, p2 = mk_project(client, "A"), mk_project(client, "B")
    e1 = mk_task(client, p1)
    mk_subtask(client, e1)
    assert len(client.get("/api/projects/{}/tasks".format(p1)).json()) == 1
    assert client.get("/api/projects/{}/tasks".format(p2)).json() == []
    assert client.post("/api/projects", json={"name": "A", "repo_id": mk_repo(client, "z")}).status_code == 409
    assert client.post("/api/projects", json={"name": "N", "repo_id": 999}).status_code == 409
    assert client.get("/api/projects/{}".format(p1)).json()["task_counts"]["TODO"] == 1


def test_task_extra_repos_and_context(client):
    extra = mk_repo(client, "extra")
    p = mk_project(client, "A")
    prim = client.get("/api/projects/{}".format(p)).json()["repo_id"]
    e = mk_task(client, p, repo_ids=[extra, prim, 999][:2])  # primary is deduped
    d = client.get("/api/tasks/{}".format(e)).json()
    assert d["repo_ids"] == [extra] and [r["id"] for r in d["repos"]] == [prim, extra]
    assert client.post("/api/projects/{}/tasks".format(p), json={"title": "x", "repo_ids": [999]}).status_code == 409
    client.put("/api/context", json={"content": "G"})
    client.put("/api/projects/{}/context".format(p), json={"content": "PC"})
    client.patch("/api/tasks/{}".format(e), json={"description": "scope!"})
    ctx = client.get("/api/tasks/{}/context".format(e)).json()
    assert ctx["global_context"] == "G" and ctx["project_context"] == "PC"
    assert "scope!" in ctx["combined"] and "extra" in ctx["combined"]
    assert client.patch("/api/tasks/{}".format(e), json={"repo_ids": []}).json()["repo_ids"] == []


def test_subtask_workflow_rules(client):
    p = mk_project(client)
    e = mk_task(client, p)
    t1 = mk_subtask(client, e, priority="LOW")
    t2 = mk_subtask(client, e, priority="HIGH", depends_on=[t1])
    assert client.get("/api/tasks/{}/board".format(e)).json()["ready_subtask_ids"] == [t1]

    st = lambda t, s, **k: client.patch("/api/subtasks/{}/status".format(t), json={"status": s, **k})
    assert st(t2, "IN_PROGRESS").status_code == 409
    assert client.get("/api/tasks/{}".format(e)).json()["status"] == "TODO"
    assert st(t1, "IN_PROGRESS").status_code == 200
    assert client.get("/api/tasks/{}".format(e)).json()["status"] == "IN_PROGRESS"  # auto
    assert st(t1, "DONE").status_code == 409
    assert st(t1, "BLOCKED").status_code == 409
    assert st(t1, "IN_REVIEW").status_code == 200
    assert client.post("/api/subtasks/{}/approve".format(t2)).status_code == 409
    assert client.post("/api/subtasks/{}/approve".format(t1)).json()["status"] == "DONE"
    assert st(t2, "IN_PROGRESS").status_code == 200


def test_task_done_requires_subtasks_done(client):
    p = mk_project(client)
    e = mk_task(client, p)
    t = mk_subtask(client, e)
    close = lambda: client.patch("/api/tasks/{}/status".format(e), json={"status": "DONE"})
    assert close().status_code == 409
    client.patch("/api/subtasks/{}/status".format(t), json={"status": "IN_REVIEW"})
    client.post("/api/subtasks/{}/approve".format(t))
    assert close().json()["status"] == "DONE"
    board = client.get("/api/projects/{}/board".format(p)).json()
    assert [x["id"] for x in board["columns"]["DONE"]] == [e]


def test_cycle_and_cross_task_deps(client):
    p = mk_project(client)
    e1, e2 = mk_task(client, p), mk_task(client, p, "Other")
    t1 = mk_subtask(client, e1)
    t2 = mk_subtask(client, e1, depends_on=[t1])
    assert client.patch("/api/subtasks/{}".format(t1), json={"depends_on": [t2]}).status_code == 409
    other = mk_subtask(client, e2)
    assert client.post("/api/tasks/{}/subtasks".format(e1), json={"title": "x", "depends_on": [other]}).status_code == 409


def test_notes_and_delete_cascade(client):
    p = mk_project(client)
    e = mk_task(client, p)
    t = mk_subtask(client, e)
    client.post("/api/subtasks/{}/notes".format(t), json={"content": "hello"})
    assert client.get("/api/subtasks/{}".format(t)).json()["notes"][0]["content"] == "hello"
    assert client.delete("/api/projects/{}".format(p)).status_code == 204
    assert client.get("/api/subtasks/{}".format(t)).status_code == 404
    assert client.get("/api/tasks/{}".format(e)).status_code == 404
