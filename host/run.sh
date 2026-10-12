#!/usr/bin/env bash
# Arranca el puente de terminal en el host (crea el venv la primera vez).
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
exec .venv/bin/python terminal_bridge.py
