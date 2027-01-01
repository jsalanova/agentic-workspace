import sqlite3

from sqlalchemy import create_engine, inspect

from app.core.database import migrate_epic_naming, migrate_mode_settings_cli

OLD = """
CREATE TABLE projects (id INTEGER PRIMARY KEY);
CREATE TABLE epics (id INTEGER PRIMARY KEY, project_id INTEGER REFERENCES projects(id), title TEXT);
CREATE INDEX ix_epics_project_id ON epics (project_id);
CREATE TABLE tasks (id INTEGER PRIMARY KEY, epic_id INTEGER REFERENCES epics(id), title TEXT);
CREATE INDEX ix_tasks_epic_id ON tasks (epic_id);
CREATE TABLE task_notes (id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES tasks(id), content TEXT);
CREATE TABLE command_runs (id INTEGER PRIMARY KEY, epic_id INTEGER, task_id INTEGER);
INSERT INTO projects VALUES (1);
INSERT INTO epics VALUES (7, 1, 'the epic');
INSERT INTO tasks VALUES (3, 7, 'the task');
INSERT INTO task_notes VALUES (1, 3, 'note');
INSERT INTO command_runs VALUES (1, 7, 3);
"""


def test_old_database_is_renamed_keeping_data(tmp_path):
    path = tmp_path / "old.db"
    con = sqlite3.connect(path)
    con.executescript(OLD)
    con.close()
    eng = create_engine(f"sqlite:///{path}")

    assert migrate_epic_naming(eng) is True
    insp = inspect(eng)
    assert {"tasks", "subtasks", "subtask_notes"} <= set(insp.get_table_names())
    assert "epics" not in insp.get_table_names()
    assert {c["name"] for c in insp.get_columns("subtasks")} == {"id", "task_id", "title"}
    assert {c["name"] for c in insp.get_columns("command_runs")} == {"id", "task_id", "subtask_id"}
    with eng.connect() as c:
        rows = c.exec_driver_sql("SELECT s.title, t.title FROM subtasks s JOIN tasks t ON t.id = s.task_id").all()
    assert rows == [("the task", "the epic")]
    assert (tmp_path / "old.db.pre-rename").exists()
    assert migrate_epic_naming(eng) is False  # idempotent


def test_init_db_adds_new_indexed_column_to_existing_table(tmp_path):
    from app.core import database

    eng = create_engine(f"sqlite:///{tmp_path / 'cur.db'}")
    with eng.begin() as c:  # a `tasks` table from before epic_id existed
        c.exec_driver_sql("CREATE TABLE projects (id INTEGER PRIMARY KEY)")
        c.exec_driver_sql("CREATE TABLE subtasks (id INTEGER PRIMARY KEY)")
        c.exec_driver_sql("CREATE TABLE tasks (id INTEGER PRIMARY KEY, project_id INTEGER, title VARCHAR(300))")
    old, database.engine = database.engine, eng
    try:
        database.init_db()
    finally:
        database.engine = old
    assert "epic_id" in {c["name"] for c in inspect(eng).get_columns("tasks")}


def test_migrate_mode_settings_adds_cli_pk(tmp_path):
    path = tmp_path / "modes.db"
    con = sqlite3.connect(path)
    con.executescript("""
        CREATE TABLE mode_settings (
            mode VARCHAR(20) PRIMARY KEY,
            model VARCHAR(60),
            effort VARCHAR(20),
            max_credits VARCHAR(20)
        );
        INSERT INTO mode_settings VALUES ('planner', 'gpt-6.1-sol', 'low', '15');
    """)
    con.close()
    eng = create_engine(f"sqlite:///{path}")

    assert migrate_mode_settings_cli(eng) is True
    assert {"cli", "mode", "model", "effort", "max_credits"} == {c["name"] for c in inspect(eng).get_columns("mode_settings")}
    with eng.connect() as c:
        rows = c.exec_driver_sql("SELECT cli, mode, model, effort, max_credits FROM mode_settings").all()
    assert rows == [("copilot", "planner", "gpt-6.1-sol", "low", "15")]
    assert migrate_mode_settings_cli(eng) is False  # idempotent


