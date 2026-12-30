#!/usr/bin/env bash
# Safe, cross-platform updater (macOS + Linux) for Agentic Workspace.
#
# Usage:
#   host/update.sh                      Safe update: pre-flight -> backup -> pull -> rebuild -> verify
#   host/update.sh --check              Dry-run: inspect incoming commits, migrations & breaking notes
#   host/update.sh --yes                Non-interactive update (skip confirmation prompts)
#   host/update.sh --stash              Auto-stash dirty working tree before pulling
#   host/update.sh --force-build        Force Docker rebuild even if only host files changed
#   host/update.sh --no-backup          Skip pre-update DB/library snapshot (not recommended)
#   host/update.sh --no-bridge-restart  Do not restart the host bridge (used when triggered from the UI)
#   host/update.sh status               Show version, upstream drift, .env check, health & snapshots
#   host/update.sh rollback [snap_dir]  Roll back git commit + SQLite DB to a pre-update snapshot
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_DIR"

BACKUP_ROOT="${AW_BACKUP_DIR:-$HOME/aw-backups}/updates"
KEEP_SNAPSHOTS="${AW_KEEP_UPDATE_SNAPSHOTS:-10}"

# Load port from .env if present (without executing arbitrary code)
WORKSPACE_PORT="8000"
if [ -f "$REPO_DIR/.env" ]; then
  _p="$(grep -E '^[[:space:]]*WORKSPACE_PORT=' "$REPO_DIR/.env" | tail -n1 | cut -d= -f2- | tr -d '[:space:]"'\''')" || true
  [ -n "$_p" ] && WORKSPACE_PORT="$_p"
fi
API_URL="${WORKSPACE_API:-http://127.0.0.1:${WORKSPACE_PORT}}"
BRIDGE_URL="${WORKSPACE_BRIDGE_URL:-http://127.0.0.1:8765}"

# ---------- Formatting ----------
if [ -t 1 ]; then
  C_BOLD='\033[1m'; C_DIM='\033[2m'; C_RED='\033[31m'; C_GRN='\033[32m'; C_YLW='\033[33m'; C_CYN='\033[36m'; C_RST='\033[0m'
else
  C_BOLD=''; C_DIM=''; C_RED=''; C_GRN=''; C_YLW=''; C_CYN=''; C_RST=''
fi

info()  { printf "${C_CYN}==>${C_RST} ${C_BOLD}%s${C_RST}\n" "$*"; }
ok()    { printf "${C_GRN}  ✓${C_RST} %s\n" "$*"; }
warn()  { printf "${C_YLW}  !${C_RST} %s\n" "$*"; }
err()   { printf "${C_RED}  ✗${C_RST} %s\n" "$*" >&2; }
die()   { err "$*"; exit 1; }

usage() {
  sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

# ---------- Portable helpers (macOS Bash 3.2 + Linux) ----------
dc() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
  else
    die "Neither 'docker compose' nor 'docker-compose' was found in PATH."
  fi
}

sha256_file() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    python3 -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$1"
  fi
}

workspace_running() {
  dc ps --status running --services 2>/dev/null | grep -qx "workspace"
}

check_env_drift() {
  [ -f "$REPO_DIR/.env.example" ] || return 0
  if [ ! -f "$REPO_DIR/.env" ]; then
    warn ".env does not exist yet. Copy .env.example to .env and set WORKSPACE_REPOS_HOST."
    return 0
  fi
  python3 - "$REPO_DIR/.env.example" "$REPO_DIR/.env" <<'PY'
import re, sys

def keys(path):
    out = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if not s or s.startswith("#"):
                continue
            m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)=", s)
            if m:
                out.append(m.group(1))
    return out

ex = keys(sys.argv[1])
cur = set(keys(sys.argv[2]))
missing = [k for k in ex if k not in cur]
if missing:
    print("MISSING:" + ",".join(missing))
PY
}

