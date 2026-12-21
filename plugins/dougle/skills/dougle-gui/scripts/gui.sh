#!/usr/bin/env bash
# Starts, stops and reports the local Dougle GUI that ships in this skill's assets.
# The GUI needs only the Python standard library (3.12+), so it runs straight from the plugin folder.
#
#   gui.sh check                    list each dependency as ok / missing / not_logged_in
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

# The Claude CLI the GUI will run skills with: --claude-bin when given, else PATH, else the usual install places
# (a skill may run with a PATH that lacks them).
claude_bin() {
  local given="" next=0 arg candidate
  for arg in "$@"; do
    if [[ "$next" == 1 ]]; then given="$arg"; next=0; fi
    [[ "$arg" == "--claude-bin" ]] && next=1
    [[ "$arg" == --claude-bin=* ]] && given="${arg#--claude-bin=}"
  done
  for candidate in ${given:+"$given"} claude "$HOME/.claude/local/claude" "$HOME/.local/bin/claude" /opt/homebrew/bin/claude /usr/local/bin/claude; do
    if [[ "$candidate" == */* ]]; then [[ -x "$candidate" ]] && { echo "$candidate"; return 0; }
    elif command -v "$candidate" >/dev/null 2>&1; then command -v "$candidate"; return 0; fi
    [[ -n "$given" ]] && return 1
  done
  return 1
}

gui_agent() {
  local agent="${DOUGLE_GUI_AGENT:-}" home="$HOME/.dougle-gui" next="" arg python
  for arg in "$@"; do
    case "$next" in
      agent) agent="$arg"; next=""; continue ;;
      home) home="$arg"; next=""; continue ;;
    esac
    case "$arg" in
      --agent) next=agent ;;
      --home) next=home ;;
      --agent=*) agent="${arg#--agent=}" ;;
      --home=*) home="${arg#--home=}" ;;
    esac
  done
  if [[ -z "$agent" && -r "$home/agent-settings.json" ]] && python="$(python_bin)"; then
    agent="$(PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$assets" "$python" -c '
import sys
from pathlib import Path
from dougle_gui.agent_settings import load
print(load(Path(sys.argv[1]))[0] or "")
' "$home/agent-settings.json")"
  fi
  echo "${agent:-claude}"
}

codex_bin() {
  local given="" next=0 arg candidate
  for arg in "$@"; do
    if [[ "$next" == 1 ]]; then given="$arg"; next=0; fi
    [[ "$arg" == "--codex-bin" ]] && next=1
    [[ "$arg" == --codex-bin=* ]] && given="${arg#--codex-bin=}"
  done
  for candidate in ${given:+"$given"} codex "$HOME/.local/bin/codex" /opt/homebrew/bin/codex /usr/local/bin/codex; do
    if [[ "$candidate" == */* ]]; then [[ -x "$candidate" ]] && { echo "$candidate"; return 0; }
    elif command -v "$candidate" >/dev/null 2>&1; then command -v "$candidate"; return 0; fi
    [[ -n "$given" ]] && return 1
  done
  return 1
}

agent_bin() {
  case "$1" in
    claude) shift; claude_bin "$@" ;;
    codex) shift; codex_bin "$@" ;;
    *) return 1 ;;
  esac
}

# The Slack bot runner of the same plugin is used by the bot controls on the Slack screen.
bot_runner() {
  local runner="$here/../dougle-bot/scripts/bot.sh"
  [[ -x "$runner" ]] || return 1
  echo "$(cd "$(dirname "$runner")" && pwd)/bot.sh"
}

# ok=slack_bot | not_configured=slack_bot | missing=slack_bot, from the bot's own status JSON (no Slack call).
slack_bot_state() {
  local runner python
  runner="$(bot_runner)" && python="$(python_bin)" || { echo "missing=slack_bot"; return 0; }
  "$runner" status 2>/dev/null | "$python" -c '
import json, sys
try:
    s = json.load(sys.stdin)
except ValueError:
    s = {}
if not s or s.get("runtime_installed") is False:
    print("missing=slack_bot")
elif s.get("configured") is False:
    print("not_configured=slack_bot")
else:
    print("ok=slack_bot")' || echo "missing=slack_bot"
}

# ok=slack_mcp | not_logged_in=slack_mcp | missing=slack_mcp: the Slack connector of the Claude CLI the GUI runs.
slack_mcp_state() {
  local claude out
  claude="$(claude_bin "$@")" || { echo "missing=slack_mcp"; return 0; }
  out="$("$claude" mcp get "claude.ai Slack" 2>/dev/null || true)"
  if grep -q "Connected" <<<"$out"; then echo "ok=slack_mcp"
  elif grep -q "Status:" <<<"$out"; then echo "not_logged_in=slack_mcp"
  else echo "missing=slack_mcp"; fi
}