def test_versioned_migrations_take_pre_migration_backup_and_record_versions(tmp_path):
    from app.core.database import Base
    from app.core.migrations import (
        LATEST_SCHEMA_VERSION,
        Migration,
        current_schema_version,
        get_applied_migrations,
        list_auto_backups,
        run_migrations,
    )

    path = tmp_path / "existing.db"
    con = sqlite3.connect(path)
    con.executescript("""
        CREATE TABLE projects (id INTEGER PRIMARY KEY, name VARCHAR(200));
        INSERT INTO projects VALUES (1, 'Alpha');
    """)
    con.close()
    eng = create_engine(f"sqlite:///{path}")

    res = run_migrations(eng, Base.metadata)
    assert res["previous_version"] == 0
    assert res["current_version"] == LATEST_SCHEMA_VERSION
    assert res["backup_path"] is not None
    assert (tmp_path / "backups").is_dir()
    assert len(list_auto_backups(eng)) == 1
    assert current_schema_version(eng) == LATEST_SCHEMA_VERSION
    assert [m["version"] for m in get_applied_migrations(eng)] == list(range(1, LATEST_SCHEMA_VERSION + 1))

    # Data preserved
    with eng.connect() as c:
        assert c.exec_driver_sql("SELECT name FROM projects WHERE id = 1").scalar_one() == "Alpha"

    # Re-running is idempotent and does not take another backup
    res2 = run_migrations(eng, Base.metadata)
    assert res2["applied"] == []
    assert res2["backup_path"] is None
    assert len(list_auto_backups(eng)) == 1

    # Adding a future migration runs only the new version and creates a new pre-migration backup
    next_ver = LATEST_SCHEMA_VERSION + 1
    def _vnext(e):
        with e.begin() as conn:
            conn.exec_driver_sql("CREATE TABLE custom_future_flag (id INTEGER PRIMARY KEY, val TEXT)")
            conn.exec_driver_sql("INSERT INTO custom_future_flag VALUES (1, 'ok')")

    from app.core.migrations import MIGRATIONS
    res3 = run_migrations(eng, Base.metadata, migrations=tuple(MIGRATIONS) + (Migration(next_ver, "add_future_flag", _vnext),))
    assert res3["applied"] == [f"v{next_ver}:add_future_flag"]
    assert res3["current_version"] == next_ver
    assert len(list_auto_backups(eng)) == 2


def test_forward_schema_version_guard_blocks_older_code(tmp_path):
    import pytest
    from app.core.database import Base
    from app.core.migrations import LATEST_SCHEMA_VERSION, SchemaVersionError, run_migrations

    path = tmp_path / "future.db"
    con = sqlite3.connect(path)
    con.executescript(f"""
        CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations VALUES ({LATEST_SCHEMA_VERSION + 5}, 'future_feature', '2027-01-01T00:00:00Z');
    """)
    con.close()
    eng = create_engine(f"sqlite:///{path}")

    with pytest.raises(SchemaVersionError, match="newer than this app"):
        run_migrations(eng, Base.metadata)


def test_failed_migration_raises_with_backup_and_restore_works(tmp_path):
    import pytest
    from app.core.database import Base
    from app.core.migrations import (
        MIGRATIONS,
        Migration,
        MigrationError,
        current_schema_version,
        restore_sqlite,
        run_migrations,
    )

    path = tmp_path / "app.db"
    eng = create_engine(f"sqlite:///{path}")
    run_migrations(eng, Base.metadata)
    with eng.begin() as c:
        c.exec_driver_sql("INSERT INTO settings (key, value) VALUES ('keep', 'original')")

    def _boom(e):
        with e.begin() as conn:
            conn.exec_driver_sql("DELETE FROM settings")
            raise RuntimeError("simulated crash")

    with pytest.raises(MigrationError, match="Pre-migration backup saved at") as exc:
        run_migrations(eng, Base.metadata, migrations=tuple(MIGRATIONS) + (Migration(99, "boom", _boom),))

    # Transaction rolled back AND version 99 was not recorded
    from app.core.migrations import LATEST_SCHEMA_VERSION
    assert current_schema_version(eng) == LATEST_SCHEMA_VERSION
    with eng.connect() as c:
        assert c.exec_driver_sql("SELECT value FROM settings WHERE key = 'keep'").all() == [("original",)]

    # Verify restore_sqlite rejects corrupt files and restores valid backups cleanly
    bad = tmp_path / "corrupt.db"
    bad.write_bytes(b"not a sqlite db at all")
    with pytest.raises(Exception):
        restore_sqlite(str(bad), str(path))

    backup_file = str(exc.value).split("Pre-migration backup saved at: ")[1].strip()
    # Mutate live DB, then restore from backup
    with eng.begin() as c:
        c.exec_driver_sql("UPDATE settings SET value = 'mutated' WHERE key = 'keep'")
    eng.dispose()
    pre = restore_sqlite(backup_file, str(path))
    assert pre and (tmp_path / "backups").is_dir()
    eng2 = create_engine(f"sqlite:///{path}")
    with eng2.connect() as c:
        assert c.exec_driver_sql("SELECT value FROM settings WHERE key = 'keep'").all() == [("original",)]


def test_health_and_system_status_endpoints(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok"
    assert h["schema_version"] == h["latest_schema_version"]
    assert h["up_to_date"] is True

    s = client.get("/api/backup/system-status").json()
    assert s["integrity_ok"] is True
    assert s["up_to_date"] is True
    assert len(s["applied_migrations"]) >= 3
