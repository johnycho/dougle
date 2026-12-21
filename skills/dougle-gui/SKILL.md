---
name: dougle-gui
description: 'Start, check or stop the optional local Dougle browser GUI that ships with this plugin: browse knowledge and the magazine published on Confluence, and run ask, connect, fetch, publish and cleanup (remove) from a browser page on this PC. Checks Python 3.12+, the selected Claude or Codex CLI, the optional GitHub CLI and, for Slack features, the Dougle Slack bot and Claude Slack connector first, and walks the user through setting up what is missing, one step at a time. The GUI only starts the same Dougle skills; it never edits knowledge itself.'
---

# Dougle GUI

Use respectful Korean 존댓말 for all guidance and failures. Keep it short.

The GUI code is in `assets/dougle_gui` and is started by the bundled `scripts/gui.sh`. Run the script by its absolute path, resolved from this installed skill, never the current project. Do not copy the code elsewhere or install it with pip.

## Actions

- **Start (default when no action is given):** first run `scripts/gui.sh check` (see Dependencies). Start only when the selected agent CLI is present: run `scripts/gui.sh start --tailscale`. The default agent is Claude; Codex can be selected with `--agent codex` (and `--codex-bin <path>` when needed). Codex app-server routes command approvals from its execution rules and follow-up questions to the GUI. The Share flow uses Claude's existing preparation and confirmation permissions. Manual Slack answer composition and delivery use Claude and the existing personal Slack connector with either selected agent. It starts the GUI in the background, opens the browser and prints `status=started url=...`. When it is already running it prints `status=running url=...`; give that address and do not start another one. Always pass `--tailscale`; pass other GUI options after it only when the user asks for them (for example `--allow-tool mcp__claude_ai_Atlassian`, `--token`, `--port 8766`). Give a `tailscale_url=...` line as the address for the user's phone, and relay any `note=` line it prints after the address (such as Tailscale being unavailable, when the GUI opens on this PC only).
- **The phone address (`--tailscale`):** the GUI still listens on `127.0.0.1` only; it turns on Tailscale Serve so `/dougle` on this PC's tailnet name at port 80 forwards to it, prints `tailscale_url=...` (`https://my-pc.<tailnet>.ts.net/dougle/` when the tailnet has HTTPS certificates turned on, otherwise `http://my-pc/dougle/`; with HTTPS on, the plain-HTTP addresses redirect to it) and turns Serve off again when it stops. Any device in the user's tailnet can open it without a token unless `--token` is also given. Without Tailscale (not installed, off, or Serve refused) the GUI starts on this PC only and `start` prints a `note=` with the reason. A GUI started without `--tailscale` has no phone address until it is stopped and started again; `start` does not change a running one.
- **Status:** run `scripts/gui.sh status` and report running or stopped with the address.
- **Stop:** run `scripts/gui.sh stop`. Say that a skill run going on in the GUI stops with it.

Report the address as a link. If 8765 is taken, the GUI picks another port and the printed address shows it.

## Dependencies

`scripts/gui.sh check` prints one line per dependency: `ok=<name> <detail>`, `missing=<name>` or `not_logged_in=<name>`, and exits 1 when a required one is missing.

| name | needed for | required |
|---|---|---|
| `python` | running the GUI (3.12 or newer) | yes |
| `claude` or `codex` | ask, connect, fetch and remove; choose with `--agent` (default `claude`) | yes, selected CLI |
| `claude` when Codex is selected | sharing, Slack answer composition and delivery through the existing personal connector | for those features |
| `gh` | fetch and publish, private GitHub sources, the new-version check | no — the GUI starts without it |
| `slack_bot` | the Slack screen (start/stop/setup of dougle-bot) | for the separate Slack bot management screen |
| `slack_mcp` | the Slack connector of the Claude CLI: reading the monitored inquiry channel (dougle-schedule) and Slack threads the bot reads while answering | required for Slack features; the GUI starts without it |
| `brew` (macOS) | only as the installer for the others | no |

When anything is missing, do not start the GUI. Show the user the full list first (what is ok, what is missing, what each missing one disables), then go through the missing ones **one at a time** in the order `brew` (only when another missing one would be installed with it) → `python` → selected CLI (`claude` or `codex`) → `gh`:

