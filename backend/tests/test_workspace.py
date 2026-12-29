from tests.conftest import mk_task, mk_project, mk_repo, mk_subtask, write


def test_multi_repo_branch_commit_diff(client):
    extra = mk_repo(client, "extra")
    p = mk_project(client, "P")
    e = mk_task(client, p, title="Add Feature X", repo_ids=[extra])
    t = mk_subtask(client, e)
    prim = client.get("/api/projects/{}".format(p)).json()["repo_id"]

    assert client.post("/api/tasks/{}/repos/{}/commit".format(e, extra), json={"message": "x"}).status_code == 409
    branches = client.post("/api/tasks/{}/branch".format(e)).json()
    assert [b["repo_name"] for b in branches] == ["p-repo", "extra"]
    assert all(b["branch"] == "task-{}-add-feature-x".format(e) and b["base_branch"] == "main" for b in branches)
    assert client.post("/api/tasks/{}/branch".format(e)).status_code == 200  # idempotent

    url = "/api/tasks/{}/repos/{}/commit".format(e, extra)
    assert client.post(url, json={"message": "x"}).status_code == 409  # nothing to commit
    write("extra", "a.txt", "hello\n")
    c = client.post(url, json={"message": "add a", "subtask_id": t})
    assert c.status_code == 201 and c.json()["message"] == "[task #{}][subtask #{}] add a".format(e, t)
    assert client.post(url, json={"message": "x", "subtask_id": 999}).status_code == 409
    assert client.post("/api/tasks/{}/repos/999/commit".format(e), json={"message": "x"}).status_code == 409

    write("extra", "b.txt", "wip\n")
    diffs = client.get("/api/tasks/{}/diff".format(e)).json()
    by = {d["repo_name"]: d for d in diffs}
    assert "+hello" in by["extra"]["diff"] and len(by["extra"]["commits"]) == 1 and by["extra"]["uncommitted_changes"]
    assert by["p-repo"]["commits"] == []

    ws = {w["repo_id"]: w for w in client.get("/api/tasks/{}/workspace".format(e)).json()}
    assert ws[extra]["task_branch"] and ws[extra]["clean"] is False and ws[prim]["clean"] is True
    notes = client.get("/api/subtasks/{}/notes".format(t)).json()
    assert any(n["author"] == "system" and "add a" in n["content"] for n in notes)
    hist = client.get("/api/projects/{}/commands".format(p), params={"task_id": e}).json()
    assert len(hist) >= 3


def test_review_worktree_and_comments(client):
    import os
    from app.core.config import settings
    from app.modules.workspace import git

    p = mk_project(client, "Demo")
    task = mk_task(client, p)
    subtask = mk_subtask(client, task)
    url = f"/api/tasks/{task}"
    repo = client.post(url + "/branch").json()[0]["repo_id"]
    write("demo-repo", "new file.txt", "first\nsecond\n")
    data, = client.get(url + "/review").json()
    file, = data["files"]
    assert data["working"] and file["path"] == "new file.txt"
    assert file["rows"][-1] == {"text": "+second", "old": None, "new": 2}
    assert client.get(url + "/diff").json()[0]["diff"] == ""
    comments = f"/api/subtasks/{subtask}/review-comments"
    anchor = dict(repo_id=repo, path=file["path"], revision=file["revision"], line=2, side="new")
    body = dict(content="Use a clearer name", anchor=anchor)
    assert client.post(comments, json=dict(body, anchor=dict(anchor, side="old"))).status_code == 409
    assert client.post(comments, json=body).status_code == 200
    write("demo-repo", "new file.txt", "changed\nsecond\n")
    assert client.post(comments, json=body).status_code == 409
    notes, = client.get(f"/api/subtasks/{subtask}/notes").json()
    assert notes["review_anchor"] == anchor and "new file.txt:2" in notes["content"]
    assert client.post(url + f"/repos/{repo}/commit", json={"message": "add file"}).status_code == 201
    git.checkout(os.path.join(settings.repos_root, "demo-repo"), "main")
    write("demo-repo", "unrelated.txt", "other task")
    data, = client.get(url + "/review").json()
    assert not data["working"] and [f["path"] for f in data["files"]] == ["new file.txt"]


