#!/usr/bin/env bash
# Cross-platform host terminal bridge service manager (macOS launchd + Linux systemd --user).
#   host/service.sh install | uninstall | restart | status | logs
# Keeps the host bridge running on 127.0.0.1:8765 across logins and reboots.
set -euo pipefail

HOST_DIR="$(cd "$(dirname "$0")" && pwd)"
OS="$(uname -s)"

if [ "$OS" = "Darwin" ]; then
  exec "$HOST_DIR/launchagent.sh" "$@"
fi

if [ "$OS" != "Linux" ]; then
  echo "host/service.sh: unsupported OS '$OS' (expected Darwin or Linux). Run ./host/run.sh directly." >&2
  exit 1
fi

if ! command -v systemctl >/dev/null 2>&1; then
  echo "host/service.sh: systemctl not found. Start the bridge manually with ./host/run.sh." >&2
  exit 1
fi

UNIT_NAME="agentic-workspace-bridge.service"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_FILE="$UNIT_DIR/$UNIT_NAME"

ensure_venv() {
  if [ ! -x "$HOST_DIR/.venv/bin/python" ]; then
    python3 -m venv "$HOST_DIR/.venv"
  fi
  "$HOST_DIR/.venv/bin/pip" install -q -r "$HOST_DIR/requirements.txt"
}

case "${1:-}" in
  install)
    ensure_venv
    mkdir -p "$UNIT_DIR"
    cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Agentic Workspace Host Terminal Bridge (localhost:8765)
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$HOST_DIR
Environment=PATH=$PATH
ExecStart=$HOST_DIR/.venv/bin/python $HOST_DIR/terminal_bridge.py
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now "$UNIT_NAME"
    echo "Installed and started $UNIT_NAME ($UNIT_FILE)."
    echo "Tip: run 'loginctl enable-linger $USER' if you also want it active before login."
    ;;
  uninstall)
    systemctl --user disable --now "$UNIT_NAME" 2>/dev/null || true
    rm -f "$UNIT_FILE"
    systemctl --user daemon-reload
    echo "Uninstalled $UNIT_NAME."
    ;;
  restart)
    systemctl --user restart "$UNIT_NAME"
    echo "Restarted $UNIT_NAME."
    ;;
  status)
    if systemctl --user is-active --quiet "$UNIT_NAME"; then
      systemctl --user --no-pager -l status "$UNIT_NAME" | sed -n '1,12p'
    elif [ -f "$UNIT_FILE" ]; then
      echo "$UNIT_NAME is installed but not active."
      systemctl --user --no-pager -l status "$UNIT_NAME" | sed -n '1,12p' || true
    else
      echo "Not installed."
    fi
    code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:8765/health" || true)
    [ "$code" = "200" ] && echo "bridge responds on :8765" || echo "bridge not responding on :8765 yet"
    ;;
  logs)
    journalctl --user -u "$UNIT_NAME" -n 50 -f
    ;;
  *)
    sed -n '2,4p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