snapshot_sqlite_db() {
  local dest="$1"
  local py_dump='
import os, shutil, sqlite3, sys, tempfile
src = "/data/workspace.db"
if not os.path.isfile(src):
    sys.exit(2)
fd, tmp = tempfile.mkstemp(suffix=".db")
os.close(fd)
try:
    c1 = sqlite3.connect(src)
    c2 = sqlite3.connect(tmp)
    try:
        c1.backup(c2)
        c2.commit()
    finally:
        c2.close()
        c1.close()
    with open(tmp, "rb") as f:
        shutil.copyfileobj(f, sys.stdout.buffer)
finally:
    if os.path.exists(tmp):
        os.remove(tmp)
'
  local rc=0
  if workspace_running; then
    dc exec -T workspace python -c "$py_dump" > "$dest" || rc=$?
  else
    dc run --rm --no-deps -T --entrypoint "" workspace python -c "$py_dump" > "$dest" || rc=$?
  fi
  if [ "$rc" -eq 2 ]; then
    rm -f "$dest"
    return 2  # fresh install without DB yet
  elif [ "$rc" -ne 0 ]; then
    rm -f "$dest"
    return "$rc"
  fi
  # Verify backup integrity on host if python3+sqlite3 is available
  python3 - "$dest" <<'PY'
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
try:
    res = [r[0] for r in con.execute("PRAGMA integrity_check").fetchall()]
    if res != ["ok"]:
        raise SystemExit("integrity_check failed: " + "; ".join(map(str, res)))
finally:
    con.close()
PY
}

restore_sqlite_db() {
  local src="$1"
  [ -f "$src" ] || die "Snapshot DB not found: $src"
  # Verify integrity before touching volume
  python3 - "$src" <<'PY'
import sqlite3, sys
con = sqlite3.connect(sys.argv[1])
try:
    res = [r[0] for r in con.execute("PRAGMA integrity_check").fetchall()]
    if res != ["ok"]:
        raise SystemExit("Snapshot failed integrity_check: " + "; ".join(map(str, res)))
finally:
    con.close()
PY
  local py_restore='
import datetime, os, shutil, sqlite3, sys, tempfile
target = "/data/workspace.db"
os.makedirs("/data/backups", exist_ok=True)
fd, tmp = tempfile.mkstemp(suffix=".db", dir="/data")
try:
    with os.fdopen(fd, "wb") as f:
        shutil.copyfileobj(sys.stdin.buffer, f)
    c = sqlite3.connect(tmp)
    try:
        res = [r[0] for r in c.execute("PRAGMA integrity_check").fetchall()]
        if res != ["ok"]:
            raise RuntimeError("integrity_check failed: " + "; ".join(map(str, res)))
    finally:
        c.close()
    if os.path.isfile(target):
        ts = datetime.datetime.utcnow().strftime("%Y%m%d-%H%M%S")
        pre = f"/data/backups/pre-restore-{ts}.db"
        c1, c2 = sqlite3.connect(target), sqlite3.connect(pre)
        try:
            c1.backup(c2)
            c2.commit()
        finally:
            c2.close()
            c1.close()
    os.replace(tmp, target)
    for suf in ("-wal", "-shm"):
        p = target + suf
        if os.path.exists(p):
            os.remove(p)
except Exception:
    if os.path.exists(tmp):
        os.remove(tmp)
    raise
'
  dc run --rm --no-deps -T --entrypoint "" workspace python -c "$py_restore" < "$src"
}

