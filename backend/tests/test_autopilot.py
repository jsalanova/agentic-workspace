"""Tests for per-role/per-task agent profiles (CLI + account + model) and the opt-in Autopilot loop."""
from tests.conftest import mk_project, mk_subtask, mk_task


def test_role_routing_accounts_and_task_agent_overrides(client):
    # Global routing supports per-role CLI + Copilot account
    r = client.put("/api/routing", json={
        "modes": {"executor": "agy", "reviewer": "copilot"},
        "accounts": {"reviewer": "work-gh-account"},
        "budget_warn_pct": 85,
    })
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["modes"]["executor"] == "agy"
    assert data["modes"]["reviewer"] == "copilot"
    assert data["accounts"]["reviewer"] == "work-gh-account"

    # Global mode defaults for agy executor and copilot reviewer
    assert client.put("/api/mode-settings/executor?cli=agy", json={"model": "gemini-neon", "effort": "high"}).status_code == 200
    assert client.put("/api/mode-settings/reviewer?cli=copilot", json={"model": "claude-sonnet-4.5", "effort": "medium"}).status_code == 200

    p = mk_project(client, "Alpha")
    t = mk_task(client, p, "Auth flow")

    # Task inherits global profiles by default
    cfg = client.get(f"/api/tasks/{t}/agent-config").json()
    assert cfg["overrides"] == {}
    assert cfg["effective"]["executor"]["cli"] == "agy"
    assert cfg["effective"]["executor"]["model"] == "gemini-neon"
    assert cfg["effective"]["executor"]["source"] == "global"
    assert cfg["effective"]["reviewer"]["cli"] == "copilot"
    assert cfg["effective"]["reviewer"]["account"] == "work-gh-account"
    assert cfg["effective"]["reviewer"]["model"] == "claude-sonnet-4.5"

    # Override Reviewer on this specific task to a second Copilot account + different model
    upd = client.put(f"/api/tasks/{t}/agent-config", json={
        "overrides": {
            "reviewer": {"cli": "copilot", "account": "personal-gh", "model": "claude-opus-4.6", "effort": "high"},
        },
    })
    assert upd.status_code == 200, upd.text
    eff = upd.json()["effective"]
    assert eff["reviewer"]["source"] == "task"
    assert eff["reviewer"]["account"] == "personal-gh"
    assert eff["reviewer"]["model"] == "claude-opus-4.6"
    assert eff["executor"]["source"] == "global"
    assert eff["executor"]["cli"] == "agy"

    # Global listing endpoint for Tools -> Agent modes -> Task agent profiles
    listed = client.get("/api/task-agent-configs?cli=copilot")
    assert listed.status_code == 200, listed.text
    items = listed.json()["tasks"]
    assert len(items) == 1
    assert items[0]["task_id"] == t
    assert items[0]["has_overrides"] is True
    assert items[0]["overrides"]["reviewer"]["account"] == "personal-gh"


