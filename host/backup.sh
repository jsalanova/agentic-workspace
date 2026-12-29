#!/usr/bin/env bash
# Backup/restore of the skills and global guides (they live only in the database, not in git).
#   host/backup.sh export [dir] [--keep N]   writes aw-backup-<date>.zip (default dir: $AW_BACKUP_DIR or ~/aw-backups)
#   host/backup.sh import <file.zip> [--skip]   restores; by default overwrites items with the same name/title
# Point the dir at a synced folder (Google Drive, iCloud...) to get an off-machine copy.
set -euo pipefail
API="${WORKSPACE_API:-http://127.0.0.1:8000}"

usage() { sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-1}"; }

cmd="${1:-}"; [ -n "$cmd" ] && shift || usage

case "$cmd" in
  export)
    dir="${AW_BACKUP_DIR:-$HOME/aw-backups}"; keep=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --keep) keep="${2:?--keep needs a number}"; shift 2 ;;
        -h|--help) usage 0 ;;
        *) dir="$1"; shift ;;
      esac
    done
    mkdir -p "$dir"
    out="$dir/aw-backup-$(date +%Y%m%d-%H%M%S).zip"
    hdr=$(mktemp); trap 'rm -f "$hdr"' EXIT
    curl -fsS -D "$hdr" -o "$out" "$API/api/backup/export" || { rm -f "$out"; echo "Backend not reachable at $API" >&2; exit 1; }
    skills=$(awk -F': ' 'tolower($1)=="x-aw-skills"{print $2+0}' "$hdr")
    guides=$(awk -F': ' 'tolower($1)=="x-aw-guides"{print $2+0}' "$hdr")
    templates=$(awk -F': ' 'tolower($1)=="x-aw-templates"{print $2+0}' "$hdr")
    echo "Saved $out ($skills skills, $guides guides, $templates templates)"
    if [ -n "$keep" ]; then
      ls -1t "$dir"/aw-backup-*.zip | tail -n +"$((keep + 1))" | while read -r old; do rm -f "$old"; echo "Removed old backup $old"; done
    fi
    ;;
  import)
    file="${1:-}"; [ -f "$file" ] || { echo "File not found: ${file:-<none>}" >&2; usage; }
    mode=overwrite; [ "${2:-}" = "--skip" ] && mode=skip
    curl -fsS -X POST -H 'Content-Type: application/zip' --data-binary "@$file" "$API/api/backup/import?mode=$mode" | python3 -m json.tool
    ;;
  -h|--help) usage 0 ;;
  *) usage ;;
esac
