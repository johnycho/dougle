#!/usr/bin/env bash
# Starts, stops and reports the local Dougle GUI that ships in this skill's assets.
# The GUI needs only the Python standard library (3.12+), so it runs straight from the plugin folder.
#
#   gui.sh start [GUI options...]   start in the background (or report the running one) and open the browser
#   gui.sh status                   print whether it runs and its address
#   gui.sh stop                     stop it
#
# State lives in ~/.dougle-gui (DOUGLE_GUI_HOME): gui.pid and gui.log. The address is the last
# "✦ dougle GUI:" line the GUI printed to the log.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
assets="$here/assets"
state="${DOUGLE_GUI_HOME:-$HOME/.dougle-gui}"
pidfile="$state/gui.pid"
log="$state/gui.log"

python_bin() {
  local candidate
  for candidate in "${DOUGLE_GUI_PYTHON:-}" python3.14 python3.13 python3.12 python3; do
    [[ -n "$candidate" ]] && command -v "$candidate" >/dev/null 2>&1 || continue
    if "$candidate" -c 'import sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null; then
      command -v "$candidate"
      return 0
    fi
  done
  return 1
}

running_pid() {
  local pid
  pid="$(cat "$pidfile" 2>/dev/null || true)"
  if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null && ps -o command= -p "$pid" | grep -q "dougle_gui.main"; then
    echo "$pid"
    return 0
  fi
  return 1
}

address() {
  grep -a "✦ dougle GUI: " "$log" 2>/dev/null | tail -1 | sed 's/.*✦ dougle GUI: //'
}

start() {
  mkdir -p "$state"
  if pid="$(running_pid)"; then
    echo "status=running pid=$pid url=$(address)"
    return 0
  fi
  local python
  if ! python="$(python_bin)"; then
    echo "error=python_missing: Python 3.12 이상이 필요합니다. python3 --version 으로 확인해 주세요." >&2
    return 1
  fi
  local open_browser=1 args=()
  for arg in "$@"; do
    [[ "$arg" == "--no-browser" ]] && open_browser=0
    args+=("$arg")
  done
  local before
  before="$(grep -ac "✦ dougle GUI: " "$log" 2>/dev/null || true)"
  # The GUI opens no browser itself; this script opens it once the address is known.
  # Bytecode would be written into the plugin install folder, which the plugin manager owns.
  PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$assets" nohup "$python" -m dougle_gui.main --no-browser "${args[@]+"${args[@]}"}" >>"$log" 2>&1 </dev/null &
  echo $! >"$pidfile"
  local url="" i
  for i in $(seq 1 50); do
    if [[ "$(grep -ac "✦ dougle GUI: " "$log" 2>/dev/null || true)" -gt "${before:-0}" ]]; then
      url="$(address)"
      break
    fi
    if ! kill -0 "$(cat "$pidfile")" 2>/dev/null; then
      echo "error=start_failed: GUI 가 바로 종료됐습니다. 로그: $log" >&2
      tail -5 "$log" >&2 || true
      rm -f "$pidfile"
      return 1
    fi
    sleep 0.2
  done
  if [[ -z "$url" ]]; then
    echo "error=start_timeout: 10초 안에 주소를 받지 못했습니다. 로그: $log" >&2
    return 1
  fi
  echo "status=started pid=$(cat "$pidfile") url=$url"
  if [[ "$open_browser" == 1 ]]; then
    if command -v open >/dev/null 2>&1; then open "$url"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$url" >/dev/null 2>&1; fi
  fi
}

stop() {
  local pid
  if ! pid="$(running_pid)"; then
    rm -f "$pidfile"
    echo "status=stopped"
    return 0
  fi
  kill "$pid"
  for _ in $(seq 1 50); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  if kill -0 "$pid" 2>/dev/null; then
    echo "error=stop_timeout: pid $pid 가 5초 안에 끝나지 않았습니다." >&2
    return 1
  fi
  rm -f "$pidfile"
  echo "status=stopped"
}

status() {
  if pid="$(running_pid)"; then
    echo "status=running pid=$pid url=$(address)"
  else
    echo "status=stopped"
  fi
}

command="${1:-status}"
[[ $# -gt 0 ]] && shift
case "$command" in
  start) start "$@" ;;
  stop) stop ;;
  status) status ;;
  *) echo "usage: gui.sh start [options]|status|stop" >&2; exit 2 ;;
esac