def test_autopilot_auto_approve_loop_and_handoff_activity(client):
    p = mk_project(client, "LoopProj")
    t = mk_task(client, p, "Implement feature")
    s1 = mk_subtask(client, t, title="Slice 1")
    s2 = mk_subtask(client, t, title="Slice 2", depends_on=[s1])

    # Start Autopilot with auto_approve_slices=True, max_rounds=2
    st = client.post(f"/api/tasks/{t}/autopilot/start", json={"auto_approve_slices": True, "max_rounds": 2})
    assert st.status_code == 200, st.text
    run = st.json()["run"]
    assert run["status"] == "running"
    assert run["current_subtask_id"] == s1
    assert run["current_phase"] == "executor"
    assert run["round"] == 1
    assert run["done_slices"] == 0 and run["total_slices"] == 2

    # Active runs endpoint exposes it
    active = client.get("/api/autopilot/active").json()["runs"]
    assert any(r["task_id"] == t and r["status"] == "running" for r in active)

    # Executor finishes slice 1 -> bridge updates step to reviewer
    step = client.post(f"/api/tasks/{t}/autopilot/step", json={
        "phase": "reviewer",
        "handoff_from": "executor",
        "handoff_to": "reviewer",
        "handoff_verdict": "ready_for_review",
        "handoff_summary": "Implemented slice 1 and passed tests.",
        "cli": "agy",
        "model": "gemini-neon",
    })
    assert step.status_code == 200
    assert step.json()["run"]["current_phase"] == "reviewer"

    # Round 1: Reviewer requests changes -> reopens s1 for Executor (round 2)
    v1 = client.post(f"/api/tasks/{t}/autopilot/verdict", json={
        "decision": "request_changes",
        "summary": "Missing edge case test for empty input.",
        "cli": "copilot",
        "account": "work-gh",
        "model": "claude-sonnet-4.5",
    })
    assert v1.status_code == 200, v1.text
    r1 = v1.json()["run"]
    assert r1["status"] == "running"
    assert r1["current_phase"] == "executor"
    assert r1["round"] == 2
    assert client.get(f"/api/subtasks/{s1}").json()["status"] == "IN_PROGRESS"

    # Round 2: Reviewer approves s1 -> s1 becomes DONE (approved by agent) & advances to s2!
    v2 = client.post(f"/api/tasks/{t}/autopilot/verdict", json={
        "decision": "approve",
        "summary": "All acceptance criteria satisfied.",
        "cli": "copilot",
        "model": "claude-sonnet-4.5",
    })
    assert v2.status_code == 200, v2.text
    r2 = v2.json()["run"]
    assert r2["status"] == "running"
    assert r2["current_subtask_id"] == s2
    assert r2["round"] == 1
    assert r2["done_slices"] == 1
    sub1 = client.get(f"/api/subtasks/{s1}").json()
    assert sub1["status"] == "DONE"
    assert sub1["approved_by"] == "agent:copilot/claude-sonnet-4.5"

    # Reviewer approves s2 -> all slices DONE -> Autopilot completes cleanly for final human review
    v3 = client.post(f"/api/tasks/{t}/autopilot/verdict", json={
        "decision": "approve",
        "summary": "Slice 2 clean and tested.",
        "cli": "copilot",
        "model": "claude-sonnet-4.5",
    })
    assert v3.status_code == 200, v3.text
    r3 = v3.json()["run"]
    assert r3["status"] == "completed"
    assert r3["current_phase"] == "done"
    assert r3["done_slices"] == 2

    # Handoffs are also visible in the unified Activity Feed
    act = client.get(f"/api/tasks/{t}/activity").json()
    assert any(ev["category"] == "autopilot" for ev in act)


