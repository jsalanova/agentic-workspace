# Upgrading Agentic Workspace

Agentic Workspace is designed to be updated safely across multiple macOS and Linux machines using a single command:

```bash
./host/update.sh
```

## Standard update workflow

1. **Preview changes first (optional dry-run):**
   ```bash
   ./host/update.sh --check
   ```
   Shows incoming commits, highlights any database migrations, `.env.example` additions, Docker/bridge rebuilds, and prints new `UPGRADING.md` notes without modifying your machine.

2. **Apply the update safely:**
   ```bash
   ./host/update.sh
   ```
   What happens automatically:
   - **Pre-flight**: verifies your git working tree is clean (use `--stash` if you have local edits).
   - **Hot pre-update snapshot**: creates a verified, transactionally consistent SQLite copy (`workspace.db` + SHA256) and a portable library backup (`library.zip`) in `~/aw-backups/updates/<timestamp>-<commit>/` (keeps the last 10 snapshots; override with `AW_BACKUP_DIR`).
   - **Fast-forward pull**: runs `git pull --ff-only` so updates never create surprise merge commits.
   - **`.env` drift check**: alerts you if new keys were added to `.env.example` without touching your `.env`.
   - **Smart rebuild & restart**: rebuilds Docker only when `backend/`, `frontend/`, `Dockerfile`, or `docker-compose.yml` changed; updates `host/.venv` or `host/ui` only when their manifests changed; restarts the host terminal bridge service (`launchd` on macOS / `systemd --user` on Linux) while preserving active `tmux` agent sessions.
   - **Schema migrations & health verification**: backend automatically takes an internal pre-migration backup (`/data/backups/pre-migration-*.db`), runs numbered migrations in `schema_migrations`, verifies integrity, and waits for `/api/health`.

3. **Check system status anytime:**
   ```bash
   ./host/update.sh status
   ```

## Rollback

If an update introduces an issue or fails health checks, roll back both code **and** the SQLite database in one command:

```bash
# Roll back to the most recent pre-update snapshot
./host/update.sh rollback

# Or specify an exact snapshot folder
./host/update.sh rollback ~/aw-backups/updates/20261229-235500-fb80c1a
```

Before replacing `/data/workspace.db`, rollback verifies `PRAGMA integrity_check` on the snapshot and saves the current DB into `/data/backups/pre-restore-*.db`.

## Multi-machine setup & syncing your library

- **Code, prompts, and CLI (`git`)**: synced automatically with `./host/update.sh`.
- **`.env`**: machine-local (gitignored) because `WORKSPACE_REPOS_HOST` may differ between macOS (`/Users/.../Dev`) and Linux (`/home/.../Dev`).
- **Skills, global guides, and templates**: stored in SQLite (`data/workspace.db`). Sync them across machines via a cloud folder (iCloud Drive, Google Drive, Dropbox, Syncthing):
  ```bash
  # On Machine A (after editing skills/guides/templates)
  AW_BACKUP_DIR="$HOME/Dropbox/aw-backups" ./host/backup.sh export --keep 10

  # On Machine B
  ./host/backup.sh import "$HOME/Dropbox/aw-backups/aw-backup-<latest>.zip"
  # (pass --skip to only add missing items without overwriting local edits)
  ```
- **Full database transfer**: you can also download a consistent live `.db` snapshot from **Tools → Backup & Updates → Full DB snapshot** (or `docker compose exec -T workspace python -m app.core.migrations backup - > workspace.db`).

## Writing future schema migrations (for contributors)

1. Append a new `Migration(version=N+1, name="...", fn=...)` to `MIGRATIONS` in `backend/app/core/migrations.py`. Never reorder or renumber already-shipped migrations.
2. Set `disable_fk=True` if the migration rebuilds tables in SQLite (`ALTER TABLE ... RENAME`).
3. Add a brief entry under **Release & Migration Notes** below so `./host/update.sh --check` surfaces it to users on other machines.
4. Note that opening a newer database with older app code is blocked automatically (`SchemaVersionError`) to prevent corruption.

---

## Release & Migration Notes

### Schema v4 — Autonomous Multi-Agent Autopilot & Per-Role/Per-Task Profiles
- Adds `autopilot_runs` and `agent_handoffs` tables, `tasks.agent_overrides` (per-task CLI/account/model overrides), and `subtasks.approved_by` (tracks human vs Reviewer agent slice approval).
- Extends `Tools → Agent modes` with per-role Copilot account selection and adds the opt-in `⚡ Autopilot` orchestrator in `host/terminal_bridge.py` + `aw verdict` / `aw handoffs`.
- Automatic pre-migration backup runs before upgrading from `v3 -> v4` (no manual action required).

### Schema v3 — Versioned migrations & safe multi-machine updater
- Introduces `schema_migrations` tracking table, automatic pre-migration SQLite hot backups in `/data/backups/`, forward-version protection (`SchemaVersionError`), and `./host/update.sh` (with `--check`, `status`, and `rollback`).
- Fully backward-compatible with all existing Phase 0–2 SQLite databases (no manual action required).