take_pre_update_snapshot() {
  local short_sha="$1"
  local ts
  ts="$(date +%Y%m%d-%H%M%S)"
  local snap_dir="$BACKUP_ROOT/${ts}-${short_sha}"
  mkdir -p "$snap_dir"

  git rev-parse HEAD > "$snap_dir/commit.txt"
  git rev-parse --abbrev-ref HEAD > "$snap_dir/branch.txt"

  local db_rc=0
  snapshot_sqlite_db "$snap_dir/workspace.db" || db_rc=$?
  if [ "$db_rc" -eq 0 ]; then
    sha256_file "$snap_dir/workspace.db" > "$snap_dir/workspace.db.sha256"
    local sz
    sz="$(wc -c < "$snap_dir/workspace.db" | tr -d ' ')"
    ok "SQLite hot snapshot saved (${sz} bytes, integrity verified)"
  elif [ "$db_rc" -eq 2 ]; then
    warn "No existing /data/workspace.db yet (fresh install)."
  else
    die "Could not snapshot SQLite database from Docker volume (exit $db_rc). Aborting update before pulling."
  fi

  # Also grab portable library zip (skills + guides + templates) if API is up
  if curl -fsS -m 5 -o "$snap_dir/library.zip" "$API_URL/api/backup/export" 2>/dev/null; then
    ok "Portable library snapshot saved (library.zip)"
  else
    rm -f "$snap_dir/library.zip"
  fi

  # Prune older update snapshots beyond KEEP_SNAPSHOTS (space-safe for iCloud/Drive paths)
  if [ -d "$BACKUP_ROOT" ]; then
    ls -1dt "$BACKUP_ROOT"/*/ 2>/dev/null | tail -n +"$((KEEP_SNAPSHOTS + 1))" | while IFS= read -r d; do
      [ -n "$d" ] && rm -rf "$d"
    done
  fi

  SNAP_DIR="$snap_dir"
}

wait_for_health() {
  local attempts="${1:-30}"
  local i=0
  while [ "$i" -lt "$attempts" ]; do
    local body
    if body="$(curl -fsS -m 3 "$API_URL/api/health" 2>/dev/null)"; then
      echo "$body"
      return 0
    fi
    sleep 2
    i=$((i + 1))
  done
  return 1
}

bridge_service_installed() {
  local os
  os="$(uname -s)"
  if [ "$os" = "Darwin" ]; then
    [ -f "$HOME/Library/LaunchAgents/com.agentic-workspace.bridge.plist" ]
  elif [ "$os" = "Linux" ]; then
    [ -f "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/agentic-workspace-bridge.service" ]
  else
    return 1
  fi
}

restart_host_bridge() {
  if bridge_service_installed; then
    info "Restarting host terminal bridge service (active tmux agent sessions survive)"
    "$SCRIPT_DIR/service.sh" restart
    sleep 1
    if curl -fsS -m 3 "$BRIDGE_URL/health" >/dev/null 2>&1; then
      ok "Host terminal bridge responding on $BRIDGE_URL"
    else
      warn "Bridge restarted, still coming up. Check: ./host/service.sh status"
    fi
  elif curl -fsS -m 2 "$BRIDGE_URL/health" >/dev/null 2>&1; then
    warn "Host bridge is running manually (not via service.sh). Restart it with ./host/run.sh (or install via ./host/service.sh install)."
  else
    warn "Host terminal bridge is not running. Start with ./host/service.sh install (auto-start) or ./host/run.sh."
  fi
}

inspect_diff_flags() {
  local range="$1"
  CHANGED_FILES="$(git diff --name-only "$range")"
  NEEDS_DOCKER_BUILD=0
  NEEDS_QDRANT_PULL=0
  NEEDS_HOST_VENV=0
  NEEDS_UI_NPM=0
  NEEDS_BRIDGE_RESTART=0
  HAS_MIGRATIONS=0
  HAS_ENV_CHANGES=0
  HAS_UPGRADING_NOTES=0

  echo "$CHANGED_FILES" | grep -qE '^(Dockerfile|docker-compose\.yml|backend/|frontend/)' && NEEDS_DOCKER_BUILD=1 || true
  echo "$CHANGED_FILES" | grep -qE '^docker-compose\.yml$' && NEEDS_QDRANT_PULL=1 || true
  echo "$CHANGED_FILES" | grep -qE '^host/requirements\.txt$' && NEEDS_HOST_VENV=1 || true
  echo "$CHANGED_FILES" | grep -qE '^host/ui/package(-lock)?\.json$' && NEEDS_UI_NPM=1 || true
  echo "$CHANGED_FILES" | grep -qE '^host/(terminal_bridge\.py|cli_adapters\.py|requirements\.txt|service\.sh|launchagent\.sh)$' && NEEDS_BRIDGE_RESTART=1 || true
  echo "$CHANGED_FILES" | grep -qE '^backend/app/core/(migrations|database)\.py$' && HAS_MIGRATIONS=1 || true
  echo "$CHANGED_FILES" | grep -qE '^\.env\.example$' && HAS_ENV_CHANGES=1 || true
  echo "$CHANGED_FILES" | grep -qE '^UPGRADING\.md$' && HAS_UPGRADING_NOTES=1 || true
}

# ---------- Subcommand: status ----------
cmd_status() {
  info "Agentic Workspace — Update & System Status"
  local branch sha
  branch="$(git rev-parse --abbrev-ref HEAD)"
  sha="$(git rev-parse --short HEAD)"
  echo "  Git branch : $branch ($sha)"
  if [ -n "$(git status --porcelain)" ]; then
    warn "Working tree has uncommitted changes"
  else
    ok "Working tree is clean"
  fi

  if git fetch --quiet origin 2>/dev/null; then
    local upstream
    upstream="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || echo "origin/$branch")"
    local behind ahead
    behind="$(git rev-list --count "HEAD..${upstream}" 2>/dev/null || echo "?")"
    ahead="$(git rev-list --count "${upstream}..HEAD" 2>/dev/null || echo "?")"
    if [ "$behind" = "0" ]; then
      ok "Up to date with $upstream (ahead: $ahead)"
    else
      warn "$behind incoming commit(s) available from $upstream (run ./host/update.sh --check)"
    fi
  else
    warn "Could not reach remote 'origin' (offline?)"
  fi

  local drift
  drift="$(check_env_drift)"
  if [[ "$drift" == MISSING:* ]]; then
    warn ".env is missing keys from .env.example: ${drift#MISSING:}"
  else
    ok ".env matches .env.example keys"
  fi

  local health
  if health="$(curl -fsS -m 3 "$API_URL/api/health" 2>/dev/null)"; then
    python3 - "$health" <<'PY'
import json, sys
d = json.loads(sys.argv[1])
sv = d.get("schema_version", "?")
lv = d.get("latest_schema_version", "?")
print(f"  ✓ Backend API : healthy (schema v{sv}/v{lv})")
PY
  else
    warn "Backend API not reachable at $API_URL"
  fi

  if curl -fsS -m 3 "$BRIDGE_URL/health" >/dev/null 2>&1; then
    ok "Host bridge : healthy ($BRIDGE_URL)"
  else
    warn "Host bridge not reachable at $BRIDGE_URL"
  fi

  if [ -d "$BACKUP_ROOT" ]; then
    local snaps
    snaps="$(ls -1dt "$BACKUP_ROOT"/*/ 2>/dev/null | head -n 5 || true)"
    if [ -n "$snaps" ]; then
      echo ""
      echo "  Recent pre-update snapshots ($BACKUP_ROOT):"
      echo "$snaps" | while read -r s; do
        [ -n "$s" ] && echo "    - $(basename "$s")"
      done
    fi
  fi
}

