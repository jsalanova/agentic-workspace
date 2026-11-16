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
