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


def test_draft_approve_reject_and_history(client):
    _seed(client)
    iid = mk_initiative(client)
    sid = client.get("/api/initiatives/{}/sections".format(iid)).json()[0]["id"]
    assert client.post("/api/sections/{}/approve".format(sid), json={}).status_code == 409  # nothing to approve

    d = client.put("/api/sections/{}/draft".format(sid), json={"content": "v1"}).json()
    assert (d["draft"], d["draft_by"], d["content"]) == ("v1", "agent", "")
    assert [(i["kind"], i["id"]) for i in client.get("/api/overview").json()["inbox"]] == [("DRAFT", sid)]
    r = client.post("/api/sections/{}/approve".format(sid), json={}).json()
    assert (r["content"], r["updated_by"], r["draft"]) == ("v1", "agent", None)
    assert client.get("/api/overview").json()["inbox"] == []
    assert client.get("/api/sections/{}/versions".format(sid)).json() == []  # nothing replaced yet

    client.put("/api/sections/{}/draft".format(sid), json={"content": "v2"})
    r = client.post("/api/sections/{}/approve".format(sid), json={"content": "v2 edited"}).json()
    assert (r["content"], r["updated_by"]) == ("v2 edited", "human")
    vs = client.get("/api/sections/{}/versions".format(sid)).json()
    assert [(v["content"], v["author"]) for v in vs] == [("v1", "agent")]

    client.put("/api/sections/{}/draft".format(sid), json={"content": "nope"})
    assert client.delete("/api/sections/{}/draft".format(sid)).json()["draft"] is None
    assert client.get("/api/sections/{}/versions".format(sid)).json()[0]["content"] == "v1"

    back = client.post("/api/sections/{}/versions/{}/restore".format(sid, vs[0]["id"])).json()
    assert back["content"] == "v1"
    assert [v["content"] for v in client.get("/api/sections/{}/versions".format(sid)).json()] == ["v2 edited", "v1"]


def test_context_lists_work_and_sections(client):
    _seed(client)
    iid = mk_initiative(client)
    eid = mk_epic(client, iid, "Search epic")
    tid = mk_task(client, mk_project(client, "Storefront"), "Add facets", epic_id=eid)
    client.post("/api/tasks/{}/journal".format(tid), json={"kind": "decision", "content": "Use server-side facets"})
    ctx = client.get("/api/initiatives/{}/context".format(iid)).json()["combined"]
    for needle in ("Initiative «Filters»", "Search epic", "Add facets", "Storefront", "Use server-side facets", "Summary"):
        assert needle in ctx


def test_roadmap_gaps_and_export(client):
    _seed(client)
    iid = mk_initiative(client)
    eid = mk_epic(client, iid, "Search epic")
    assert client.get("/api/initiatives/{}/roadmap".format(iid)).json()["mermaid"] == ""  # no dates yet
    client.patch("/api/epics/{}".format(eid), json={"start_date": "2026-01-05", "target_date": "2026-02-20"})
    chart = client.get("/api/initiatives/{}/roadmap".format(iid)).json()["mermaid"]
    assert chart.startswith("gantt") and "Search epic" in chart and "2026-02-20" in chart

    sid = client.get("/api/initiatives/{}/sections".format(iid)).json()[0]["id"]
    client.patch("/api/sections/{}".format(sid), json={"content": "Scope is TBD for now, **bold** and a [link](http://x.y)."})
    msgs = [g["message"] for g in client.get("/api/initiatives/{}/gaps".format(iid)).json()]
    assert any("TBD/TODO" in m for m in msgs) and any("is empty" in m for m in msgs)

    client.put("/api/sections/{}/draft".format(sid), json={"content": "unapproved draft text"})
    md = client.get("/api/initiatives/{}/export".format(iid)).json()["content"]
    assert "```mermaid" in md and "Scope is TBD" in md and "unapproved" not in md
    assert "flowchart LR" in md and "class IDEA current" in md
    assert md.index("## Plan") < md.index("### Roadmap") < md.index("### Stage flow")  # the roadmap sits inside Plan
    assert "unapproved draft text" in client.get("/api/initiatives/{}/export?drafts=true".format(iid)).json()["content"]
    jira = client.get("/api/initiatives/{}/export?format=jira".format(iid)).json()["content"]
    assert "h1. " in jira and "h2. " in jira and "{code:mermaid}" in jira and "[link|http://x.y]" in jira and "*bold*" in jira
    assert "||" in jira


def test_sources(client):
    _seed(client)
    iid = mk_initiative(client)
    r = client.post("/api/initiatives/{}/sources".format(iid), json={"name": "notes.md", "content": "# Goal\nFaster search"})
    assert r.status_code == 201 and r.json()["size"] > 0
    sid = r.json()["id"]
    assert client.get("/api/sources/{}".format(sid)).json()["content"].startswith("# Goal")
    assert [x["name"] for x in client.get("/api/initiatives/{}/sources".format(iid)).json()] == ["notes.md"]
    assert client.post("/api/initiatives/{}/sources".format(iid), json={"name": "x", "content": "  "}).status_code == 409
    assert client.post("/api/initiatives/{}/sources".format(iid), json={"name": "x", "pdf_base64": "bm90IGEgcGRm"}).status_code == 409
    assert client.delete("/api/sources/{}".format(sid)).status_code == 204
    assert client.get("/api/sources/{}".format(sid)).status_code == 404


def test_features_accept_and_coverage(client):
    _seed(client)
    iid = mk_initiative(client)
    f = client.post("/api/initiatives/{}/features".format(iid), json={"title": "Facets", "description": "Filter by brand", "value": "Faster discovery"})
    assert f.status_code == 201 and f.json()["status"] == "PROPOSED"
    fid = f.json()["id"]
    assert client.post("/api/initiatives/{}/features".format(iid), json={"title": "facets"}).status_code == 409
    gaps = [g["message"] for g in client.get("/api/initiatives/{}/gaps".format(iid)).json()]
    assert any("awaiting a decision" in m for m in gaps)

    a = client.post("/api/features/{}/accept".format(fid)).json()
    assert a["status"] == "ACCEPTED" and a["epic_id"]
    assert client.post("/api/features/{}/accept".format(fid)).json()["epic_id"] == a["epic_id"]  # no second epic
    assert [e["name"] for e in client.get("/api/initiatives/{}".format(iid)).json()["epics"]] == ["Facets"]

    cov = client.get("/api/initiatives/{}/coverage".format(iid)).json()[0]
    assert cov["has_epic"] and not cov["has_criteria"] and cov["in_sections"] == []
    gaps = [g["message"] for g in client.get("/api/initiatives/{}/gaps".format(iid)).json()]
    assert any("no acceptance criteria" in m for m in gaps) and any("not mentioned" in m for m in gaps)

    sid = client.get("/api/initiatives/{}/sections".format(iid)).json()[0]["id"]
    client.patch("/api/sections/{}".format(sid), json={"content": "In scope: Facets on the listing page."})
    client.patch("/api/features/{}".format(fid), json={"criteria": "Given a brand filter..."})
    cov = client.get("/api/initiatives/{}/coverage".format(iid)).json()[0]
    assert cov["has_criteria"] and cov["in_sections"] == [sid]
    assert "Facets" in client.get("/api/initiatives/{}/context".format(iid)).json()["combined"]
    assert client.delete("/api/features/{}".format(fid)).status_code == 204
