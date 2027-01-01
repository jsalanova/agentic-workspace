from app.modules.knowledge.chunking import chunk_markdown
from tests.conftest import mk_task, mk_project, write


def _guide(c, title, content, project_id=None):
    r = c.post("/api/knowledge/guides", json={"title": title, "content": content, "project_id": project_id})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _search(c, q, **params):
    r = c.get("/api/knowledge/search", params={"q": q, **params})
    assert r.status_code == 200, r.text
    return r.json()["hits"]


def test_chunking_keeps_headings_and_splits_long_text():
    text = "# Intro\n\nHola mundo.\n\n## SOLID\n\n" + ("palabra " * 400)
    chunks = chunk_markdown(text)
    assert chunks[0] == ("Intro", "Hola mundo.")
    assert all(h == "SOLID" for h, _ in chunks[1:]) and len(chunks) > 2
    assert all(len(t) <= 900 for _, t in chunks)


def test_chunking_preserves_code_blocks_and_skips_source_stub():
    text = (
        "# Guide\n\n"
        "## Example\n\n"
        "```python\n"
        "def foo():\n\n"
        "    return 42\n"
        "```\n\n"
        "## Source\n\n"
        "Original summary written for this knowledge base.\n"
    )
    chunks = chunk_markdown(text)
    assert len(chunks) == 1
    heading, body = chunks[0]
    assert heading == "Example"
    assert "def foo():\n\n    return 42" in body
    assert all(h.lower() != "source" for h, _ in chunks)


def test_guide_search_scopes(client):
    p1 = mk_project(client, "A", repo=None)
    p2 = mk_project(client, "B", repo=None)
    _guide(client, "Principio de responsabilidad unica", "Una clase debe tener una sola razon para cambiar", None)
    _guide(client, "Convencion de ramas", "Las ramas de feature usan el prefijo feature y el id de la tarea", p1)
    _guide(client, "Guia secreta de B", "Las ramas de feature usan el prefijo bravo", p2)

    hits = _search(client, "ramas feature prefijo", project_id=p1)
    assert hits[0]["title"] == "Convencion de ramas"
    assert all(h["title"] != "Guia secreta de B" for h in hits)  # other project is invisible
    assert any(h["kind"] == "guide" for h in hits)

    glob = _search(client, "una clase razon para cambiar", project_id=p2)
    assert glob[0]["title"] == "Principio de responsabilidad unica"  # global guide visible everywhere

    proj_only = _search(client, "una clase razon para cambiar", project_id=p2, project_only=True)
    assert all(h["project_id"] == p2 for h in proj_only)


def test_search_diversity_kind_filter_and_confidence(client):
    pid = mk_project(client, "Div", repo=None)
    # Multi-chunk verbose guide on migrations
    long_guide = "\n\n".join(
        "## Section {}\n\nMigrations schema version table alembic upgrade.".format(i) for i in range(6)
    )
    _guide(client, "Verbose Migrations Guide", long_guide, None)
    _guide(client, "Project Migrations Notes", "Migrations live under backend/app/core/migrations.", pid)

    hits = _search(client, "migrations schema version", project_id=pid, limit=5, max_per_source=1)
    titles = [h["title"] for h in hits]
    assert len(titles) == len(set(titles)), "max_per_source=1 must not return duplicate sources"
    assert all(h["confidence"] in ("high", "medium", "low") for h in hits)

    # Invalid kind -> 409
    bad = client.get("/api/knowledge/search", params={"q": "migrations", "kind": "unknown"})
    assert bad.status_code == 409


def test_task_docs_are_indexed_and_cleaned(client):
    pid = mk_project(client)
    eid = mk_task(client, pid, "Buscador")
    client.put("/api/tasks/{}/docs/research-cache".format(eid), json={"content": "# Cache\n\nUse redis to cache search results"})
    hits = _search(client, "redis cache search", task_id=eid)
    assert hits[0]["kind"] == "task_doc" and hits[0]["doc_name"] == "research-cache" and hits[0]["task_id"] == eid

    client.put("/api/tasks/{}/docs/research-cache".format(eid), json={"content": "# Cache\n\nSolo memcached"})
    assert not _search(client, "redis", task_id=eid)[0]["text"].count("redis")  # old chunks replaced

    client.delete("/api/tasks/{}/docs/research-cache".format(eid))
    assert _search(client, "memcached", task_id=eid) == []

    client.put("/api/tasks/{}/docs/x".format(eid), json={"content": "contenido temporal"})
    client.delete("/api/tasks/{}".format(eid))
    assert _search(client, "contenido temporal", project_id=pid) == []


