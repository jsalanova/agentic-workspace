#!/usr/bin/env bash
# Starts the terminal bridge on the host (creates the venv the first time).
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
# Stops a previous bridge (if any) so restarting always works on macOS and Linux.
old=""
if command -v lsof >/dev/null 2>&1; then
  old=$(lsof -ti tcp:8765 -sTCP:LISTEN 2>/dev/null || true)
elif command -v fuser >/dev/null 2>&1; then
  old=$(fuser 8765/tcp 2>/dev/null || true)
fi
if [ -n "$old" ]; then
  kill $old 2>/dev/null || true
  sleep 1
fi
exec .venv/bin/python terminal_bridge.py
