#!/usr/bin/env bash
# Starts the terminal bridge on the host (creates the venv the first time).
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
# Stops a previous bridge (if any) so restarting always works.
old=$(lsof -ti tcp:8765 -sTCP:LISTEN 2>/dev/null || true)
[ -n "$old" ] && kill $old && sleep 1
exec .venv/bin/python terminal_bridge.py