def test_ai_review_manual_decisions(client):
    task = mk_task(client, mk_project(client, "Demo"))
    url = f"/api/tasks/{task}/ai-review"
    assert client.get(url).json() is None
    assert client.get(url + "/input").status_code == 409
    client.post(f"/api/tasks/{task}/branch")
    write("demo-repo", "feature.txt", "first\nsecond\n")
    source = client.get(url + "/input").json()
    low = dict(file=1, line=1, severity="LOW", title="First", detail="One", criterion="Check one")
    high = dict(low, line=2, severity="HIGH", title="Second", detail="Two", criterion="Check two")
    body = dict(snapshot=source["snapshot"], findings=[low, high])
    assert client.post(url, json=dict(body, findings=[dict(low, line=-1)])).status_code == 409
    assert client.post(url, json=dict(body, findings=[dict(low, file=2)])).status_code == 409
    assert client.post(url, json=dict(body, findings=[dict(low, severity="INVALID")])).status_code == 422
    report = client.post(url, json=body).json()
    assert [f["severity"] for f in report["findings"]] == ["HIGH", "LOW"]
    assert report["findings"][0]["anchor"]["path"] == "feature.txt"
    assert client.get(f"/api/tasks/{task}/subtasks").json() == []
    decision = dict(report_id=report["report_id"], action="create")
    assert client.post(url + "/findings/0", json=decision).status_code == 200
    assert client.post(url + "/findings/0", json=decision).status_code == 409
    assert client.post(url + "/findings/1", json=dict(decision, action="dismiss")).status_code == 200
    assert [f["state"] for f in client.get(url).json()["findings"]] == ["created", "dismissed"]
    subtask, = client.get(f"/api/tasks/{task}/subtasks").json()
    assert subtask["priority"] == "HIGH" and subtask["acceptance_criteria"] == ["Check two"]
    assert "feature.txt:2" in subtask["description"] and subtask["status"] == "TODO"
    assert client.post(url, json=body).status_code == 409
    snapshot = client.get(url + "/input").json()["snapshot"]
    assert client.post(url, json=dict(snapshot=snapshot, findings=[])).json()["findings"] == []
    assert client.post(url + "/findings/0", json=decision).status_code == 409


def test_ai_review_rejects_changed_diff(client):
    task = mk_task(client, mk_project(client, "Demo"))
    client.post(f"/api/tasks/{task}/branch")
    write("demo-repo", "file", "first")
    url = f"/api/tasks/{task}/ai-review"
    source = client.get(url + "/input").json()
    write("demo-repo", "file", "second")
    assert client.post(url, json=dict(snapshot=source["snapshot"], findings=[])).status_code == 409
    assert client.get(url).json() is None


def test_quality_warns_by_default_and_blocks_only_required_checks(client):
    project = mk_project(client, "Demo")
    task = mk_task(client, project)
    subtask = mk_subtask(client, task)
    url = f"/api/subtasks/{subtask}"
    project_url = f"/api/projects/{project}"
    assert client.patch(url + "/status", json={"status": "IN_REVIEW"}).status_code == 200
    quality = client.get(f"/api/tasks/{task}/quality").json()
    assert not quality["blockers"] and all(g["mode"] == "warning" for g in quality["gates"])
    assert client.patch(project_url, json={"quality_rules": {"verification": "unknown"}}).status_code == 422
    client.patch(project_url, json={"quality_rules": {"verification": "required"}})
    client.patch(project_url, json={"quality_rules": {"ai_review": "disabled"}})
    assert client.get(project_url).json()["quality_rules"]["verification"] == "required"
    response = client.post(url + "/approve")
    assert response.status_code == 409 and "no verification command" in response.json()["detail"]
    assert client.get(url).json()["status"] == "IN_REVIEW"
    client.patch(project_url, json={"quality_rules": {"verification": "warning"}})
    assert client.post(url + "/approve").json()["status"] == "DONE"