def test_journal_notes_and_project_context_indexed(client):
    pid = mk_project(client, "CtxProj", repo=None)
    eid = mk_task(client, pid, "Auth refactor")

    # Project context indexing
    r_ctx = client.put("/api/projects/{}/context".format(pid), json={"content": "# Stack\n\nWe use FastAPI with SQLite WAL mode."})
    assert r_ctx.status_code == 200, r_ctx.text
    ctx_hits = _search(client, "FastAPI SQLite WAL", project_id=pid, kind="project_context")
    assert len(ctx_hits) == 1 and ctx_hits[0]["kind"] == "project_context" and ctx_hits[0]["project_id"] == pid

    # Journal note indexing + update + delete
    r_note = client.post("/api/tasks/{}/journal".format(eid), json={"kind": "decision", "content": "Adopted Ed25519 JWT signing keys."})
    assert r_note.status_code == 201, r_note.text
    nid = r_note.json()["id"]
    note_hits = _search(client, "Ed25519 JWT signing", task_id=eid, kind="note")
    assert len(note_hits) == 1 and note_hits[0]["kind"] == "note" and note_hits[0]["note_id"] == nid

    client.delete("/api/tasks/{}/journal/{}".format(eid, nid))
    assert _search(client, "Ed25519 JWT signing", task_id=eid, kind="note") == []


def test_guide_edit_scope_delete_reindex_and_status(client):
    pid = mk_project(client, "ScopeProj", repo=None)
    gid = _guide(client, "Guia", "alfa beta gamma")
    assert client.put("/api/knowledge/guides/{}".format(gid), json={"content": "delta epsilon"}).status_code == 200
    assert _search(client, "delta epsilon")[0]["guide_id"] == gid

    # Change scope Global -> Project and back to Global
    r_sc = client.put("/api/knowledge/guides/{}".format(gid), json={"project_id": pid, "update_scope": True})
    assert r_sc.status_code == 200 and r_sc.json()["project_id"] == pid
    r_gl = client.put("/api/knowledge/guides/{}".format(gid), json={"project_id": None, "update_scope": True})
    assert r_gl.status_code == 200 and r_gl.json()["project_id"] is None

    st = client.get("/api/knowledge/status").json()
    assert st["points"] == 1 and st["by_kind"].get("guide") == 1

    r = client.post("/api/knowledge/reindex")
    assert r.status_code == 200 and r.json()["guides"] == 1 and r.json()["chunks"] == 1

    assert client.delete("/api/knowledge/guides/{}".format(gid)).status_code == 204
    assert _search(client, "delta epsilon") == []
    assert client.get("/api/knowledge/guides/{}".format(gid)).status_code == 404
    assert client.post("/api/knowledge/guides", json={"title": "x", "content": "y", "project_id": 999}).status_code == 404


def test_repo_index_status_and_read_repo_doc(client):
    pid = mk_project(client, "RepoDocProj")
    repo_dir = "repodocproj-repo"
    write(repo_dir, "PRODUCT.md", "# Product\n\nOffline-first workspace for engineers.\n")
    write(repo_dir, "app.py", 'from fastapi import APIRouter\nrouter = APIRouter(prefix="/api/demo")\n@router.get("/ping")\ndef ping():\n    """Health check."""\n    return {"ok": True}\n')

    r_idx = client.post("/api/knowledge/projects/{}/index-repo".format(pid))
    assert r_idx.status_code == 200 and r_idx.json()["files"] >= 2

    st = client.get("/api/knowledge/projects/{}/repo-status".format(pid))
    assert st.status_code == 200
    items = st.json()
    assert len(items) == 1 and items[0]["repo_name"] == repo_dir
    assert "PRODUCT.md" in items[0]["file_paths"]
    assert "__module_map__.md" in items[0]["file_paths"]

    doc = client.get("/api/knowledge/repo-doc", params={"project_id": pid, "repo_name": repo_dir, "file_path": "PRODUCT.md"})
    assert doc.status_code == 200 and "Offline-first workspace" in doc.json()["content"]

    mmap = client.get("/api/knowledge/repo-doc", params={"project_id": pid, "repo_name": repo_dir, "file_path": "__module_map__.md"})
    assert mmap.status_code == 200 and "/api/demo/ping" in mmap.json()["content"]

    # Path traversal rejected
    trav = client.get("/api/knowledge/repo-doc", params={"project_id": pid, "repo_name": repo_dir, "file_path": "../../etc/passwd"})
    assert trav.status_code == 409


def test_seed_builtin_guides_is_idempotent(client):
    r1 = client.post("/api/knowledge/seed-builtin")
    assert r1.status_code == 200
    d1 = r1.json()
    assert len(d1["created"]) == d1["total_builtin"] == 10
    assert d1["skipped"] == 0

    r2 = client.post("/api/knowledge/seed-builtin")
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["created"] == [] and d2["skipped"] == 10
