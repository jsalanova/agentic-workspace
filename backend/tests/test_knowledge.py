from app.modules.knowledge.chunking import chunk_markdown
from tests.conftest import mk_epic, mk_project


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


def test_epic_docs_are_indexed_and_cleaned(client):
    pid = mk_project(client)
    eid = mk_epic(client, pid, "Buscador")
    client.put("/api/epics/{}/docs/research-cache".format(eid), json={"content": "# Cache\n\nUse redis to cache search results"})
    hits = _search(client, "redis cache search", epic_id=eid)
    assert hits[0]["kind"] == "epic_doc" and hits[0]["doc_name"] == "research-cache" and hits[0]["epic_id"] == eid

    client.put("/api/epics/{}/docs/research-cache".format(eid), json={"content": "# Cache\n\nSolo memcached"})
    assert not _search(client, "redis", epic_id=eid)[0]["text"].count("redis")  # old chunks replaced

    client.delete("/api/epics/{}/docs/research-cache".format(eid))
    assert _search(client, "memcached", epic_id=eid) == []

    client.put("/api/epics/{}/docs/x".format(eid), json={"content": "contenido temporal"})
    client.delete("/api/epics/{}".format(eid))
    assert _search(client, "contenido temporal", project_id=pid) == []


def test_guide_edit_delete_reindex_and_status(client):
    gid = _guide(client, "Guia", "alfa beta gamma")
    assert client.put("/api/knowledge/guides/{}".format(gid), json={"content": "delta epsilon"}).status_code == 200
    assert _search(client, "delta epsilon")[0]["guide_id"] == gid
    assert client.get("/api/knowledge/status").json()["points"] == 1

    r = client.post("/api/knowledge/reindex")
    assert r.status_code == 200 and r.json()["guides"] == 1 and r.json()["chunks"] == 1

    assert client.delete("/api/knowledge/guides/{}".format(gid)).status_code == 204
    assert _search(client, "delta epsilon") == []
    assert client.get("/api/knowledge/guides/{}".format(gid)).status_code == 404
    assert client.post("/api/knowledge/guides", json={"title": "x", "content": "y", "project_id": 999}).status_code == 404