def test_quality_rechecks_worktree_and_verify_command_on_approval(client):
    project = mk_project(client, "Demo", verify="true")
    task = mk_task(client, project)
    subtask = mk_subtask(client, task)
    url = f"/api/tasks/{task}"
    repo = client.post(url + "/branch").json()[0]["repo_id"]
    write("demo-repo", "feature", "initial\n")
    client.post(url + f"/repos/{repo}/commit", json={"message": "initial"})
    client.patch(f"/api/projects/{project}", json={"quality_rules": {"verification": "required"}})
    assert client.patch(f"/api/subtasks/{subtask}/status", json={"status": "IN_REVIEW"}).status_code == 200
    assert not client.get(url + "/quality").json()["blockers"]
    approve = f"/api/subtasks/{subtask}/approve"
    for name, content in [("feature", "modified"), ("extra", "new"), ("extra", "edited")]:
        write("demo-repo", name, content)
        assert client.post(approve).status_code == 409
        assert client.post(url + "/verify").status_code == 200
        assert not client.get(url + "/quality").json()["blockers"]
    client.patch(f"/api/repos/{repo}", json={"verify_command": "exit 0"})
    assert client.post(approve).status_code == 409
    client.post(url + "/verify")
    assert client.post(approve).status_code == 200


def test_quality_checks_each_repo_and_rejects_unstable_runs(client):
    extra = mk_repo(client, "extra", verify="true")
    project = mk_project(client, "Demo", verify="true")
    task = mk_task(client, project, repo_ids=[extra])
    url = f"/api/tasks/{task}"
    client.post(url + "/branch")
    client.patch(f"/api/projects/{project}", json={"quality_rules": {"verification": "required"}})
    client.post(url + "/verify")
    assert not client.get(url + "/quality").json()["blockers"]
    write("extra", "new.txt", "changes")
    issue, = client.get(url + "/quality").json()["blockers"]
    assert issue.startswith("extra:")
    for command, expected in [("exit 1", "failed"), ("echo changed >> new.txt", "no stable snapshot")]:
        client.patch(f"/api/repos/{extra}", json={"verify_command": command})
        client.post(url + "/verify")
        issue, = client.get(url + "/quality").json()["blockers"]
        assert expected in issue


def test_quality_requires_current_complete_review_and_triage(client, monkeypatch):
    from app.modules.workspace import git

    project = mk_project(client, "Demo")
    task = mk_task(client, project)
    subtask = mk_subtask(client, task)
    url = f"/api/tasks/{task}"
    client.post(url + "/branch")
    write("demo-repo", "feature", "first\n")
    client.patch(f"/api/projects/{project}", json={"quality_rules": {"ai_review": "required", "findings": "required"}})
    client.patch(f"/api/subtasks/{subtask}/status", json={"status": "IN_REVIEW"})
    approve = f"/api/subtasks/{subtask}/approve"
    assert client.post(approve).status_code == 409

    def publish(items):
        snapshot = client.get(url + "/ai-review/input").json()["snapshot"]
        return client.post(url + "/ai-review", json={"snapshot": snapshot, "findings": items}).json()

    with monkeypatch.context() as m:
        write("demo-repo", "feature", "first\n" * 100)
        m.setattr(git, "MAX_DIFF", 200)
        assert publish([])["partial"]
    assert client.post(approve).status_code == 409
    finding = dict(file=1, line=1, title="Problem", detail="Details", criterion="Fixed")
    report = publish([dict(finding, severity=level) for level in ("HIGH", "CRITICAL", "LOW")])
    assert client.post(approve).status_code == 409
    for i, action in enumerate(("create", "dismiss")):
        assert client.post(url + f"/ai-review/findings/{i}", json={"report_id": report["report_id"], "action": action}).status_code == 200
    assert not client.get(url + "/quality").json()["blockers"]
    write("demo-repo", "feature", "second\n")
    assert client.post(approve).status_code == 409
    publish([])
    assert client.post(approve).status_code == 200


def test_review_line_numbers():
    from app.modules.workspace.git import review_files

    patch = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -3,2 +3 @@\n-old\n same\n@@ -21 +20,2 @@\n tail\n+end\n"
    file, = review_files(patch)
    assert [(r["old"], r["new"]) for r in file["rows"] if r["old"] or r["new"]] == [
        (3, None), (4, 3), (21, 20), (None, 21)]


def test_request_changes_returns_feedback_to_executor(client):
    task = mk_task(client, mk_project(client, verify="true"))
    subtask = mk_subtask(client, task)
    url = f"/api/subtasks/{subtask}"
    body = {"content": "Handle the empty case"}
    assert client.post(url + "/request-changes", json=body).status_code == 409
    assert client.patch(url + "/status", json={"status": "IN_REVIEW"}).status_code == 200
    assert client.get(f"/api/tasks/{task}/review").json()[0]["check"]["exit_code"] == 0
    assert client.post(url + "/request-changes", json={"content": " "}).status_code == 422
    assert client.post(url + "/request-changes", json=body).json()["status"] == "TODO"
    assert client.post(url + "/request-changes", json=body).status_code == 409
    assert client.get(f"/api/tasks/{task}/board").json()["ready_subtask_ids"] == [subtask]
    notes = client.get(url).json()["notes"]
    assert [n["content"] for n in notes if n["author"] == "human"] == ["Changes requested: Handle the empty case"]


