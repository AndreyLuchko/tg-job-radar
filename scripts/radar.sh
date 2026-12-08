#!/bin/bash
# Manual start/stop of the radar through launchd. Works with macOS bash 3.2.
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

LABEL="com.tg-job-radar"
DOMAIN="gui/$(id -u)"
PLIST="$PROJECT_DIR/dist/com.tg-job-radar.plist"
LOG="$PROJECT_DIR/logs/radar.log"

is_loaded() {
  launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1
}

# Sets STATE and PID from launchctl (PID is empty when there is no process).
read_state() {
  local info
  info="$(launchctl print "$DOMAIN/$LABEL" 2>/dev/null || true)"
  STATE="$(echo "$info" | awk '/^[[:space:]]*state = /{print $3; exit}')"
  PID="$(echo "$info" | awk '/^[[:space:]]*pid = /{print $3; exit}')"
}

print_state() {
  read_state
  echo "state: ${STATE:-unknown}"
  if [ -n "$PID" ]; then echo "pid: $PID"; fi
}

find_node24() {
  if command -v node >/dev/null 2>&1 && [[ "$(node -v)" == v24.* ]]; then
    command -v node
    return 0
  fi
  local found
  # Sort numerically by minor.patch so v24.12 beats v24.9.
  found="$(ls -d "$HOME"/.nvm/versions/node/v24.*/bin/node 2>/dev/null | sort -t. -k2,2n -k3,3n | tail -1 || true)"
  if [ -n "$found" ]; then
    echo "$found"
    return 0
  fi
  return 1
}

cmd_start() {
  if is_loaded; then
    echo "Radar is already running."
    print_state
    exit 0
  fi

  local others
  others="$(pgrep -f "$PROJECT_DIR/(dist/main\.js|node_modules/.*tsx.*src/main\.ts)|tsx src/main\.ts|node dist/main\.js" || true)"
  if [ -n "$others" ]; then
    echo "WARNING: another radar process is running outside launchd (pid: $(echo "$others" | tr '\n' ' '))."
    echo "Two copies would fight over the bot's updates."
    echo "Stop it first, then run start again."
    exit 1
  fi

  local NODE
  if ! NODE="$(find_node24)"; then
    echo "ERROR: Node 24 not found (checked PATH and ~/.nvm/versions/node/v24.*)."
    echo "Install it with: nvm install 24"
    exit 1
  fi
  echo "Using node: $NODE"

  echo "Building..."
  "$NODE" node_modules/typescript/bin/tsc -p tsconfig.build.json
  "$NODE" node_modules/tsx/dist/cli.mjs scripts/render-plist.ts --node "$NODE"

  mkdir -p logs
  launchctl bootstrap "$DOMAIN" "$PLIST"
  sleep 3
  read_state
  if [ "$STATE" != "running" ] || [ -z "$PID" ]; then
    echo "WARNING: the radar did not stay up (state: ${STATE:-unknown})."
    echo "It may be crash-looping, e.g. macOS denied access to ~/Desktop or the config is broken."
    echo "Last log lines:"
    if [ -f "$LOG" ]; then tail -n 10 "$LOG"; else echo "(no log yet)"; fi
    echo "Run 'radar.sh stop', then check logs/radar.log."
    exit 1
  fi
  echo "Radar started."
  print_state
  echo "Last log lines:"
  if [ -f "$LOG" ]; then tail -n 10 "$LOG"; else echo "(no log yet)"; fi
}

cmd_stop() {
  if is_loaded; then
    launchctl bootout "$DOMAIN/$LABEL"
    echo "Radar stopped."
  else
    echo "Radar is not running."
  fi
}

cmd_status() {
  if is_loaded; then
    read_state
    if [ "$STATE" = "running" ] && [ -n "$PID" ]; then
      echo "Radar is running."
      echo "pid: $PID"
    else
      echo "Radar is loaded but not running (state: ${STATE:-unknown}). Likely crash-looping."
    fi
  else
    echo "Radar is not running."
  fi
  if [ -f "$LOG" ]; then
    echo "Last 20 log lines:"
    tail -n 20 "$LOG"
  fi
}

case "${1:-}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  status) cmd_status ;;
  *) echo "Usage: radar.sh start|stop|status"; exit 2 ;;
esac
