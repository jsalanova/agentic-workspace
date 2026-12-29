import io
import zipfile

from tests.conftest import mk_task, mk_project  # noqa: F401


def _mk(c):
    c.post("/api/skills", json=dict(name="solid", description="Use it.\nAlways.", body="# Solid\n\nBody",
                                     files={"references/a.md": "# A"}))
    c.post("/api/knowledge/guides", json=dict(title="Security: Input: validation", content="# Title\n\n## Pitfalls\n- x\n"))
    c.post("/api/templates", json=dict(
        name="Bugfix",
        description="Bug template",
        kind="task",
        body="## Repro (Mandatory)\n",
        default_skills=["solid"],
        default_subtasks=[{"title": "Reproduce bug", "priority": "HIGH"}],
    ))


def test_export_import_roundtrip(client):
    _mk(client)
    zip_bytes = client.get("/api/backup/export").content
    names = zipfile.ZipFile(io.BytesIO(zip_bytes)).namelist()
    assert "skills/solid/SKILL.md" in names and "skills/solid/references/a.md" in names
    assert any(n.startswith("guides/001-security-input-validation") for n in names)
    assert any(n.startswith("templates/") and n.endswith("-bugfix.json") for n in names)

    client.delete("/api/skills/solid")
    gid = client.get("/api/knowledge/guides").json()[0]["id"]
    client.delete("/api/knowledge/guides/{}".format(gid))
    tid = client.get("/api/templates").json()[0]["id"]
    client.delete("/api/templates/{}".format(tid))

    r = client.post("/api/backup/import", content=zip_bytes)
    assert r.status_code == 200, r.text
    rep = r.json()
    assert rep["skills"]["created"] == 1 and rep["guides"]["created"] == 1 and rep["templates"]["created"] == 1 and not rep["errors"]
    s = client.get("/api/skills/solid").json()
    assert s["description"] == "Use it.\nAlways." and s["body"].startswith("# Solid") and s["file_paths"] == ["references/a.md"]
    g = client.get("/api/knowledge/guides").json()
    assert g[0]["title"] == "Security: Input: validation"
    assert client.get("/api/knowledge/guides/{}".format(g[0]["id"])).json()["content"] == "# Title\n\n## Pitfalls\n- x\n"
    t = client.get("/api/templates").json()[0]
    assert t["name"] == "Bugfix" and t["default_skills"] == ["solid"] and t["default_subtasks"][0]["title"] == "Reproduce bug"


def test_import_modes(client):
    _mk(client)
    z = client.get("/api/backup/export").content
    client.put("/api/skills/solid", json=dict(name="solid", description="changed", body="mine", files={}))
    rep = client.post("/api/backup/import?mode=skip", content=z).json()
    assert rep["skills"]["skipped"] == 1 and client.get("/api/skills/solid").json()["body"] == "mine"
    rep = client.post("/api/backup/import?mode=overwrite", content=z).json()
    assert rep["skills"]["updated"] == 1 and client.get("/api/skills/solid").json()["body"].startswith("# Solid")
    assert rep["guides"]["skipped"] == 1  # identical content
    assert client.post("/api/backup/import?mode=bogus", content=z).status_code == 409


def test_import_rejects_bad_input(client):
    assert client.post("/api/backup/import", content=b"").status_code == 400
    assert client.post("/api/backup/import", content=b"not a zip").status_code == 409
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("skills/Bad Name/SKILL.md", "---\nname: x\n---\nbody")
        z.writestr("skills/ok/SKILL.md", "---\nname: ok\n---\nbody")
        z.writestr("skills/evil/SKILL.md", "---\nname: evil\n---\nbody")
        z.writestr("skills/evil/../../x.md", "x")
    rep = client.post("/api/backup/import", content=buf.getvalue()).json()
    assert rep["skills"]["created"] == 1 and len(rep["errors"]) == 2  # bad name, path traversal