def test_review_gate_runs_per_repo_verification(client):
    r1 = mk_repo(client, "one", verify="test -f ok.txt")
    r2 = mk_repo(client, "two", verify="true")
    p = mk_project(client, repo=r1)
    e = mk_task(client, p, repo_ids=[r2])
    t = mk_subtask(client, e)
    st = lambda s: client.patch("/api/subtasks/{}/status".format(t), json={"status": s})
    assert st("IN_PROGRESS").status_code == 200
    r = st("IN_REVIEW")
    assert r.status_code == 409 and "Verification failed" in r.json()["detail"] and "[one]" in r.json()["detail"]
    assert client.get("/api/subtasks/{}".format(t)).json()["status"] == "IN_PROGRESS"
    pending = client.get("/api/overview").json()["inbox"]
    assert [(i["kind"], i["repo_name"]) for i in pending] == [("VERIFY", "one")]

    write("one", "ok.txt", "1")
    assert st("IN_REVIEW").status_code == 200
    pending = client.get("/api/overview").json()["inbox"]
    assert [(i["kind"], i["id"]) for i in pending] == [("IN_REVIEW", t)]
    assert client.post("/api/subtasks/{}/approve".format(t)).status_code == 200
    assert client.get("/api/overview").json()["inbox"] == []
    runs = client.get("/api/projects/{}/commands".format(p), params={"subtask_id": t}).json()
    assert sorted(r["exit_code"] for r in runs if r["kind"] == "verify") == [0, 0, 0, 1]
    assert len(client.post("/api/tasks/{}/verify".format(e)).json()) == 2


def test_verify_timeout_and_no_gate(client):
    r = mk_repo(client, "slow", verify="sleep 30")
    p = mk_project(client, repo=r)
    e = mk_task(client, p)
    t = mk_subtask(client, e)
    out = client.post("/api/tasks/{}/verify".format(e)).json()[0]
    assert out["exit_code"] == -1 and "timed out" in out["output"]
    client.patch("/api/repos/{}".format(r), json={"verify_command": ""})
    assert client.post("/api/tasks/{}/verify".format(e)).status_code == 409
    assert client.patch("/api/subtasks/{}/status".format(t), json={"status": "IN_REVIEW"}).status_code == 200


def test_monorepo_folders_are_scoped(client):
    import os
    from app.core.config import settings
    from app.modules.workspace import git
    mono = os.path.join(settings.repos_root, "mono")
    git.ensure_repo(mono)
    for d in ("svc-a", "svc-b"):
        os.makedirs(os.path.join(mono, d))
    a = mk_repo(client, "svc-a", None) if False else client.post(
        "/api/repos", json={"name": "svc-a", "path": "mono/svc-a"}).json()["id"]
    b = client.post("/api/repos", json={"name": "svc-b", "path": "mono/svc-b"}).json()["id"]
    assert client.post("/api/repos", json={"name": "bad", "path": "mono/nope"}).status_code == 409
    p = mk_project(client, repo=a)
    e = mk_task(client, p, repo_ids=[b])
    assert client.post("/api/tasks/{}/branch".format(e)).status_code == 200
    write("mono/svc-a", "a.txt", "A\n")
    write("mono/svc-b", "b.txt", "B\n")
    assert client.post("/api/tasks/{}/repos/{}/commit".format(e, a), json={"message": "a"}).status_code == 201
    by = {d["repo_name"]: d for d in client.get("/api/tasks/{}/diff".format(e)).json()}
    assert "a.txt" in by["svc-a"]["diff"] and "b.txt" not in by["svc-a"]["diff"]
    assert by["svc-b"]["commits"] == [] and by["svc-b"]["uncommitted_changes"]
    review = client.get(f"/api/tasks/{e}/review").json()
    assert [[f["path"] for f in r["files"]] for r in review] == [["a.txt"], ["b.txt"]]