# ---------- Subcommand: rollback ----------
cmd_rollback() {
  local target_dir="${1:-}"
  if [ -z "$target_dir" ]; then
    target_dir="$(ls -1dt "$BACKUP_ROOT"/*/ 2>/dev/null | head -n 1 || true)"
    target_dir="${target_dir%/}"
  fi
  [ -n "$target_dir" ] && [ -d "$target_dir" ] || die "No snapshot directory found (checked $BACKUP_ROOT)."
  [ -f "$target_dir/commit.txt" ] || die "Invalid snapshot directory (missing commit.txt): $target_dir"

  local target_sha
  target_sha="$(tr -d '[:space:]' < "$target_dir/commit.txt")"
  if [ -n "$(git status --porcelain)" ]; then
    die "Working tree has uncommitted changes. Commit or stash them before rolling back."
  fi

  info "Rolling back Agentic Workspace using snapshot: $(basename "$target_dir")"
  echo "  Target commit : $target_sha"
  echo "  Target DB     : ${target_dir}/workspace.db"

  if [ "$AUTO_YES" != "1" ]; then
    printf "Proceed with rollback? [y/N] "
    read -r ans
    case "$ans" in y|Y|yes|YES) ;; *) die "Rollback cancelled." ;; esac
  fi

  info "Stopping workspace container"
  dc stop workspace || true

  if [ -f "$target_dir/workspace.db" ]; then
    info "Restoring SQLite database into Docker volume"
    restore_sqlite_db "$target_dir/workspace.db"
    ok "SQLite database restored (previous DB preserved inside /data/backups/)"
  else
    warn "Snapshot did not contain workspace.db; keeping current database."
  fi

  info "Resetting repository to $target_sha"
  git reset --hard "$target_sha"

  info "Rebuilding and starting Docker stack"
  dc up -d --build

  info "Verifying backend health"
  local health
  if health="$(wait_for_health 30)"; then
    ok "Backend healthy: $health"
  else
    err "Backend did not respond after rollback. Inspect: docker compose logs --tail=50 workspace"
    exit 1
  fi

  restart_host_bridge
  ok "Rollback complete!"
}

# ---------- Parse arguments ----------
CHECK_ONLY=0
AUTO_YES=0
AUTO_STASH=0
NO_BACKUP=0
FORCE_BUILD=0
SKIP_BRIDGE_RESTART=0
SUBCMD="update"
SUBCMD_ARG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --check|--dry-run)   CHECK_ONLY=1; shift ;;
    -y|--yes)            AUTO_YES=1; shift ;;
    --stash)             AUTO_STASH=1; shift ;;
    --no-backup)         NO_BACKUP=1; shift ;;
    --force-build)       FORCE_BUILD=1; shift ;;
    --no-bridge-restart) SKIP_BRIDGE_RESTART=1; shift ;;
    status)            SUBCMD="status"; shift ;;
    rollback)          SUBCMD="rollback"; shift; [ $# -gt 0 ] && [[ "$1" != -* ]] && { SUBCMD_ARG="$1"; shift; } ;;
    -h|--help)         usage 0 ;;
    *)                 die "Unknown argument: $1 (try --help)" ;;
  esac
