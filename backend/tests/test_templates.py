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
