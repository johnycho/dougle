---
name: dougle-gui
description: 'Start, check or stop the optional local Dougle browser GUI that ships with this plugin: browse knowledge and run ask, connect, fetch and publish from a browser page on this PC. Runs from the installed plugin folder with Python 3.12+ and the Claude CLI; the GUI only starts the same Dougle skills, it never edits knowledge itself.'
---

# Dougle GUI

Use respectful Korean 존댓말 for all guidance and failures. Keep it short.

The GUI code is in `assets/dougle_gui` and is started by the bundled `scripts/gui.sh`. Run the script by its absolute path, resolved from this installed skill, never the current project. Do not copy the code elsewhere or install it with pip.

## Actions

- **Start (default when no action is given):** run `scripts/gui.sh start`. It starts the GUI in the background, opens the browser and prints `status=started url=...`. When it is already running it prints `status=running url=...`; give that address and do not start another one. Pass GUI options after `start` only when the user asks for them (for example `--allow-tool mcp__claude_ai_Atlassian`, `--token`, `--port 8766`).
- **Status:** run `scripts/gui.sh status` and report running or stopped with the address.
- **Stop:** run `scripts/gui.sh stop`. Say that a skill run going on in the GUI stops with it.

Report the address as a link. If 8765 is taken, the GUI picks another port and the printed address shows it.

## Failures

- `error=python_missing`: Python 3.12 or newer is needed. Suggest checking `python3 --version`; do not install Python yourself.
- `error=start_failed` or `error=start_timeout`: show the last log lines the script printed and the log path (`~/.dougle-gui/gui.log`). Do not dump the whole log.
- A warning that the Claude CLI was not found means runs will fail; suggest `--claude-bin <path>`.

## Updates

The GUI runs from the plugin's install folder. Its sidebar checks the marketplace for a newer plugin version every minute. Updating there updates the plugin (all Dougle skills) and restarts the GUI on the new folder; skills use the new version from their next run. After a `claude plugin update` in a terminal, the sidebar offers a GUI restart instead.

## Boundaries

The GUI listens on `127.0.0.1` only. Each button starts the matching Dougle skill through the local Claude CLI, so that skill's rules (read-only sources, evidence records, merge and sensitive-data checks) apply unchanged. Knowledge stays in `~/.dougle/`; GUI settings and run history stay in `~/.dougle-gui/`.
