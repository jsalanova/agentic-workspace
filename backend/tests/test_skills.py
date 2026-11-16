import subprocess

from app.modules.skills import service
from tests.conftest import mk_task, mk_project, mk_subtask

SKILL_MD = """---
name: solid
description: >
  Use when writing code.
  Applies SOLID.
license: MIT
---

# Solid

Body text.
"""


def mk_skill(c, name="solid", **kw):
    payload = dict(name=name, description="d", body="# " + name, files={})
    payload.update(kw)
    r = c.post("/api/skills", json=payload)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_parse_frontmatter():
    meta, body = service.parse_skill_md(SKILL_MD)
    assert meta["name"] == "solid"
    assert meta["description"] == "Use when writing code. Applies SOLID."
    assert body.startswith("# Solid")
    assert service.parse_skill_md("no frontmatter") == ({}, "no frontmatter")


def test_skill_crud_and_files(client):
    mk_skill(client, files={"references/tdd.md": "# TDD"})
    assert client.post("/api/skills", json=dict(name="solid", body="x")).status_code == 409
    assert client.post("/api/skills", json=dict(name="Bad Name", body="x")).status_code == 409
    assert client.post("/api/skills", json=dict(name="x", body="x", files={"../etc": "y"})).status_code == 409

    d = client.get("/api/skills/solid").json()
    assert d["file_paths"] == ["references/tdd.md"] and d["file_count"] == 1
    assert client.get("/api/skills/solid/files/references/tdd.md").json()["content"] == "# TDD"
    assert client.get("/api/skills/solid/files/nope.md").status_code == 404

    r = client.put("/api/skills/solid", json=dict(name="solid", description="new", body="# new", files={}))
    assert r.json()["description"] == "new" and r.json()["file_count"] == 0
    assert [s["name"] for s in client.get("/api/skills").json()] == ["solid"]
    assert client.delete("/api/skills/solid").status_code == 204
    assert client.get("/api/skills/solid").status_code == 404


def test_import_from_git(client, tmp_path, monkeypatch):
    repo = tmp_path / "src"
    (repo / "skills" / "solid" / "references").mkdir(parents=True)
    (repo / "skills" / "solid" / "SKILL.md").write_text(SKILL_MD)
    (repo / "skills" / "solid" / "references" / "tdd.md").write_text("# TDD")
    (repo / "skills" / "solid" / "logo.bin").write_bytes(b"\xff\xfe\x00")
    subprocess.run("git init -q && git add -A && git -c user.name=t -c user.email=t@t commit -q -m i",
                   shell=True, cwd=str(repo), check=True)

    # Only https is accepted from the API; the clone itself is exercised with a local path.
    assert client.post("/api/skills/import", json=dict(url="file://" + str(repo))).status_code == 409
    assert client.post("/api/skills/import", json=dict(url="https://user:pw@github.com/a/b")).status_code == 409

    real_run = subprocess.run

    def local_clone(cmd, **kw):  # tests clone a local repo, which the https-only protocol filter would reject
        kw["env"] = dict(kw["env"], GIT_ALLOW_PROTOCOL="file")
        return real_run([c.replace("https://example.com/skills.git", "file://" + str(repo)) for c in cmd], **kw)

    monkeypatch.setattr(service.subprocess, "run", local_clone)
    r = client.post("/api/skills/import", json=dict(url="https://example.com/skills.git"))
    assert r.status_code == 201, r.text
    s = r.json()["imported"][0]
    assert s["name"] == "solid" and s["file_count"] == 1 and s["source"] == "https://example.com/skills.git"
    assert client.get("/api/skills/solid").json()["description"].startswith("Use when")
    # Re-import updates instead of failing
    assert client.post("/api/skills/import", json=dict(url="https://example.com/skills.git")).status_code == 201
    assert len(client.get("/api/skills").json()) == 1


def test_project_toggle_and_assignment(client):
    pid = mk_project(client)
    eid = mk_task(client, pid)
    t1, t2 = mk_subtask(client, eid), mk_subtask(client, eid)
    a, b = mk_skill(client, "alpha"), mk_skill(client, "beta")

    assert all(x["enabled"] for x in client.get("/api/projects/{}/skills".format(pid)).json())

    names = lambda v: [s["name"] for s in v["effective"]]
    assert client.put("/api/tasks/{}/skills".format(eid), json=dict(skill_ids=[a, b])).status_code == 200
    assert names(client.get("/api/subtasks/{}/skills".format(t1)).json()) == ["alpha", "beta"]
    assert client.get("/api/subtasks/{}/skills".format(t1)).json()["inherited"] is True

    # Subtask override replaces the task's skills
    v = client.put("/api/subtasks/{}/skills".format(t2), json=dict(skill_ids=[b])).json()
    assert names(v) == ["beta"] and v["inherited"] is False
    assert names(client.get("/api/subtasks/{}/skills".format(t1)).json()) == ["alpha", "beta"]

    # Disabling in the project removes it from the effective list but keeps the assignment
    assert client.put("/api/projects/{}/skills/{}".format(pid, b), json=dict(enabled=False)).status_code == 204
    assert names(client.get("/api/tasks/{}/skills".format(eid)).json()) == ["alpha"]
    assert client.get("/api/tasks/{}/skills".format(eid)).json()["assigned"][1]["name"] == "beta"
    assert names(client.get("/api/subtasks/{}/skills".format(t2)).json()) == []
    client.put("/api/projects/{}/skills/{}".format(pid, b), json=dict(enabled=True))
    assert names(client.get("/api/subtasks/{}/skills".format(t2)).json()) == ["beta"]

    # Empty list = inherit again
    assert client.put("/api/subtasks/{}/skills".format(t2), json=dict(skill_ids=[])).json()["inherited"] is True
    assert client.put("/api/tasks/{}/skills".format(eid), json=dict(skill_ids=[999])).status_code == 404


def test_deleting_things_cleans_assignments(client):
    pid = mk_project(client)
    eid = mk_task(client, pid)
    tid = mk_subtask(client, eid)
    a = mk_skill(client, "alpha")
    client.put("/api/tasks/{}/skills".format(eid), json=dict(skill_ids=[a]))
    client.put("/api/subtasks/{}/skills".format(tid), json=dict(skill_ids=[a]))
    client.put("/api/projects/{}/skills/{}".format(pid, a), json=dict(enabled=False))

    assert client.delete("/api/skills/alpha").status_code == 204
    assert client.get("/api/tasks/{}/skills".format(eid)).json()["assigned"] == []
    assert client.delete("/api/subtasks/{}".format(tid)).status_code == 204
    assert client.delete("/api/tasks/{}".format(eid)).status_code == 204
    assert client.delete("/api/projects/{}".format(pid)).status_code == 204


def test_new_task_gets_the_projects_enabled_skills(client):
    a, b = mk_skill(client, "alpha"), mk_skill(client, "beta")
    pid = mk_project(client)
    client.put("/api/projects/{}/skills/{}".format(pid, b), json=dict(enabled=False))
    eid = mk_task(client, pid)
    assigned = client.get("/api/tasks/{}/skills".format(eid)).json()["assigned"]
    assert [s["name"] for s in assigned] == ["alpha"]
