import os

os.environ["WORKSPACE_DATABASE_URL"] = "sqlite://"

import pytest
from fastapi.testclient import TestClient

import app.modules.kanban.models  # noqa: F401
from app.core.database import Base, engine
from app.main import app


@pytest.fixture()
def client():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    return TestClient(app)


def mk_project(c, name="P1"):
    return c.post("/api/projects", json={"name": name}).json()["id"]


def mk_task(c, pid, **kw):
    r = c.post("/api/projects/{}/tasks".format(pid), json=dict(title="t", **kw))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_projects_are_isolated(client):
    a, b = mk_project(client, "A"), mk_project(client, "B")
    mk_task(client, a)
    assert len(client.get("/api/projects/{}/tasks".format(a)).json()) == 1
    assert client.get("/api/projects/{}/tasks".format(b)).json() == []
    assert client.post("/api/projects", json={"name": "A"}).status_code == 409


def test_workflow_and_rules(client):
    p = mk_project(client)
    t1 = mk_task(client, p, priority="LOW")
    t2 = mk_task(client, p, priority="HIGH", depends_on=[t1])
    board = client.get("/api/projects/{}/board".format(p)).json()
    assert board["ready_task_ids"] == [t1]

    st = lambda t, s, **k: client.patch("/api/tasks/{}/status".format(t), json={"status": s, **k})
    assert st(t2, "IN_PROGRESS").status_code == 409
    assert st(t1, "IN_PROGRESS").status_code == 200
    assert st(t1, "DONE").status_code == 409
    assert st(t1, "BLOCKED").status_code == 409
    assert st(t1, "IN_REVIEW").status_code == 200
    assert client.post("/api/tasks/{}/approve".format(t2)).status_code == 409
    assert client.post("/api/tasks/{}/approve".format(t1)).json()["status"] == "DONE"
    assert st(t2, "IN_PROGRESS").status_code == 200


def test_cycle_and_cross_project_deps(client):
    p, q = mk_project(client, "A"), mk_project(client, "B")
    t1 = mk_task(client, p)
    t2 = mk_task(client, p, depends_on=[t1])
    assert client.patch("/api/tasks/{}".format(t1), json={"depends_on": [t2]}).status_code == 409
    other = mk_task(client, q)
    assert client.post("/api/projects/{}/tasks".format(p), json={"title": "x", "depends_on": [other]}).status_code == 409


def test_notes_context_delete(client):
    p = mk_project(client)
    t = mk_task(client, p)
    client.post("/api/tasks/{}/notes".format(t), json={"content": "hello"})
    assert client.get("/api/tasks/{}".format(t)).json()["notes"][0]["content"] == "hello"
    client.put("/api/context", json={"content": "G"})
    client.put("/api/projects/{}/context".format(p), json={"content": "P"})
    ctx = client.get("/api/projects/{}/context".format(p)).json()
    assert ctx["global_context"] == "G" and ctx["project_context"] == "P"
    assert client.get("/api/projects/{}".format(p)).json()["task_counts"]["TODO"] == 1
    assert client.delete("/api/projects/{}".format(p)).status_code == 204
    assert client.get("/api/tasks/{}".format(t)).status_code == 404