done

case "$SUBCMD" in
  status)   cmd_status; exit 0 ;;
  rollback) cmd_rollback "$SUBCMD_ARG"; exit 0 ;;
esac

# ---------- Main safe update flow ----------
info "1/6 Pre-flight checks"
command -v git >/dev/null 2>&1 || die "git is required"
command -v docker >/dev/null 2>&1 || die "docker is required"
command -v python3 >/dev/null 2>&1 || die "python3 is required"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
[ "$BRANCH" != "HEAD" ] || die "Detached HEAD state. Check out a branch (e.g. 'git checkout main') first."

STASHED=0
if [ -n "$(git status --porcelain)" ]; then
  if [ "$CHECK_ONLY" = "1" ]; then
    warn "Working tree has local uncommitted changes (dry-run continuing)."
  elif [ "$AUTO_STASH" = "1" ]; then
    warn "Stashing local uncommitted changes before update..."
    git stash push -u -m "pre-update-$(date +%Y%m%d-%H%M%S)"
    STASHED=1
  else
    die "Working tree has uncommitted changes. Commit/stash them first, or re-run with --stash."
  fi
fi

OLD_SHA="$(git rev-parse HEAD)"
OLD_SHORT="$(git rev-parse --short HEAD)"

info "2/6 Fetching remote updates"
git fetch origin
UPSTREAM="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || echo "origin/$BRANCH")"
INCOMING="$(git rev-list --count "HEAD..${UPSTREAM}")"

if [ "$INCOMING" = "0" ] && [ "$FORCE_BUILD" != "1" ]; then
  ok "Already up to date on $BRANCH ($OLD_SHORT)."
  drift="$(check_env_drift)"
  if [[ "$drift" == MISSING:* ]]; then
    warn ".env is missing keys from .env.example: ${drift#MISSING:}"
  fi
  exit 0
fi

echo ""
printf "${C_BOLD}Incoming commits (%s):${C_RST}\n" "$INCOMING"
git log --oneline "HEAD..${UPSTREAM}" | sed 's/^/  /'
echo ""

inspect_diff_flags "HEAD..${UPSTREAM}"
[ "$FORCE_BUILD" = "1" ] && NEEDS_DOCKER_BUILD=1

echo "Planned actions:"
[ "$HAS_MIGRATIONS" = "1" ]       && warn "Database migrations detected (automatic hot backup will run before upgrade)"
[ "$HAS_ENV_CHANGES" = "1" ]      && warn ".env.example changed (will check your .env for missing variables)"
[ "$HAS_UPGRADING_NOTES" = "1" ]  && warn "UPGRADING.md was updated — review upgrade notes below"
[ "$NEEDS_DOCKER_BUILD" = "1" ]   && echo "  • Rebuild & restart Docker container (backend/frontend/Dockerfile changed)"
[ "$NEEDS_QDRANT_PULL" = "1" ]    && echo "  • Pull updated Qdrant image if version changed"
[ "$NEEDS_HOST_VENV" = "1" ]      && echo "  • Update host/.venv Python dependencies"
[ "$NEEDS_UI_NPM" = "1" ]         && echo "  • Update host/ui Node dependencies"
[ "$NEEDS_BRIDGE_RESTART" = "1" ] && echo "  • Restart host terminal bridge service"
if [ "$NEEDS_DOCKER_BUILD" = "0" ] && [ "$NEEDS_BRIDGE_RESTART" = "0" ] && [ "$NEEDS_HOST_VENV" = "0" ] && [ "$NEEDS_UI_NPM" = "0" ]; then
  echo "  • Lightweight update (prompts/CLI/docs only — no container rebuild required)"
fi

if [ "$HAS_UPGRADING_NOTES" = "1" ]; then
  echo ""
  printf "${C_YLW}--- Incoming UPGRADING.md changes ---${C_RST}\n"
  git diff "HEAD..${UPSTREAM}" -- UPGRADING.md | grep -E '^\+[^+]' | sed 's/^+/  /' | head -n 40 || true
  printf "${C_YLW}-------------------------------------${C_RST}\n"
fi

if [ "$CHECK_ONLY" = "1" ]; then
  echo ""
  ok "Dry-run complete. Run ./host/update.sh to apply."
  exit 0
