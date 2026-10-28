import os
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
    if insp.has_table("tasks") and "project_id" in {c["name"] for c in insp.get_columns("tasks")}:
        raise RuntimeError(
            "Database uses the old Project->Task schema (before epics/repos). "
            "Reset it: `docker compose down -v` (or delete the sqlite file)."
        )


def init_db() -> None:
    import app.modules.repos.models  # noqa: F401  (registers tables)
    import app.modules.kanban.models  # noqa: F401
    import app.modules.workspace.models  # noqa: F401
    import app.modules.skills.models  # noqa: F401
    import app.modules.docs.models  # noqa: F401
    import app.modules.knowledge.models  # noqa: F401
    import app.modules.templates.models  # noqa: F401

    _check_legacy_schema()
    Base.metadata.create_all(engine)
    _add_missing_columns()


def get_db() -> Iterator[Session]:
    with SessionLocal() as db:
        yield db
