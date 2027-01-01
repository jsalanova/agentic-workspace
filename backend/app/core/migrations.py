"""Versioned SQLite schema migration runner with automatic hot backups and safety guards.

Design goals:
- Zero extra dependencies (uses SQLAlchemy + stdlib sqlite3).
- Safe across machines: tracks applied versions in `schema_migrations`, refuses to open a
  database created by a *newer* app version, and takes a consistent SQLite hot backup
  (`sqlite3.Connection.backup`) before running any pending migration on an existing database.
- CLI-operable from `host/update.sh` via `python -m app.core.migrations <status|backup|restore|verify|upgrade>`.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
from typing import Callable, List, Optional, Sequence

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.pool import StaticPool

MAX_AUTO_BACKUPS = 10


class SchemaVersionError(RuntimeError):
    """Raised when the database schema is newer than the running application code."""


class MigrationError(RuntimeError):
    """Raised when a schema migration fails (after automatic rollback)."""


@dataclass(frozen=True)
class Migration:
    version: int
    name: str
    fn: Callable[[Engine], None]
    # True when the migration performs table rebuilds that require foreign_keys=OFF during the swap.
    disable_fk: bool = False


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _sqlite_path(eng: Engine) -> Optional[str]:
    path = eng.url.database
    if not path or path == ":memory:":
        return None
    return path


def backup_dir_for(eng: Engine) -> Optional[str]:
    path = _sqlite_path(eng)
    if not path:
        return None
    return os.path.join(os.path.dirname(os.path.abspath(path)), "backups")


def hot_backup_sqlite(src_path: str, dest_path: str) -> str:
    """Create a transactionally consistent copy of a live SQLite database using the online backup API."""
    if not os.path.isfile(src_path):
        raise FileNotFoundError(f"SQLite database not found: {src_path}")
    dest_dir = os.path.dirname(os.path.abspath(dest_path))
    if dest_dir:
        os.makedirs(dest_dir, exist_ok=True)
    tmp_path = dest_path + ".tmp"
    src = sqlite3.connect(src_path)
    dst = sqlite3.connect(tmp_path)
    try:
        src.backup(dst)
        dst.commit()
    finally:
        dst.close()
        src.close()
    os.replace(tmp_path, dest_path)
    return dest_path


def prune_auto_backups(bdir: str, keep: int = MAX_AUTO_BACKUPS) -> None:
    if not os.path.isdir(bdir):
        return
    files = sorted(
        (
            os.path.join(bdir, f)
            for f in os.listdir(bdir)
            if f.startswith("pre-migration-") and f.endswith(".db")
        ),
        key=lambda p: os.path.getmtime(p),
        reverse=True,
    )
    for stale in files[keep:]:
        try:
            os.remove(stale)
        except OSError:
            pass


def list_auto_backups(eng: Engine) -> List[dict]:
    bdir = backup_dir_for(eng)
    if not bdir or not os.path.isdir(bdir):
        return []
    items = []
    for name in sorted(os.listdir(bdir), reverse=True):
        if not name.endswith(".db"):
            continue
        full = os.path.join(bdir, name)
        if not os.path.isfile(full):
            continue
        st = os.stat(full)
        items.append({
            "name": name,
            "size_bytes": st.st_size,
            "created_at": datetime.fromtimestamp(st.st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        })
    return items


def check_integrity(eng: Engine) -> tuple[bool, str]:
    with eng.connect() as conn:
        rows = conn.execute(text("PRAGMA integrity_check")).all()
    msgs = [str(r[0]) for r in rows]
    ok = msgs == ["ok"]
    return ok, "; ".join(msgs)


def restore_sqlite(src_backup: str, target_db: str) -> str:
    """Verify integrity of `src_backup`, preserve a `.pre-restore` copy of `target_db`, and replace atomically."""
    if not os.path.isfile(src_backup):
        raise FileNotFoundError(f"Backup file not found: {src_backup}")
    # Verify the candidate backup before touching target_db
    con = sqlite3.connect(src_backup)
    try:
        res = [r[0] for r in con.execute("PRAGMA integrity_check").fetchall()]
        if res != ["ok"]:
            raise RuntimeError(f"Backup failed integrity_check: {'; '.join(map(str, res))}")
    finally:
        con.close()

    ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    pre_copy = ""
    if os.path.isfile(target_db):
        bdir = os.path.join(os.path.dirname(os.path.abspath(target_db)), "backups")
        os.makedirs(bdir, exist_ok=True)
        pre_copy = os.path.join(bdir, f"pre-restore-{ts}.db")
        hot_backup_sqlite(target_db, pre_copy)

    hot_backup_sqlite(src_backup, target_db)
    # Remove any leftover WAL/SHM sidecar files from the replaced database so SQLite opens cleanly.
    for suffix in ("-wal", "-shm"):
        sidecar = target_db + suffix
        if os.path.exists(sidecar):
            try:
                os.remove(sidecar)
            except OSError:
                pass
    return pre_copy


# ---------- Legacy / structural migration steps ----------

def _rename_phases():
    # Order matters: the old task becomes subtask first, then the old epic becomes task.
    return [lambda n: re.sub(r"(?<!sub)task", "subtask", n), lambda n: n.replace("epic", "task")]


def migrate_epic_naming(eng: Engine) -> bool:
    """Epic -> Task and Task -> Subtask: renames tables and columns of a database created before the rename.

    A copy of the sqlite file is kept next to it (`.pre-rename`). Returns True when it migrated something."""
    insp = inspect(eng)
    if not insp.has_table("epics") or insp.has_table("subtasks"):
        return False  # fresh or already migrated (`epics` is also the initiatives' epic table now)
    path = _sqlite_path(eng)
    if path and os.path.isfile(path) and not os.path.exists(path + ".pre-rename"):
        shutil.copy2(path, path + ".pre-rename")
    with eng.begin() as conn:
        for rename in _rename_phases():
            tables = [r[0] for r in conn.execute(
                text("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
            )]
            for t in tables:
                for col in [r[1] for r in conn.execute(text(f'PRAGMA table_info("{t}")'))]:
                    if rename(col) != col:
                        conn.execute(text(f'ALTER TABLE "{t}" RENAME COLUMN "{col}" TO "{rename(col)}"'))
            for t in tables:
                if rename(t) != t:
                    conn.execute(text(f'ALTER TABLE "{t}" RENAME TO "{rename(t)}"'))
        # index names carry the old words: drop the stale ones, the models recreate them below
        for (name,) in conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'ix_%'")
        ).all():
            conn.execute(text(f'DROP INDEX "{name}"'))
    return True


def migrate_mode_settings_cli(eng: Engine) -> bool:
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


def _default_sql_clause(col) -> str:
    """Return a safe SQLite DEFAULT clause for simple scalar column defaults when adding a column.

    SQLite `ALTER TABLE ADD COLUMN` rejects non-constant expressions (like `now()`), so only
    literal scalar defaults (bool, int, float, str) are emitted.
    """
    if col.default is not None and getattr(col.default, "is_scalar", False):
        val = col.default.arg
        if isinstance(val, bool):
            return f" DEFAULT {1 if val else 0}"
        if isinstance(val, (int, float)):
            return f" DEFAULT {val}"
        if isinstance(val, str):
            escaped = val.replace("'", "''")
            return f" DEFAULT '{escaped}'"
    return ""


def sync_schema_additive(eng: Engine, metadata) -> List[str]:
    """Create missing tables, add missing columns, and create missing indexes idempotently."""
    metadata.create_all(eng)
    added: List[str] = []
    insp = inspect(eng)
    with eng.begin() as conn:
        for table in metadata.sorted_tables:
            existing = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name not in existing:
                    ctype = col.type.compile(eng.dialect)
                    default_clause = _default_sql_clause(col)
                    conn.execute(
                        text(f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {ctype}{default_clause}')
                    )
                    added.append(f"{table.name}.{col.name}")
    for table in metadata.sorted_tables:
        for index in table.indexes:
            index.create(eng, checkfirst=True)
    return added


def _m0001_epic_naming(eng: Engine) -> None:
    migrate_epic_naming(eng)


def _m0002_mode_settings_cli(eng: Engine) -> None:
    migrate_mode_settings_cli(eng)


def _m0003_versioned_schema_baseline(eng: Engine) -> None:
    """Establishes the versioned schema baseline (Phase 0-2 tables, worktrees, routing, templates)."""
    from app.core.database import Base
    sync_schema_additive(eng, Base.metadata)


def _m0004_autopilot_and_role_profiles(eng: Engine) -> None:
    """Adds autopilot_runs, agent_handoffs, tasks.agent_overrides, and subtasks.approved_by."""
    from app.core.database import Base
    sync_schema_additive(eng, Base.metadata)


# Ordered list of all schema migrations. NEVER reorder or renumber already-shipped entries.
# To add a new migration, append Migration(version=N+1, name="short_description", fn=...).
MIGRATIONS: Sequence[Migration] = (
    Migration(1, "epic_to_task_naming", _m0001_epic_naming, disable_fk=True),
    Migration(2, "mode_settings_cli_pk", _m0002_mode_settings_cli, disable_fk=True),
    Migration(3, "versioned_schema_baseline", _m0003_versioned_schema_baseline, disable_fk=False),
    Migration(4, "autopilot_and_role_profiles", _m0004_autopilot_and_role_profiles, disable_fk=False),
)

LATEST_SCHEMA_VERSION = MIGRATIONS[-1].version


# ---------- Registry helpers ----------

def _ensure_migrations_table(eng: Engine) -> None:
    with eng.begin() as conn:
        conn.execute(text(
            "CREATE TABLE IF NOT EXISTS schema_migrations ("
            "version INTEGER PRIMARY KEY, "
            "name VARCHAR(120) NOT NULL, "
            "applied_at VARCHAR(32) NOT NULL)"
        ))


def get_applied_migrations(eng: Engine) -> List[dict]:
    insp = inspect(eng)
    if not insp.has_table("schema_migrations"):
        return []
    with eng.connect() as conn:
        rows = conn.execute(
            text("SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC")
        ).all()
    return [{"version": int(r[0]), "name": r[1], "applied_at": r[2]} for r in rows]


def current_schema_version(eng: Engine) -> int:
    applied = get_applied_migrations(eng)
    return applied[-1]["version"] if applied else 0


def _has_existing_app_tables(eng: Engine) -> bool:
    insp = inspect(eng)
    names = {t for t in insp.get_table_names() if t != "schema_migrations" and not t.startswith("sqlite_")}
    return bool(names)


def _check_legacy_schema(eng: Engine) -> None:
    insp = inspect(eng)
    if insp.has_table("epics") or insp.has_table("subtasks"):
        return
    if insp.has_table("tasks") and "project_id" in {c["name"] for c in insp.get_columns("tasks")}:
        raise RuntimeError(
            "Database uses the old Project->Task schema (before epics/repos). "
            "Reset it: `docker compose down -v` (or delete the sqlite file)."
        )


def run_migrations(
    eng: Engine,
    metadata,
    migrations: Sequence[Migration] = MIGRATIONS,
) -> dict:
    """Apply all pending migrations safely with automatic pre-migration backup and version guard.

    Returns a summary dict: {previous_version, current_version, applied, backup_path}.
    """
    _check_legacy_schema(eng)
    latest = migrations[-1].version if migrations else 0
    is_existing_db = _has_existing_app_tables(eng)
    applied = get_applied_migrations(eng)
    applied_versions = {m["version"] for m in applied}
    current = max(applied_versions) if applied_versions else 0

    if current > latest:
        raise SchemaVersionError(
            f"Database schema is at version v{current}, which is newer than this app (supports up to v{latest}). "
            "Update your code with `./host/update.sh` (or `git pull`) before starting."
        )

    pending = [m for m in migrations if m.version not in applied_versions]
    backup_path: Optional[str] = None

    if pending and is_existing_db:
        src = _sqlite_path(eng)
        bdir = backup_dir_for(eng)
        if src and bdir and os.path.isfile(src):
            ts = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
            backup_path = os.path.join(bdir, f"pre-migration-{ts}-v{current}.db")
            hot_backup_sqlite(src, backup_path)
            prune_auto_backups(bdir)

    _ensure_migrations_table(eng)

    newly_applied: List[str] = []
    for m in pending:
        tmp_eng: Optional[Engine] = None
        try:
            target_eng = eng
            if m.disable_fk:
                if isinstance(eng.pool, StaticPool):
                    with eng.connect() as raw:
                        raw.exec_driver_sql("PRAGMA foreign_keys=OFF")
                else:
                    tmp_eng = create_engine(eng.url, connect_args={"check_same_thread": False})
                    target_eng = tmp_eng
            m.fn(target_eng)
            if tmp_eng is not None:
                tmp_eng.dispose()
                tmp_eng = None
            elif m.disable_fk and isinstance(eng.pool, StaticPool):
                with eng.connect() as raw:
                    raw.exec_driver_sql("PRAGMA foreign_keys=ON")
            with eng.begin() as conn:
                conn.execute(
                    text("INSERT INTO schema_migrations (version, name, applied_at) VALUES (:v, :n, :ts)"),
                    {"v": m.version, "n": m.name, "ts": _utc_now_iso()},
                )
            newly_applied.append(f"v{m.version}:{m.name}")
        except Exception as exc:
            if tmp_eng is not None:
                tmp_eng.dispose()
            elif m.disable_fk and isinstance(eng.pool, StaticPool):
                try:
                    with eng.connect() as raw:
                        raw.exec_driver_sql("PRAGMA foreign_keys=ON")
                except Exception:
                    pass
            hint = f" Pre-migration backup saved at: {backup_path}" if backup_path else ""
            raise MigrationError(f"Migration v{m.version} ({m.name}) failed: {exc}.{hint}") from exc

    # Always ensure any newly-added columns/tables/indexes in SQLAlchemy models are synced idempotently.
    sync_schema_additive(eng, metadata)

    return {
        "previous_version": current,
        "current_version": max([current] + [m.version for m in pending]),
        "latest_version": latest,
        "applied": newly_applied,
        "backup_path": backup_path,
    }


def system_status(eng: Engine) -> dict:
    applied = get_applied_migrations(eng)
    cur = applied[-1]["version"] if applied else 0
    ok, integrity_msg = check_integrity(eng)
    path = _sqlite_path(eng)
    size_bytes = os.path.getsize(path) if (path and os.path.isfile(path)) else 0
    return {
        "schema_version": cur,
        "latest_schema_version": LATEST_SCHEMA_VERSION,
        "up_to_date": cur == LATEST_SCHEMA_VERSION,
        "applied_migrations": applied,
        "integrity_ok": ok,
        "integrity_detail": integrity_msg,
        "db_size_bytes": size_bytes,
        "auto_backups": list_auto_backups(eng),
    }


# ---------- CLI (`python -m app.core.migrations ...`) ----------

def _cli(argv: Optional[List[str]] = None) -> int:
    from app.core.database import engine, init_db

    parser = argparse.ArgumentParser(prog="python -m app.core.migrations", description="Agentic Workspace DB migrations & backup CLI")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status", help="Show schema version, applied migrations, integrity, and auto-backups as JSON")
    sub.add_parser("upgrade", help="Run pending migrations safely (creates a pre-migration backup first)")
    sub.add_parser("verify", help="Run SQLite integrity_check and foreign_key_check")
    p_bak = sub.add_parser("backup", help="Write a consistent hot SQLite backup to DEST (or stdout with '-')")
    p_bak.add_argument("dest", help="Destination file path inside container, or '-' for raw bytes on stdout")
    p_res = sub.add_parser("restore", help="Verify and restore a SQLite backup file into the active database")
    p_res.add_argument("src", help="Path to backup .db file to restore")

    args = parser.parse_args(argv)
    path = _sqlite_path(engine)

    if args.cmd == "status":
        print(json.dumps(system_status(engine), indent=2))
        return 0

    if args.cmd == "upgrade":
        result = init_db()
        print(json.dumps(result, indent=2))
        return 0

    if args.cmd == "verify":
        ok, msg = check_integrity(engine)
        with engine.connect() as conn:
            fk_issues = conn.execute(text("PRAGMA foreign_key_check")).all()
        out = {"integrity_ok": ok, "integrity_detail": msg, "foreign_key_issues": len(fk_issues)}
        print(json.dumps(out, indent=2))
        return 0 if (ok and not fk_issues) else 1

    if args.cmd == "backup":
        if not path:
            print("Cannot backup an in-memory database.", file=sys.stderr)
            return 1
        if args.dest == "-":
            with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tf:
                tmp = tf.name
            try:
                hot_backup_sqlite(path, tmp)
                with open(tmp, "rb") as f:
                    shutil.copyfileobj(f, sys.stdout.buffer)
            finally:
                if os.path.exists(tmp):
                    os.remove(tmp)
            return 0
        out = hot_backup_sqlite(path, args.dest)
        print(out)
        return 0

    if args.cmd == "restore":
        if not path:
            print("Cannot restore into an in-memory database.", file=sys.stderr)
            return 1
        pre = restore_sqlite(args.src, path)
        print(json.dumps({"restored_from": args.src, "target": path, "previous_saved_at": pre}))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(_cli())
