from tests.conftest import mk_project, mk_task


def test_task_and_project_activity_timeline(client):
    pid = mk_project(client)
    tid = mk_task(client, pid)

    # Create a subtask, add a subtask note, journal note, and task doc
    st = client.post(f"/api/tasks/{tid}/subtasks", json={"title": "Implement API"}).json()
    client.post(f"/api/subtasks/{st['id']}/notes", json={"content": "Endpoint scaffolded", "author": "agent"})
    client.post(f"/api/tasks/{tid}/journal", json={"kind": "decision", "content": "Use SQLite aggregation", "author": "human"})
    client.put(f"/api/tasks/{tid}/docs/spec", json={"content": "# Spec\nDetails here", "author": "human"})

    r = client.get(f"/api/tasks/{tid}/activity")
    assert r.status_code == 200, r.text
    events = r.json()
    kinds = {e["kind"] for e in events}
    categories = {e["category"] for e in events}
    assert {"task_created", "subtask_note", "decision", "doc"} <= kinds
    assert {"task", "subtask", "note", "doc"} <= categories
    # Sorted newest first
    timestamps = [e["timestamp"] for e in events]
    assert timestamps == sorted(timestamps, reverse=True)

    # Project activity includes events across multiple tasks
    t2 = client.post(f"/api/projects/{pid}/tasks", json={"title": "Second task"}).json()
    pr = client.get(f"/api/projects/{pid}/activity")
    assert pr.status_code == 200
    pevents = pr.json()
    task_ids = {e["task_id"] for e in pevents if e["task_id"]}
    assert {tid, t2["id"]} <= task_ids

    # 404 on unknown task or project
    assert client.get("/api/tasks/9999/activity").status_code == 404
    assert client.get("/api/projects/9999/activity").status_code == 404