def test_custom_task_branch(client):
    p = mk_project(client, "P")
    assert client.post("/api/projects/{}/tasks".format(p), json={"title": "x", "branch_name": "bad name"}).status_code == 409
    e = mk_task(client, p, title="Anything")
    assert client.patch("/api/tasks/{}".format(e), json={"branch_name": "feature/my-branch"}).json()["branch_name"] == "feature/my-branch"
    branches = client.post("/api/tasks/{}/branch".format(e)).json()
    assert branches[0]["branch"] == "feature/my-branch" and branches[0]["base_branch"] == "main"
    assert client.patch("/api/tasks/{}".format(e), json={"branch_name": "other"}).status_code == 409
    assert client.patch("/api/tasks/{}".format(e), json={"branch_name": "feature/my-branch"}).status_code == 200


def test_terminal_sessions_registry(client):
    p = mk_project(client, "P")
    e = mk_task(client, p)
    url = "/api/tasks/{}/terminal-sessions".format(e)
    body = {"key": "abc123", "cli_session": "0cb916db-26aa-40f2-86b5-1ba81b225fd2", "cli": "copilot",
            "mode": "planner", "title": "Task - planner"}
    assert client.post(url, json=body).status_code == 200
    assert client.post(url, json=body).status_code == 200  # reopening touches, never duplicates
    assert client.post(url, json={**body, "cli_session": "11111111-2222-3333-4444-555555555555"}).status_code == 200
    rows = client.get(url).json()
    assert len(rows) == 2 and rows[0]["key"] == "abc123"
    latest = client.get("/api/terminal-sessions/by-key/abc123").json()
    assert latest["cli_session"] == "11111111-2222-3333-4444-555555555555"
    assert client.post(url, json={**body, "key": "bad key"}).status_code == 422
    assert client.delete("/api/terminal-sessions/{}".format(rows[0]["id"])).status_code == 204
    assert len(client.get(url).json()) == 1
    assert client.get("/api/terminal-sessions/by-key/nope").status_code == 404


def test_terminal_session_model_options(client):
    p = mk_project(client, "P")
    e = mk_task(client, p)
    url = "/api/tasks/{}/terminal-sessions".format(e)
    body = {"key": "k1", "cli_session": "0cb916db-26aa-40f2-86b5-1ba81b225fd2", "cli": "copilot", "mode": "researcher",
            "model": "claude-haiku-4.5", "effort": "low", "max_credits": "20"}
    assert client.post(url, json=body).json()["model"] == "claude-haiku-4.5"
    assert client.get(url).json()[0]["max_credits"] == "20"
    assert client.post(url, json={**body, "model": "bad model;rm"}).status_code == 422
    assert client.post(url, json={**body, "max_credits": "-1"}).status_code == 422


def test_terminal_usage_per_account(client):
    p = mk_project(client, "P")
    e = mk_task(client, p)
    url = "/api/tasks/{}/terminal-sessions".format(e)
    a, b = "0cb916db-26aa-40f2-86b5-1ba81b225fd2", "11111111-2222-3333-4444-555555555555"
    base = {"key": "k1", "cli": "copilot", "mode": "planner"}
    assert client.post(url, json={**base, "cli_session": a, "account": "alice"}).json()["account"] == "alice"
    client.post(url, json={**base, "key": "k2", "mode": "executor", "cli_session": b, "account": "bob"})
    client.post(url, json={**base, "cli_session": a})  # a reopen without account keeps the known one
    usage = [{"cli_session": a, "aic": 4.5, "requests": 3, "tokens": 1000, "models": {"claude-sonnet-5.5": {"requests": 3, "tokens": 1000}}},
             {"cli_session": b, "aic": 1.25, "requests": 1, "tokens": 200}, {"cli_session": "ffffffff-ffff", "aic": 9}]
    assert client.put("/api/terminal-usage", json={"sessions": usage}).json() == {"updated": 2}
    accounts = {x["account"]: x for x in client.get("/api/usage").json()["accounts"]}
    assert accounts["alice"]["aic"] == 4.5 and accounts["alice"]["by_mode"] == {"planner": 4.5}
    assert accounts["alice"]["by_model"]["claude-sonnet-5.5"]["requests"] == 3
    assert accounts["bob"]["by_task"][0]["aic"] == 1.25
    assert accounts["bob"]["by_project"] == [{"project": "P", "aic": 1.25}]
    assert client.put("/api/terminal-usage", json={"sessions": [{"cli_session": a, "aic": -1}]}).status_code == 422
    assert client.put("/api/account-quota/alice", json={"used": 5700, "limit": 20000}).status_code == 204
    assert client.put("/api/account-quota/carol", json={"used": 1, "limit": 300}).status_code == 204  # no sessions yet
    accounts = {x["account"]: x for x in client.get("/api/usage").json()["accounts"]}
    assert accounts["alice"]["quota"]["limit"] == 20000 and accounts["bob"]["quota"] is None and "carol" in accounts
    assert client.put("/api/account-quota/alice", json={"used": 1, "limit": 0}).status_code == 422


