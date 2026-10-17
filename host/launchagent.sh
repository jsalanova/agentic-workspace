#!/usr/bin/env bash
# Runs the terminal bridge as a macOS LaunchAgent: starts at login and restarts if it dies.
#   host/launchagent.sh install | uninstall | restart | status | logs
# While it is installed, do not run host/run.sh by hand (it would kill the managed bridge); use `restart` instead.
set -euo pipefail
LABEL="com.agentic-workspace.bridge"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/agentic-workspace-bridge.log"
HOST_DIR="$(cd "$(dirname "$0")" && pwd)"
DOMAIN="gui/$(id -u)"

case "${1:-}" in
  install)
    mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
    # launchd starts with a minimal PATH: keep the current one so tmux, git and the agent CLIs are found.
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$HOST_DIR/run.sh</string></array>
  <key>WorkingDirectory</key><string>$HOST_DIR</string>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$PATH</string>
    <key>HOME</key><string>$HOME</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "Installed. Logs: $LOG"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "Uninstalled."
    ;;
  restart)
    launchctl kickstart -k "$DOMAIN/$LABEL"
    ;;
  status)
    if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
      launchctl print "$DOMAIN/$LABEL" | grep -E "state =|pid =|last exit code" || true
      code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:8765/" || true)
      [ "$code" != "000" ] && echo "bridge responds on :8765" || echo "bridge not responding on :8765 yet"
    else
      echo "Not installed."
    fi
    ;;
  logs)
    tail -n 50 -f "$LOG"
    ;;
  *)
    sed -n '2,4p' "$0" | sed 's/^# \{0,1\}//'; exit 1
    ;;
esac
