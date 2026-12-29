import os

from app.core.config import settings
from tests.conftest import mk_project, mk_subtask, mk_task, write


def test_pipeline_prepare_creates_branch_checkpoint_and_returns_routed_clis(client):
    pid = mk_project(client, "Pipe", verify="true")
    tid = mk_task(client, pid, title="Pipeline Task")
    # No ready subtasks yet -> 409
    assert client.post(f"/api/tasks/{tid}/pipeline/prepare").status_code == 409

    s1 = mk_subtask(client, tid, priority="LOW")
    s2 = mk_subtask(client, tid, priority="HIGH")
    client.put("/api/routing", json={"modes": {"executor": "agy", "reviewer": "copilot"}, "budget_warn_pct": 80})

    res = client.post(f"/api/tasks/{tid}/pipeline/prepare")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["subtask_id"] == s2  # highest priority ready subtask picked first
    assert body["checkpoint_id"] is not None
    assert len(body["branches"]) == 1
    assert body["executor_cli"] == "agy" and body["reviewer_cli"] == "copilot"
    assert s1 != s2


def test_repo_docs_adrs_and_module_map_rag_indexing(client):
    pid = mk_project(client, "Indexed")
    write("indexed-repo", "README.md", "# Indexed Service\n\nUses quantum flux capacitors for caching.\n")
    os.makedirs(os.path.join(settings.repos_root, "indexed-repo", "docs"), exist_ok=True)
    write("indexed-repo/docs", "adr-001.md", "# ADR 001: Event Sourcing\n\nWe use append-only ledgers for billing.\n")
    write("indexed-repo", "server.py", '@router.get("/api/invoices")\ndef list_invoices():\n    return []\n')

    r = client.post(f"/api/knowledge/projects/{pid}/index-repo")
    assert r.status_code == 200, r.text
    stats = r.json()
    assert stats["repos"] == 1 and stats["files"] >= 3 and stats["chunks"] >= 3

    # Search scoped to project finds repo_doc hits (README, ADR, and generated module map!)
    hits = client.get("/api/knowledge/search", params={"q": "quantum flux capacitors", "project_id": pid, "limit": 10}).json()["hits"]
    assert any(h["kind"] == "repo_doc" and h["repo_name"] == "indexed-repo" for h in hits)
    assert any(h["file_path"] == "README.md" for h in hits)


def test_learning_loop_extract_and_apply_to_guide_and_context(client):
    pid = mk_project(client, "Learn", verify="exit 1")
    tid = mk_task(client, pid, title="Refactor Auth")
    sid = mk_subtask(client, tid)

    # Generate real history: verify failure, journal decision + discarded, blocker, review request-changes
    client.post(f"/api/tasks/{tid}/verify")
    client.post(f"/api/tasks/{tid}/journal", json={"kind": "decision", "content": "Always rotate refresh tokens", "author": "human"})
    client.post(f"/api/tasks/{tid}/journal", json={"kind": "discarded", "content": "Storing JWT in localStorage is unsafe", "author": "human"})
    client.patch(f"/api/subtasks/{sid}/status", json={"status": "BLOCKED", "reason": "Waiting on OAuth credentials"})

    proposals = client.get(f"/api/tasks/{tid}/learnings").json()
    sources = {p["source"] for p in proposals}
    assert {"verify_failure", "decision", "discarded", "blocker"} <= sources

    # Promote one to a Project Knowledge Guide
    p_guide = next(p for p in proposals if p["source"] == "verify_failure")
    r1 = client.post(f"/api/tasks/{tid}/learnings/apply", json={
        "target": "guide", "scope": "project", "title": p_guide["title"], "content": p_guide["content"]
    })
    assert r1.status_code == 200 and r1.json()["guide_id"] is not None
    guides = client.get(f"/api/knowledge/guides?project_id={pid}").json()
    assert any(g["id"] == r1.json()["guide_id"] for g in guides)

    # Promote one to Project Context
    p_ctx = next(p for p in proposals if p["source"] == "decision")
    r2 = client.post(f"/api/tasks/{tid}/learnings/apply", json={
        "target": "project_context", "title": p_ctx["title"], "content": p_ctx["content"]
    })
    assert r2.status_code == 200
    ctx = client.get(f"/api/projects/{pid}/context").json()["content"]
    assert "Always rotate refresh tokens" in ctx