def test_overview(client):
    p = mk_project(client, "P")
    e = mk_task(client, p)
    t1, t2 = mk_subtask(client, e), mk_subtask(client, e)
    assert client.patch("/api/subtasks/{}/status".format(t1), json={"status": "IN_PROGRESS"}).status_code == 200
    body = {"key": "k1", "cli_session": "0cb916db-26aa-40f2-86b5-1ba81b225fd2", "cli": "copilot", "mode": "planner"}
    client.post("/api/tasks/{}/terminal-sessions".format(e), json=body)
    client.post("/api/tasks/{}/terminal-sessions".format(e), json={**body, "cli_session": "11111111-2222-3333-4444-555555555555"})  # same key
    o = client.get("/api/overview").json()
    proj = {x["project_id"]: x for x in o["projects"]}[p]
    assert proj["subtasks"] == {"TODO": 1, "IN_PROGRESS": 1} and sum(proj["tasks"].values()) == 1
    assert len(o["sessions"]) == 1 and o["sessions"][0]["project_id"] == p and o["sessions"][0]["task_id"] == e
    for i in range(8):
        rec = dict(body, key=f"new{i}", cli_session=f"11111111-2222-3333-4444-{i:012d}")
        assert client.post(f"/api/tasks/{e}/terminal-sessions", json=rec).status_code == 200
    assert len(client.get("/api/overview").json()["sessions"]) == 8
    sessions = client.get("/api/overview?live=k1").json()["sessions"]
    assert len(sessions) == 9 and sessions[-1]["id"] == o["sessions"][0]["id"]


def test_inbox_blocked_subtask_hidden_when_archived(client):
    task = mk_task(client, mk_project(client))
    subtask = mk_subtask(client, task)
    client.patch(f"/api/subtasks/{subtask}/status", json={"status": "BLOCKED", "reason": "Waiting for feedback"})
    item, = client.get("/api/overview").json()["inbox"]
    assert item["kind"] == "BLOCKED" and item["blocked_reason"] == "Waiting for feedback"
    client.patch(f"/api/tasks/{task}/archive", json={"archived": True})
    assert client.get("/api/overview").json()["inbox"] == []


def test_workspace_search(client):
    p = mk_project(client, "Demo")
    t = mk_task(client, p, "Demo task")
    s = mk_subtask(client, t)
    client.patch(f"/api/subtasks/{s}", json={"title": "Demo subtask"})
    client.put(f"/api/tasks/{t}/docs/design", json={"content": "Demo 100%_private"})
    client.post("/api/initiatives", json={"name": "Delivery", "ticket": "DEMO-42"})
    client.post("/api/skills", json={"name": "demo-skill", "body": "# Skill"})
    client.post("/api/knowledge/guides", json={"title": "Demo guide", "content": "# Guide"})
    hits = {h["kind"]: h for h in client.get("/api/search", params={"q": " dEmO "}).json()}
    assert set(hits) == {"Project", "Task", "Subtask", "Document", "Initiative", "Skill", "Guide"}
    assert hits["Subtask"]["task_id"] == t and hits["Subtask"]["project_id"] == p
    assert hits["Document"]["title"] == "design" and "content" not in hits["Document"]
    assert client.get("/api/search", params={"q": "%_"}).json() == [hits["Document"]]
    assert client.get("/api/search", params={"q": " "}).status_code == 422


