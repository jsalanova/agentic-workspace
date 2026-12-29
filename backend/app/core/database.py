import os
from typing import Iterator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.migrations import (  # noqa: F401 - re-exported for callers/tests
    LATEST_SCHEMA_VERSION,
    MigrationError,
    SchemaVersionError,
    current_schema_version,
    migrate_epic_naming,
    migrate_mode_settings_cli,
    run_migrations,
    system_status,
)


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


def init_db() -> dict:
    import app.modules.repos.models  # noqa: F401  (registers tables)
    import app.modules.kanban.models  # noqa: F401
    import app.modules.workspace.models  # noqa: F401
    import app.modules.skills.models  # noqa: F401
    import app.modules.docs.models  # noqa: F401
    import app.modules.knowledge.models  # noqa: F401
    import app.modules.templates.models  # noqa: F401
    import app.modules.reminders.models  # noqa: F401
    import app.modules.initiatives.models  # noqa: F401

    return run_migrations(engine, Base.metadata)


def get_db() -> Iterator[Session]:
    with SessionLocal() as db:
        yield db
