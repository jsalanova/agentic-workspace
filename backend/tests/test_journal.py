from tests.conftest import mk_task, mk_project, mk_repo


def test_journal_crud_and_context(client):
    eid = mk_task(client, mk_project(client, repo=mk_repo(client)))
    url = "/api/tasks/{}/journal".format(eid)
    n = client.post(url, json={"kind": "discarded", "content": "Redis cache\nis out"})
    assert n.status_code == 201 and n.json()["author"] == "human"
    assert client.post(url, json={"kind": "bogus", "content": "x"}).status_code == 409
    nid = client.post(url, json={"kind": "achieved", "content": "Endpoint done"}).json()["id"]
    assert client.patch("{}/{}".format(url, nid), json={"content": "Endpoint done and tested"}).json()["kind"] == "achieved"
    assert [x["kind"] for x in client.get(url).json()] == ["discarded", "achieved"]

    combined = client.get("/api/tasks/{}/context".format(eid)).json()["combined"]
    assert "[discarded] Redis cache is out" in combined and "[achieved] Endpoint done and tested" in combined

    assert client.delete("{}/{}".format(url, nid)).status_code == 204
    assert client.delete("{}/{}".format(url, nid)).status_code == 404
    assert client.delete("/api/tasks/{}".format(eid)).status_code == 204


def test_archive_task(client):
    pid = mk_project(client, repo=mk_repo(client))
    eid = mk_task(client, pid)
    board = lambda q="": client.get("/api/projects/{}/board{}".format(pid, q)).json()
    assert client.patch("/api/tasks/{}/archive".format(eid), json={"archived": True}).json()["archived"] is True
    active, arch = board(), board("?archived=true")
    assert sum(len(v) for v in active["columns"].values()) == 0 and active["archived_count"] == 1
    assert [e["id"] for v in arch["columns"].values() for e in v] == [eid]
    client.patch("/api/tasks/{}/archive".format(eid), json={"archived": False})
    assert sum(len(v) for v in board()["columns"].values()) == 1 and board()["archived_count"] == 0


def test_done_tasks_auto_archive_after_a_week(client):
    from datetime import datetime, timedelta, timezone
    from app.core.database import SessionLocal
    from app.modules.kanban.models import Task
    pid = mk_project(client, repo=mk_repo(client))
    old, fresh = mk_task(client, pid, title="old"), mk_task(client, pid, title="fresh")
    for t in (old, fresh):
        assert client.patch("/api/tasks/{}/status".format(t), json={"status": "DONE"}).status_code == 200
    with SessionLocal() as db:
        db.get(Task, old).done_at = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=8)
        db.commit()
    board = client.get("/api/projects/{}/board".format(pid)).json()
    assert [t["id"] for t in board["columns"]["DONE"]] == [fresh] and board["archived_count"] == 1
    # restoring an auto-archived task gives it a new week instead of archiving it again
    client.patch("/api/tasks/{}/archive".format(old), json={"archived": False})
    assert {t["id"] for t in client.get("/api/projects/{}/board".format(pid)).json()["columns"]["DONE"]} == {old, fresh}
