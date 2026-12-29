from app.core.database import SessionLocal
from app.modules.templates import service


def test_crud_and_unique_name(client):
    t = client.post("/api/templates", json={"name": "Bug", "body": "## Steps"}).json()
    assert client.post("/api/templates", json={"name": "Bug", "body": "x"}).status_code == 409
    up = client.put(f"/api/templates/{t['id']}", json={"name": "Bug report", "description": "d", "body": "## Repro"})
    assert up.status_code == 200 and up.json()["body"] == "## Repro"
    assert [x["name"] for x in client.get("/api/templates").json()] == ["Bug report"]
    assert client.delete(f"/api/templates/{t['id']}").status_code == 204
    assert client.put(f"/api/templates/{t['id']}", json={"name": "x", "body": "x"}).status_code == 404


def test_seed_only_on_empty_library(client):
    with SessionLocal() as db:
        service.seed_defaults(db)
        service.seed_defaults(db)
    names = [x["name"] for x in client.get("/api/templates").json()]
    assert names == ["Initiative overview", "Jira ticket"]


def test_seed_upgrades_only_an_untouched_legacy_initiative_template(client):
    import hashlib
    from app.modules.templates import defaults
    from app.modules.templates.models import TaskTemplate
    with SessionLocal() as db:
        service.seed_defaults(db)
        t = db.query(TaskTemplate).filter_by(name="Initiative overview").one()
        assert "## Ship" in t.body and "## Tune" in t.body
        t.body = "# Old\n\n## Rollout & Tuning\nx"
        defaults.LEGACY_INITIATIVE_HASHES.append(hashlib.sha256(t.body.encode()).hexdigest())
        db.commit()
        service.seed_defaults(db)
        assert "## Ship" in db.query(TaskTemplate).filter_by(name="Initiative overview").one().body
        t.body = "# My own version"
        db.commit()
        service.seed_defaults(db)
        assert db.query(TaskTemplate).filter_by(name="Initiative overview").one().body == "# My own version"


def test_rich_task_template_wires_skills_subtasks_and_project_default(client):
    from tests.conftest import mk_project

    # Create two skills
    s1 = client.post("/api/skills", json={"name": "tdd", "description": "TDD", "body": "# TDD", "files": {}}).json()
    s2 = client.post("/api/skills", json={"name": "security", "description": "Sec", "body": "# Sec", "files": {}}).json()

    # Create a rich task template
    tpl = client.post("/api/templates", json={
        "name": "Feature flow",
        "description": "Standard feature",
        "kind": "task",
        "body": "## Goal (Mandatory)\n## Scope (Mandatory)\n",
        "default_skills": ["tdd", "nonexistent-skill"],
        "default_subtasks": [
            {"title": "Write design doc", "priority": "HIGH"},
            {"title": "Implement & test", "priority": "MEDIUM"},
        ],
    })
    assert tpl.status_code == 201, tpl.text
    t = tpl.json()
    assert t["default_skills"] == ["tdd", "nonexistent-skill"]
    assert [st["title"] for st in t["default_subtasks"]] == ["Write design doc", "Implement & test"]

    # Set as project's default template
    pid = mk_project(client)
    up = client.patch(f"/api/projects/{pid}", json={"default_template_id": t["id"]})
    assert up.status_code == 200 and up.json()["default_template_id"] == t["id"]

    # Initiative templates cannot be used as project default_template_id
    init_tpl = client.post("/api/templates", json={"name": "Init", "kind": "initiative", "body": "## Summary"}).json()
    assert client.patch(f"/api/projects/{pid}", json={"default_template_id": init_tpl["id"]}).status_code == 409

    # Create task with template_id: applies default skills (only tdd, not security) and starter subtasks
    task = client.post(f"/api/projects/{pid}/tasks", json={
        "title": "Build search",
        "template_id": t["id"],
    })
    assert task.status_code == 201, task.text
    tid = task.json()["id"]
    assert task.json()["subtask_counts"]["TODO"] == 2
    subtasks = client.get(f"/api/tasks/{tid}/subtasks").json()
    assert [(s["title"], s["priority"]) for s in subtasks] == [
        ("Write design doc", "HIGH"),
        ("Implement & test", "MEDIUM"),
    ]
    assigned = [s["name"] for s in client.get(f"/api/tasks/{tid}/skills").json()["assigned"]]
    assert assigned == ["tdd"]

    # Create task opting out of template skills/subtasks falls back to project defaults (both s1 & s2)
    task2 = client.post(f"/api/projects/{pid}/tasks", json={
        "title": "Blank task",
        "template_id": t["id"],
        "apply_template_skills": False,
        "apply_template_subtasks": False,
    }).json()
    assert task2["subtask_counts"]["TODO"] == 0
    assigned2 = sorted(s["name"] for s in client.get(f"/api/tasks/{task2['id']}/skills").json()["assigned"])
    assert assigned2 == ["security", "tdd"]

    # Deleting the template clears project's default_template_id cleanly
    assert client.delete(f"/api/templates/{t['id']}").status_code == 204
    assert client.get(f"/api/projects/{pid}").json()["default_template_id"] is None
