from tests.conftest import mk_project, mk_task


def mk_initiative(c, name="Filters"):
    r = c.post("/api/initiatives", json={"name": name, "ticket": "PROD-1"})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def mk_epic(c, iid, name="Search"):
    r = c.post("/api/initiatives/{}/epics".format(iid), json={"name": name})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_progress_and_projects(client):
    iid = mk_initiative(client)
    eid = mk_epic(client, iid)
    p1, p2 = mk_project(client, "A"), mk_project(client, "B")
    t1 = mk_task(client, p1, epic_id=eid)
    mk_task(client, p2, epic_id=eid)
    mk_task(client, p1)  # not in the epic
    assert client.patch("/api/tasks/{}/status".format(t1), json={"status": "DONE"}).status_code == 200

    d = client.get("/api/initiatives/{}".format(iid)).json()
    assert d["progress"] == {"total": 2, "done": 1, "percent": 50}
    assert d["epics"][0]["progress"]["percent"] == 50
    assert [p["name"] for p in d["projects"]] == ["A", "B"]
    assert len(client.get("/api/epics/{}".format(eid)).json()["tasks"]) == 2

    r = client.patch("/api/initiatives/{}".format(iid), json={"progress_override": 80})
    assert r.json()["progress"]["percent"] == 80
    r = client.patch("/api/initiatives/{}".format(iid), json={"progress_override": None})
    assert r.json()["progress"]["percent"] == 50


def test_assign_move_and_unassign_task(client):
    iid = mk_initiative(client)
    e1, e2 = mk_epic(client, iid, "E1"), mk_epic(client, iid, "E2")
    tid = mk_task(client, mk_project(client), epic_id=e1)
    assert client.patch("/api/tasks/{}".format(tid), json={"epic_id": e2}).json()["epic_id"] == e2
    assert client.patch("/api/tasks/{}".format(tid), json={"epic_id": 999}).status_code == 404
    assert client.patch("/api/tasks/{}".format(tid), json={"epic_id": None}).json()["epic_id"] is None


def test_deleting_epic_or_initiative_keeps_tasks(client):
    iid = mk_initiative(client)
    eid = mk_epic(client, iid)
    tid = mk_task(client, mk_project(client), epic_id=eid)
    assert client.delete("/api/initiatives/{}".format(iid)).status_code == 204
    assert client.get("/api/epics/{}".format(eid)).status_code == 404
    assert client.get("/api/tasks/{}".format(tid)).json()["epic_id"] is None


def test_unique_name(client):
    mk_initiative(client)
    assert client.post("/api/initiatives", json={"name": "Filters"}).status_code == 409


def _seed(client):
    from app.core.database import SessionLocal
    from app.modules.templates import service
    with SessionLocal() as db:
        service.seed_defaults(db)


def test_sections_come_from_the_initiative_template(client):
    _seed(client)
    iid = mk_initiative(client)
    secs = client.get("/api/initiatives/{}/sections".format(iid)).json()
    assert [s["title"] for s in secs][:3] == ["Summary", "Problem & Opportunity", "Scope"]
    assert secs[0]["hint"] and secs[0]["content"] == ""
    assert client.get("/api/templates?kind=task").json()[0]["name"] == "Jira ticket"


def test_edit_reorder_and_complete_sections(client):
    _seed(client)
    iid = mk_initiative(client)
    secs = client.get("/api/initiatives/{}/sections".format(iid)).json()
    sid = secs[0]["id"]
    r = client.patch("/api/sections/{}".format(sid), json={"content": "Hello", "author": "agent"}).json()
    assert (r["content"], r["updated_by"]) == ("Hello", "agent")

    ids = [s["id"] for s in secs][::-1]
    out = client.put("/api/initiatives/{}/sections/order".format(iid), json={"ids": ids}).json()
    assert [s["id"] for s in out] == ids
    assert client.put("/api/initiatives/{}/sections/order".format(iid), json={"ids": ids[1:]}).status_code == 409

    client.delete("/api/sections/{}".format(sid))
    tpl = client.get("/api/templates?kind=initiative").json()[0]["id"]
    again = client.post("/api/initiatives/{}/sections/from-template".format(iid), json={"template_id": tpl}).json()
    assert len(again) == len(secs) and again[-1]["title"] == "Summary"  # the deleted one is restored, none duplicated
    task_tpl = client.get("/api/templates?kind=task").json()[0]["id"]
    assert client.post("/api/initiatives/{}/sections/from-template".format(iid), json={"template_id": task_tpl}).status_code == 409