def test_mode_settings(client):
    rows = {r["mode"]: r for r in client.get("/api/mode-settings").json()}
    assert set(rows) == {"executor", "planner", "reviewer", "researcher", "initiative"} and rows["planner"]["model"] is None
    r = client.put("/api/mode-settings/planner", json={"model": "claude-haiku-4.5", "effort": "low"})
    assert r.status_code == 200 and r.json()["model"] == "claude-haiku-4.5" and r.json()["cli"] == "copilot"
    assert {x["mode"]: x for x in client.get("/api/mode-settings").json()}["planner"]["effort"] == "low"
    # Per-CLI isolation: agy settings do not collide with copilot settings
    agy_put = client.put("/api/mode-settings/planner?cli=agy", json={"model": "gemini-helium-high", "effort": "medium"})
    assert agy_put.status_code == 200 and agy_put.json()["cli"] == "agy" and agy_put.json()["model"] == "gemini-helium-high"
    assert {x["mode"]: x for x in client.get("/api/mode-settings?cli=agy").json()}["planner"]["model"] == "gemini-helium-high"
    assert {x["mode"]: x for x in client.get("/api/mode-settings?cli=copilot").json()}["planner"]["model"] == "claude-haiku-4.5"
    assert client.put("/api/mode-settings/planner", json={}).json()["model"] is None
    assert client.put("/api/mode-settings/nope", json={}).status_code == 404
    assert client.put("/api/mode-settings/planner?cli=nope", json={}).status_code == 404
    assert client.get("/api/mode-settings?cli=nope").status_code == 404
    assert client.put("/api/mode-settings/planner", json={"effort": "ultra"}).status_code == 422


def test_model_catalog(client):
    cat = client.get("/api/model-catalog").json()
    assert cat["copilot"][0]["model_id"] == "auto" and cat["claude"][0]["synced_at"] is None
    assert cat["agy"][0]["model_id"] == "gemini-4-neon-high" and cat["agy"][0]["synced_at"] is None
    models = [{"model_id": "gpt-6.1-sol", "label": "GPT-6.1 Sol", "category": "Powerful"},
              {"model_id": "claude-haiku-4.5", "label": "Claude Haiku 4.5"},
              {"model_id": "gpt-6.1-sol", "label": "dup"}]
    assert len(client.put("/api/model-catalog/copilot", json={"models": models}).json()) == 2
    got = client.get("/api/model-catalog").json()["copilot"]
    assert [m["model_id"] for m in got] == ["gpt-6.1-sol", "claude-haiku-4.5"] and got[0]["synced_at"]
    agy_models = [{"model_id": "gemini-4-neon-high", "label": "Gemini Neon (High)", "category": "Gemini"}]
    assert len(client.put("/api/model-catalog/agy", json={"models": agy_models}).json()) == 1
    assert client.put("/api/model-catalog/nope", json={"models": models}).status_code == 404
    assert client.put("/api/model-catalog/copilot", json={"models": [{"model_id": "bad id"}]}).status_code == 422


def test_cli_quota_in_usage(client):
    payload = {
        "description": "Shared limits",
        "groups": [{
            "name": "Gemini Models",
            "buckets": [{"id": "gemini-weekly", "window": "weekly", "remaining_fraction": 0.7}],
        }],
    }
    assert client.put("/api/cli-quota/agy", json={"payload": payload}).status_code == 204
    assert client.put("/api/cli-quota/unknown", json={"payload": payload}).status_code == 404
    usage = client.get("/api/usage").json()
    assert usage["cli_quotas"]["agy"]["payload"]["groups"][0]["name"] == "Gemini Models"
    assert usage["cli_quotas"]["agy"]["synced_at"]


def test_role_routing_and_budget_threshold(client):
    r = client.get("/api/routing")
    assert r.status_code == 200
    d = r.json()
    assert d["budget_warn_pct"] == 80
    assert d["modes"]["executor"] is None and d["modes"]["reviewer"] is None

    up = client.put("/api/routing", json={
        "modes": {"planner": "agy", "executor": "copilot", "reviewer": "claude"},
        "budget_warn_pct": 85,
    })
    assert up.status_code == 200, up.text
    assert up.json()["modes"]["planner"] == "agy"
    assert up.json()["modes"]["reviewer"] == "claude"
    assert up.json()["modes"]["researcher"] is None
    assert up.json()["budget_warn_pct"] == 85

    # Reject unknown CLI or mode or out-of-range threshold
    assert client.put("/api/routing", json={"modes": {"planner": "bogus"}, "budget_warn_pct": 80}).status_code == 409
    assert client.put("/api/routing", json={"modes": {"bogus": "agy"}, "budget_warn_pct": 80}).status_code == 409
    assert client.put("/api/routing", json={"modes": {}, "budget_warn_pct": 10}).status_code == 422
