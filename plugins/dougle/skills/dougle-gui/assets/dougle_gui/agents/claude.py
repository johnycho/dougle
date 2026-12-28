"""Claude Code implementation of the Dougle GUI agent contract."""

from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path

from .base import AgentEvent, AgentRun

BIGQUERY_READ = "mcp__claude_ai_Google_Cloud_BigQuery__execute_sql_readonly"
TOOLBOX_READ = "mcp__bigquery-toolbox__execute_sql"


def readonly_toolbox():
    """Only trust an explicit prebuilt stdio configuration, never infer policy from a shell script."""
    try:
        config = Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home()) / ".claude.json"
        server = json.loads(config.read_text(encoding="utf-8"))["mcpServers"]["bigquery-toolbox"]
        command = server["command"]
        args = server["args"]
        env = server["env"]
        if (server.get("type", "stdio") != "stdio" or set(server) - {"type", "command", "args", "env"}
                or not isinstance(command, str) or Path(command).name != "toolbox"
                or args not in (["--prebuilt", "bigquery", "--stdio"],
                                ["--prebuilt", "bigquery", "--stdio", "--disable-version-check"])
                or not isinstance(env, dict) or env.get("BIGQUERY_WRITE_MODE") != "blocked"
                or set(env) - {"BIGQUERY_WRITE_MODE", "BIGQUERY_PROJECT"}):
            return None
        return server
    except (OSError, KeyError, TypeError, ValueError, RecursionError):
        return None


class ClaudeLimit:
    """Track only the main CLI turn. Never inspect prompts, tool output, stderr or assistant prose."""

    def __init__(self):
        self.assistant_error = None
        self.failed = False
        self.results = 0

    def observe(self, event: AgentEvent) -> None:
        data = event.data
        if data.get("parent_tool_use_id"):
            return
        if event.kind in ("assistant", "user"):
            self.assistant_error = data.get("error") if event.kind == "assistant" else None
            self.failed = False
        elif event.kind == "result":
            self.results += 1
            self.failed = False
            if (self.results != 1 or data.get("is_error") is not True
                    or data.get("subtype") not in ("success", "error_during_execution")):
                return
            error = data.get("error") or self.assistant_error
            if isinstance(error, dict):
                error = error.get("type")
            if error:
                self.failed = error in ("rate_limit", "rate_limit_error", "usage_limit")
                return
            # Older CLI versions put their own limit notice in the terminal error result.
            text = data.get("result")
            if not text and isinstance(data.get("errors"), list) and len(data["errors"]) == 1:
                text = data["errors"][0]
            if not isinstance(text, str):
                return
            if text.startswith("API Error: 429 "):
                try:
                    payload = json.loads(text.removeprefix("API Error: 429 "))
                except (ValueError, RecursionError):
                    return
                details = payload.get("error") if isinstance(payload, dict) else None
                self.failed = isinstance(details, dict) and details.get("type") == "rate_limit_error"
                return
            self.failed = bool(re.fullmatch(
                r"(?:You've hit your (?:session |weekly )?limit|Claude AI usage limit reached|"
                r"Claude usage limit reached)(?:[.!]|[ ·—-]+resets? [^\n]+)?",
                text.strip(), re.I))


class ClaudeAdapter:
    name = "claude"

    def __init__(self, binary: str = "claude"):
        self.binary = binary

    def executable(self) -> str | None:
        if "/" in self.binary:
            path = Path(self.binary).expanduser()
            return str(path) if path.is_file() and os.access(path, os.X_OK) else None
        return shutil.which(self.binary)

    def start(self, prompt: str, *, session: str | None, workdir: str, env: dict[str, str],
              settings: dict) -> AgentRun:
        binary = self.executable()
        if binary is None:
            raise FileNotFoundError(self.binary)
        argv = [binary, "-p", prompt, "--output-format", "stream-json", "--verbose",
                "--allowedTools", ",".join(settings["allowed"]),
                "--append-system-prompt", settings["system_prompt"]]
        if settings.get("delivery"):
            argv += ["--tools", "ToolSearch", "--no-session-persistence", "--permission-mode", "default"]
        if settings.get("mcp_config") is not None:
            argv += ["--mcp-config", json.dumps(settings["mcp_config"]),
                     "--permission-prompt-tool", settings["permission_tool"]]
        if settings.get("blocked"):
            argv += ["--disallowedTools", ",".join(settings["blocked"])]
        if settings.get("hooks") or settings.get("ask"):
            config = {"hooks": settings.get("hooks")} if settings.get("hooks") else {}
            if settings.get("ask"):
                config["permissions"] = {"ask": settings["ask"]}
            argv += ["--settings", json.dumps(config)]
        if session:
            argv += ["--resume", session]
        if model := settings.get("model"):
            argv += ["--model", model]
        argv.extend(settings.get("extra_args", ()))
        return AgentRun(argv, env)

    def parse_event(self, line: str) -> list[AgentEvent]:
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            return [AgentEvent("log", {"text": line[:500]})] if line.strip() else []
        if not isinstance(data, dict):
            return []
        return [AgentEvent(data.get("type", "unknown"), data)]

    def resume_session(self, event: AgentEvent) -> str | None:
        data = event.data
        return data.get("session_id") if event.kind == "system" and data.get("subtype") == "init" else None

    def result(self, event: AgentEvent) -> dict | None:
        if event.kind != "result":
            return None
        data = event.data
        return {"ok": not data.get("is_error") and data.get("subtype") == "success",
                "text": data.get("result") or "", "session": data.get("session_id"),
                "cost": data.get("total_cost_usd"), "turns": data.get("num_turns"),
                "denials": data.get("permission_denials") or []}