fi

# Ask confirmation when migrations or UPGRADING.md notes are present (unless --yes)
if [ "$AUTO_YES" != "1" ] && { [ "$HAS_MIGRATIONS" = "1" ] || [ "$HAS_UPGRADING_NOTES" = "1" ] || [ "$HAS_ENV_CHANGES" = "1" ]; }; then
  echo ""
  printf "Apply update with automatic pre-update backup? [Y/n] "
  read -r ans
  case "$ans" in ""|y|Y|yes|YES) ;; *) die "Update cancelled." ;; esac
fi

SNAP_DIR=""
if [ "$NO_BACKUP" = "1" ]; then
  warn "3/6 Skipping pre-update snapshot (--no-backup)"
else
  info "3/6 Creating pre-update safety snapshot"
  take_pre_update_snapshot "$OLD_SHORT"
  ok "Snapshot folder: $SNAP_DIR"
fi

info "4/6 Pulling latest code (--ff-only)"
if ! git pull --ff-only; then
  die "Fast-forward pull failed (local branch diverged from $UPSTREAM). Resolve manually, then re-run."
fi
NEW_SHORT="$(git rev-parse --short HEAD)"
ok "Updated $OLD_SHORT -> $NEW_SHORT"

drift="$(check_env_drift)"
if [[ "$drift" == MISSING:* ]]; then
  warn "Your .env is missing new variable(s) from .env.example: ${drift#MISSING:}"
  warn "Review .env.example and add them if needed."
fi

info "5/6 Applying runtime updates"
if [ "$NEEDS_QDRANT_PULL" = "1" ]; then
  dc pull qdrant || true
fi

if [ "$NEEDS_DOCKER_BUILD" = "1" ] || ! workspace_running; then
  dc up -d --build
  ok "Docker stack rebuilt & started"
else
  ok "Docker rebuild not needed"
fi

if [ "$NEEDS_HOST_VENV" = "1" ]; then
  [ -x "$SCRIPT_DIR/.venv/bin/python" ] || python3 -m venv "$SCRIPT_DIR/.venv"
  "$SCRIPT_DIR/.venv/bin/pip" install -q -r "$SCRIPT_DIR/requirements.txt"
  ok "Updated host/.venv"
fi

if [ "$NEEDS_UI_NPM" = "1" ] && [ -d "$SCRIPT_DIR/ui" ] && command -v npm >/dev/null 2>&1; then
  (cd "$SCRIPT_DIR/ui" && npm install --no-audit --no-fund --silent)
  ok "Updated host/ui/node_modules"
fi

if [ "$NEEDS_BRIDGE_RESTART" = "1" ]; then
  if [ "$SKIP_BRIDGE_RESTART" = "1" ]; then
    ok "Host bridge restart deferred to caller"
  else
    restart_host_bridge
  fi
fi

info "6/6 Verifying health & database migrations"
if HEALTH_JSON="$(wait_for_health 30)"; then
  python3 - "$HEALTH_JSON" <<'PY'
import json, sys
d = json.loads(sys.argv[1])
sv = d.get("schema_version")
lv = d.get("latest_schema_version")
if sv is not None and lv is not None:
    print(f"  ✓ Backend healthy (schema v{sv}/v{lv}, up_to_date={d.get('up_to_date')})")
else:
    print("  ✓ Backend healthy")
PY
else
  err "Backend failed health check after update!"
  echo ""
  echo "Recent backend logs:"
  dc logs --tail=40 workspace || true
  echo ""
  if [ -n "$SNAP_DIR" ]; then
    err "To roll back safely (code + SQLite DB), run:"
    echo "  ./host/update.sh rollback \"$SNAP_DIR\""
  fi
  exit 1
fi

if curl -fsS -m 3 "$BRIDGE_URL/health" >/dev/null 2>&1; then
  ok "Host terminal bridge healthy ($BRIDGE_URL)"
else
  warn "Host terminal bridge is not responding on $BRIDGE_URL (run ./host/service.sh status)"
fi

if [ "$STASHED" = "1" ]; then
  warn "Remember: your uncommitted changes were stashed. Run 'git stash list' / 'git stash pop' when ready."
fi

echo ""
ok "Agentic Workspace updated safely ($OLD_SHORT -> $NEW_SHORT)."
if [ -n "$SNAP_DIR" ]; then
  printf "${C_DIM}  Rollback anytime: ./host/update.sh rollback \"%s\"${C_RST}\n" "$SNAP_DIR"
fi
