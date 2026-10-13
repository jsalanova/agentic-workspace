#!/usr/bin/env bash
# Arranca el puente de terminal en el host (crea el venv la primera vez).
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
# Cierra un puente anterior (si lo hay) para que reiniciar siempre funcione.
old=$(lsof -ti tcp:8765 -sTCP:LISTEN 2>/dev/null || true)
[ -n "$old" ] && kill $old && sleep 1
exec .venv/bin/python terminal_bridge.py
