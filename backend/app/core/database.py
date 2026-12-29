import os
import re
import shutil
from typing import Iterator

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings


class Base(DeclarativeBase):
    pass


def _make_engine(url: str):
    kwargs = {"connect_args": {"check_same_thread": False}}
    if url.endswith(":memory:") or url == "sqlite://":
        kwargs["poolclass"] = StaticPool
    elif url.startswith("sqlite:///"):
        folder = os.path.dirname(url.replace("sqlite:///", "", 1))
        if folder:
            os.makedirs(folder, exist_ok=True)
    eng = create_engine(url, **kwargs)

    @event.listens_for(eng, "connect")
    def _fk_on(dbapi_conn, _):
        dbapi_conn.execute("PRAGMA foreign_keys=ON")

    return eng


engine = _make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


def _add_missing_columns() -> None:
    """Tiny migration step: create_all never alters existing tables, so add new nullable columns."""
    insp = inspect(engine)
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            existing = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name not in existing:
                    ctype = col.type.compile(engine.dialect)
                    conn.execute(text("ALTER TABLE {} ADD COLUMN {} {}".format(table.name, col.name, ctype)))


def _check_legacy_schema() -> None:
    insp = inspect(engine)
    if insp.has_table("epics") or insp.has_table("subtasks"):
        return  # the epics/tasks schema, or the current one (where tasks also have a project_id)
    if insp.has_table("tasks") and "project_id" in {c["name"] for c in insp.get_columns("tasks")}:
        raise RuntimeError(
            "Database uses the old Project->Task schema (before epics/repos). "
            "Reset it: `docker compose down -v` (or delete the sqlite file)."
        )


def _rename_phases():
    # Order matters: the old task becomes subtask first, then the old epic becomes task.
    return [lambda n: re.sub(r"(?<!sub)task", "subtask", n), lambda n: n.replace("epic", "task")]


def migrate_epic_naming(eng) -> bool:
    """Epic -> Task and Task -> Subtask: renames tables and columns of a database created before the rename.

    A copy of the sqlite file is kept next to it (`.pre-rename`). Returns True when it migrated something."""
    insp = inspect(eng)
    if not insp.has_table("epics") or insp.has_table("subtasks"):
        return False  # fresh or already migrated (`epics` is also the initiatives' epic table now)
    path = eng.url.database
    if path and path != ":memory:" and os.path.isfile(path) and not os.path.exists(path + ".pre-rename"):
        shutil.copy2(path, path + ".pre-rename")
    with eng.begin() as conn:
        for rename in _rename_phases():
            tables = [r[0] for r in conn.execute(text("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"))]
            for t in tables:
                for col in [r[1] for r in conn.execute(text('PRAGMA table_info("{}")'.format(t)))]:
                    if rename(col) != col:
                        conn.execute(text('ALTER TABLE "{}" RENAME COLUMN "{}" TO "{}"'.format(t, col, rename(col))))
            for t in tables:
                if rename(t) != t:
                    conn.execute(text('ALTER TABLE "{}" RENAME TO "{}"'.format(t, rename(t))))
        # index names carry the old words: drop the stale ones, the models recreate them below
        for (name,) in conn.execute(text("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'ix_%'")).all():
            conn.execute(text('DROP INDEX "{}"'.format(name)))
    return True


def migrate_mode_settings_cli(eng) -> bool:
    """Adds `cli` to the composite primary key of `mode_settings`, tagging legacy rows as `copilot`."""
    insp = inspect(eng)
    if not insp.has_table("mode_settings"):
        return False
    cols = {c["name"] for c in insp.get_columns("mode_settings")}
    if "cli" in cols:
        return False
    with eng.begin() as conn:
        conn.execute(text("ALTER TABLE mode_settings RENAME TO mode_settings_old"))
        conn.execute(text(
            "CREATE TABLE mode_settings ("
            "cli VARCHAR(20) NOT NULL, "
            "mode VARCHAR(20) NOT NULL, "
            "model VARCHAR(60), "
            "effort VARCHAR(20), "
            "max_credits VARCHAR(20), "
            "PRIMARY KEY (cli, mode))"
        ))
        conn.execute(text(
            "INSERT INTO mode_settings (cli, mode, model, effort, max_credits) "
            "SELECT 'copilot', mode, model, effort, max_credits FROM mode_settings_old"
        ))
        conn.execute(text("DROP TABLE mode_settings_old"))
    return True


def init_db() -> None:
    import app.modules.repos.models  # noqa: F401  (registers tables)
    import app.modules.kanban.models  # noqa: F401
    import app.modules.workspace.models  # noqa: F401
    import app.modules.skills.models  # noqa: F401
    import app.modules.docs.models  # noqa: F401
    import app.modules.knowledge.models  # noqa: F401
    import app.modules.templates.models  # noqa: F401
    import app.modules.reminders.models  # noqa: F401
    import app.modules.initiatives.models  # noqa: F401

    _check_legacy_schema()
    migrate_epic_naming(engine)
    migrate_mode_settings_cli(engine)
    Base.metadata.create_all(engine)
    _add_missing_columns()  # before the indexes: a new indexed column must exist first
    for table in Base.metadata.sorted_tables:
        for index in table.indexes:
            index.create(engine, checkfirst=True)


def get_db() -> Iterator[Session]:
    with SessionLocal() as db:
        yield db