1. Say in one line what it is for and what will not work without it.
2. Show the install command for this OS from the table below and ask whether to run it now. Run it only after the user agrees; otherwise tell them they can run it themselves by typing `! <command>`. Commands that open a browser or ask for a password or login (Homebrew's installer, `claude` login, `gh auth login`) are run by the user with `!`, because they need an interactive terminal.
3. Run `scripts/gui.sh check` again. Move to the next one only when this one shows `ok`; if it still fails, show the command's last error lines and stop there.

For the optional `gh`, ask whether to set it up now or skip it; when skipped, start the GUI and say that fetch, publish and the new-version check will not work until it is set up.

Sending answers to Slack and inquiry-channel monitoring need only `slack_mcp`; the Slack bot screen needs `slack_bot`. Check which Slack features the user wants before guiding setup. For answer delivery, use their existing personal Slack connector. Set up the Slack bot only when the user asks to use the separate Slack bot management features.
- `slack_bot` `missing` or `not_configured`: set it up with `/dougle:dougle-bot` (it prepares the runtime, guides the Slack app tokens into the Keychain from a real terminal and registers channels). The GUI never takes tokens. The GUI finds the bot of the same plugin by itself.
- `slack_mcp` `missing` or `not_logged_in`: connect Slack in the Claude CLI with `/mcp` (the claude.ai Slack connector) and finish its login; the user runs it.

| name | macOS | Linux |
|---|---|---|
| `brew` | `/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"` (user runs it; see https://brew.sh) | — |
| `python` | `brew install python@3.13` | the distribution package (`python3.12` or newer), or https://www.python.org/downloads/ |
| `claude` | follow https://code.claude.com/docs/en/setup, then sign in by running `claude` once | same |
| `codex` | follow https://developers.openai.com/codex/cli/ and sign in with `codex` | same |
| `gh` (missing) | `brew install gh` | https://github.com/cli/cli#installation |
| `gh` (not_logged_in) | `gh auth login` (user runs it) | same |

A selected CLI found outside PATH counts as ok; `start` passes it to the GUI. Select Codex with `--agent codex`; use `--codex-bin <path>` when its executable is outside the standard locations. Never change shell profiles, PATH or aliases to fix a dependency.

## Failures

- `error=python_missing` or `error=<agent>_missing` from `start`: run `scripts/gui.sh check` and follow Dependencies.
- `error=start_failed` or `error=start_timeout`: show the last log lines the script printed and the log path (`~/.dougle-gui/gui.log`). Do not dump the whole log.

## Updates

The GUI runs from the plugin's install folder. Its sidebar checks the marketplace for a newer plugin version every minute. Updating there updates the plugin (all Dougle skills) and restarts the GUI on the new folder; skills use the new version from their next run. After a `claude plugin update` in a terminal, the sidebar offers a GUI restart instead. Once the GUI starts from an install folder, it removes the plugin's other version folders in the cache, keeping one that a running process (such as the Slack bot) still uses; a Claude session opened before the update may then fail to read a Dougle skill until it is restarted.

## Boundaries

The GUI listens on `127.0.0.1` only. With `--tailscale`, Tailscale Serve forwards this PC's tailnet name to it (inside the tailnet, never the LAN or the internet). Each skill run applies that skill's rules. Codex app-server uses the GUI's workspace and configured knowledge store under workspace-write, with shell networking and sandbox escalation disabled. GUI approval cards authorize one command at a time; automatic approval does not answer them. The GUI question MCP exposes only the question tool to Codex. Share runs use Claude's existing tool restrictions. Manual Slack answer delivery runs the existing personal Claude Slack connector in a fresh session with the reviewed text and saved targets. The hook binds each target's body, recipient, thread and tool call. The GUI records success only from the matching connector receipt. The magazine screen only reads: it lists the child pages of the configured Confluence parent page and shows each issue's attached HTML under a sandbox content policy, with the API token read from the macOS Keychain (the user saves it in a terminal; the GUI never asks for it). Knowledge stays in `~/.dougle/`; GUI settings and run history stay in `~/.dougle-gui/`.


## 로컬 3qna 자동화

같은 PC에서 직접 호출하는 `POST /api/qna`는 요청에 지정된 Codex 또는 Claude로 조사와 질문자용 Slack 정리를 마친 뒤 저장된 ‘내 DM’ 한 곳에만 전송합니다. GUI가 신뢰하는 어댑터는 `DOUGLE_SELF_DM_COMMAND` 또는 환경변수가 없을 때 GUI 설정 폴더의 `self-dm-command`에 절대경로 한 줄로 지정합니다. 세부 계약은 README.md를 참고하세요. 전송 결과가 불확실하면 다시 보내지 마세요.