# Optional tools: the GUI starts without them, and each missing one is reported with what it disables.
optional_notes() {
  if ! command -v gh >/dev/null 2>&1; then
    echo "note=gh_missing: GitHub CLI(gh)가 없어 가져오기·공유와 새 버전 확인이 동작하지 않습니다. 설치: brew install gh"
  elif ! gh auth status >/dev/null 2>&1; then
    echo "note=gh_not_logged_in: gh 로그인이 안 돼 있어 가져오기·공유와 새 버전 확인이 동작하지 않습니다. 로그인: gh auth login"
  fi
}

# Every dependency on its own line, required ones first, so the skill can walk the user through what is missing:
#   ok=<name> <detail> | missing=<name> | not_logged_in=<name>
# Exits 1 when a required one (python, claude) is missing.
check() {
  local failed=0 python agent agent_name
  agent_name="$(gui_agent "$@")"
  if [[ "$(uname -s)" == Darwin ]]; then
    if command -v brew >/dev/null 2>&1; then echo "ok=brew $(command -v brew)"; else echo "missing=brew"; fi
  fi
  if python="$(python_bin)"; then
    echo "ok=python $("$python" -c 'import platform; print(platform.python_version())') $python"
  else
    echo "missing=python"; failed=1
  fi
  if agent="$(agent_bin "$agent_name" "$@")"; then echo "ok=$agent_name $agent"; else echo "missing=$agent_name"; failed=1; fi
  if [[ "$agent_name" == codex ]]; then
    if agent="$(claude_bin "$@")"; then echo "ok=claude $agent"; else echo "missing=claude"; fi
  fi
  if ! command -v gh >/dev/null 2>&1; then echo "missing=gh"
  elif ! gh auth status >/dev/null 2>&1; then echo "not_logged_in=gh"
  else echo "ok=gh $(command -v gh)"; fi
  slack_bot_state
  slack_mcp_state "$@"
  return "$failed"
}

address() {
  grep -a "✦ dougle GUI: " "$log" 2>/dev/null | tail -1 | sed 's/.*✦ dougle GUI: //'
}

# The phone address of a GUI started with --tailscale, or why it has none: the last GUI line, printed right after the
# local address.
tailnet_note() {
  local line
  line="$(grep -a "✦ dougle GUI" "$log" 2>/dev/null | tail -1 || true)"
  case "$line" in
    *"✦ dougle GUI (Tailscale): "*) echo "tailscale_url=${line#*✦ dougle GUI (Tailscale): }" ;;
    *"✦ dougle GUI (Tailscale 없음): "*) echo "note=Tailscale 을 쓸 수 없어 휴대폰 주소 없이 이 PC 에서만 열었습니다 (${line#*✦ dougle GUI (Tailscale 없음): })." ;;
  esac
  return 0
}

start() {
  mkdir -p "$state"
  if pid="$(running_pid)"; then
    echo "status=running pid=$pid url=$(address)"
    tailnet_note
    optional_notes
    return 0
  fi
  local python
  if ! python="$(python_bin)"; then
    echo "error=python_missing: Python 3.12 이상이 필요합니다. python3 --version 으로 확인해 주세요." >&2
    return 1
  fi
  local agent_name arg
  agent_name="$(gui_agent "$@")"
  if ! agent_bin "$agent_name" "$@" >/dev/null; then
    echo "error=${agent_name}_missing: ${agent_name} CLI 를 찾지 못했습니다. 설치 후 다시 시작해 주세요." >&2
    return 1
  fi
  local open_browser=1 args=() claude_given=0 codex_given=0 bot_given=0 runner claude codex
  for arg in "$@"; do
    [[ "$arg" == "--no-browser" ]] && open_browser=0
    [[ "$arg" == --claude-bin || "$arg" == --claude-bin=* ]] && claude_given=1
    [[ "$arg" == --codex-bin || "$arg" == --codex-bin=* ]] && codex_given=1
    [[ "$arg" == --bot-bin* ]] && bot_given=1
    args+=("$arg")
  done
  if [[ "$codex_given" == 0 ]] && codex="$(codex_bin "$@")"; then args+=(--codex-bin "$codex"); fi
  if [[ "$claude_given" == 0 ]] && claude="$(claude_bin "$@")"; then args+=(--claude-bin "$claude"); fi
  if [[ "$bot_given" == 0 ]] && runner="$(bot_runner)"; then args+=(--bot-bin "$runner"); fi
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
  tailnet_note
  optional_notes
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
    tailnet_note
  else
    echo "status=stopped"
  fi
}

command="${1:-status}"
[[ $# -gt 0 ]] && shift
case "$command" in
  start) start "$@" ;;
  check) check "$@" ;;
  stop) stop ;;
  status) status ;;
  *) echo "usage: gui.sh check|start [options]|status|stop" >&2; exit 2 ;;
esac
