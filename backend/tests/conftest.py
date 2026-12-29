import os
import tempfile

# Must run before `app` is imported anywhere.
os.environ["WORKSPACE_DATABASE_URL"] = "sqlite://"
os.environ["WORKSPACE_REPOS_ROOT"] = tempfile.mkdtemp(prefix="aw-repos-")
os.environ["WORKSPACE_COMMAND_TIMEOUT"] = "10"
os.environ["WORKSPACE_QDRANT_URL"] = ":memory:"
os.environ["WORKSPACE_EMBEDDER"] = "hash"
os.environ["WORKSPACE_ALLOWED_HOSTS"] = "localhost,127.0.0.1,testserver"

import shutil

import pytest
from fastapi.testclient import TestClient

import app.modules.kanban.models  # noqa: F401
import app.modules.repos.models  # noqa: F401
import app.modules.skills.models  # noqa: F401
import app.modules.docs.models  # noqa: F401
import app.modules.knowledge.models  # noqa: F401
import app.modules.templates.models  # noqa: F401
import app.modules.reminders.models  # noqa: F401
import app.modules.initiatives.models  # noqa: F401
from app.modules.knowledge import vectorstore
import app.modules.workspace.models  # noqa: F401
from app.core.config import settings
from app.core.database import Base, engine, init_db
from app.main import app


@pytest.fixture()
def client():
    vectorstore.reset_for_tests()
    Base.metadata.drop_all(engine)
    with engine.begin() as conn:
        conn.exec_driver_sql("DROP TABLE IF EXISTS schema_migrations")
    init_db()
    for entry in os.listdir(settings.repos_root):
        shutil.rmtree(os.path.join(settings.repos_root, entry), ignore_errors=True)
    return TestClient(app)


# ---- helpers ----
def mk_repo(c, name="app", verify=None):
    r = c.post("/api/repos", json={"name": name, "path": name, "verify_command": verify})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def mk_project(c, name="P", repo=None, **repo_kw):
    repo = repo or mk_repo(c, name.lower() + "-repo", **repo_kw)
    r = c.post("/api/projects", json={"name": name, "repo_id": repo})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def mk_task(c, pid, title="Feature X", **kw):
    r = c.post("/api/projects/{}/tasks".format(pid), json=dict(title=title, **kw))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def mk_subtask(c, eid, **kw):
    r = c.post("/api/tasks/{}/subtasks".format(eid), json=dict(title="t", **kw))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def write(repo_dir, name, content):
    with open(os.path.join(settings.repos_root, repo_dir, name), "w") as f:
        f.write(content)
