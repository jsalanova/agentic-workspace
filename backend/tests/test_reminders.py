from datetime import datetime, timedelta, timezone


def _iso(delta):
    return (datetime.now(timezone.utc) + delta).isoformat()


def test_claim_due_notifies_once_and_snooze_rearms(client):
    due = client.post("/api/reminders", json={"title": "call", "due_at": _iso(timedelta(minutes=-1))}).json()
    client.post("/api/reminders", json={"title": "later", "due_at": _iso(timedelta(hours=2))})
    client.post("/api/reminders", json={"title": "no date"})

    assert [r["id"] for r in client.post("/api/reminders/claim-due").json()] == [due["id"]]
    assert client.post("/api/reminders/claim-due").json() == []

    client.post(f"/api/reminders/{due['id']}/snooze?minutes=10")
    assert client.post("/api/reminders/claim-due").json() == []  # not due for 10 minutes
    got = client.get("/api/reminders").json()
    assert got[0]["title"] == "call" and got[0]["due_at"].endswith("Z")  # open ones by due date, undated last
    assert got[-1]["title"] == "no date"


def test_done_and_recurring(client):
    one = client.post("/api/reminders", json={"title": "once"}).json()
    assert client.post(f"/api/reminders/{one['id']}/done").json()["done"] is True
    assert client.get("/api/reminders").json()[-1]["id"] == one["id"]  # done go last

    rec = client.post("/api/reminders", json={"title": "daily", "repeat": "daily", "due_at": _iso(timedelta(days=-3))}).json()
    out = client.post(f"/api/reminders/{rec['id']}/done").json()
    assert out["done"] is False and out["notified_at"] is None and out["last_done_at"]
    assert one["last_done_at"] is None
    assert datetime.fromisoformat(out["due_at"].replace("Z", "+00:00")) > datetime.now(timezone.utc)


def test_project_link_validated(client):
    assert client.post("/api/reminders", json={"title": "x", "project_id": 999}).status_code == 404