def test_autopilot_manual_slice_toggle_escalation_and_max_rounds(client):
    p = mk_project(client, "GateProj")
    t = mk_task(client, p, "Careful change")
    s1 = mk_subtask(client, t, title="Slice A")
    s2 = mk_subtask(client, t, title="Slice B")

    # Start with auto_approve_slices=False and max_rounds=1
    st = client.post(f"/api/tasks/{t}/autopilot/start", json={"auto_approve_slices": False, "max_rounds": 1})
    assert st.status_code == 200

    # Reviewer escalates a spec question to the human
    esc = client.post(f"/api/tasks/{t}/autopilot/verdict", json={
        "decision": "escalate_human",
        "summary": "Spec does not specify timezone format.",
        "question": "Should timestamps be stored in UTC or local time?",
        "cli": "copilot",
    })
    assert esc.status_code == 200
    r_esc = esc.json()["run"]
    assert r_esc["status"] == "waiting_human"
    assert r_esc["escalation_reason"] == "reviewer_escalate"
    assert "UTC" in r_esc["escalation_question"]

    # Human answers and resumes Executor (auto-grants an extra round since round == max_rounds)
    ans = client.post(f"/api/tasks/{t}/autopilot/answer", json={
        "action": "resume_executor",
        "answer": "Always store ISO-8601 UTC.",
    })
    assert ans.status_code == 200
    r_ans = ans.json()["run"]
    assert r_ans["status"] == "running"
    assert r_ans["current_phase"] == "executor"
    assert r_ans["human_answer"] == "Always store ISO-8601 UTC."

    # Reviewer now approves Slice A, but since auto_approve_slices=False it pauses for human sign-off
    ap = client.post(f"/api/tasks/{t}/autopilot/verdict", json={
        "decision": "approve",
        "summary": "Looks great with UTC timestamps.",
    })
    assert ap.status_code == 200
    assert ap.json()["run"]["status"] == "waiting_human"
    assert ap.json()["run"]["escalation_reason"] == "slice_approval"
    assert client.get(f"/api/subtasks/{s1}").json()["status"] != "DONE"

    # Human approves slice A -> advances to Slice B
    ok = client.post(f"/api/tasks/{t}/autopilot/answer", json={"action": "approve_slice", "answer": "LGTM"})
    assert ok.status_code == 200
    assert ok.json()["run"]["current_subtask_id"] == s2
    assert client.get(f"/api/subtasks/{s1}").json()["approved_by"] == "human"

    # On Slice B, exhausting max_rounds escalates cleanly (with pause/resume/stop working too)
    assert client.post(f"/api/tasks/{t}/autopilot/pause").json()["run"]["status"] == "paused"
    assert client.post(f"/api/tasks/{t}/autopilot/resume").json()["run"]["status"] == "running"
    assert client.post(f"/api/tasks/{t}/autopilot/stop").json()["run"]["status"] == "stopped"


def test_autopilot_retry_launch_preserves_round_and_phase(client):
    p = mk_project(client, "RetryProj")
    t = mk_task(client, p, "Launch recovery")
    mk_subtask(client, t, title="Slice 1")

    st = client.post(f"/api/tasks/{t}/autopilot/start", json={"auto_approve_slices": False, "max_rounds": 2})
    assert st.status_code == 200
    assert st.json()["run"]["round"] == 1

    # Simulate executor spawn failure -> waiting_human with spawn_failed
    fail_ex = client.post(f"/api/tasks/{t}/autopilot/step", json={
        "status": "waiting_human",
        "phase": "human",
        "escalation_reason": "spawn_failed",
        "escalation_question": "Could not launch executor session: Checkpoint failed",
        "escalation_context": "executor",
        "last_error": "Checkpoint failed",
    })
    assert fail_ex.status_code == 200
    assert fail_ex.json()["run"]["status"] == "waiting_human"

    # Retrying launch keeps round=1, restores executor phase, and clears escalation fields
    retried = client.post(f"/api/tasks/{t}/autopilot/answer", json={"action": "retry_launch"})
    assert retried.status_code == 200, retried.text
    r = retried.json()["run"]
    assert r["status"] == "running"
    assert r["current_phase"] == "executor"
    assert r["round"] == 1
    assert r["escalation_reason"] is None
    assert r["last_error"] is None
    assert retried.json()["handoffs"][-1]["verdict"] == "retried"

    # Simulate reviewer spawn failure -> retry_launch restores reviewer phase without bumping round
    fail_rv = client.post(f"/api/tasks/{t}/autopilot/step", json={
        "status": "waiting_human",
        "phase": "human",
        "escalation_reason": "spawn_failed",
        "escalation_question": "Could not launch reviewer session: CLI missing",
        "escalation_context": "reviewer",
        "last_error": "CLI missing",
    })
    assert fail_rv.status_code == 200
    retried_rv = client.post(f"/api/tasks/{t}/autopilot/answer", json={"action": "retry_launch"})
    assert retried_rv.status_code == 200
    rr = retried_rv.json()["run"]
    assert rr["status"] == "running"
    assert rr["current_phase"] == "reviewer"
    assert rr["round"] == 1
