import copy
import json
import math
import os
import re
import tempfile
import tomllib
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .safety import BotError

DEFAULT_READERS = [
    "mcp__claude_ai_Google_Cloud_BigQuery__execute_sql_readonly",
    "mcp__claude_ai_Google_Cloud_BigQuery__get_table_info",
    "mcp__claude_ai_Google_Cloud_BigQuery__list_table_ids",
    "mcp__claude_ai_Google_Cloud_BigQuery__list_dataset_ids",
    "mcp__claude_ai_Google_Cloud_BigQuery__get_dataset_info",
    "mcp__claude_ai_Atlassian__getConfluencePage",
    "mcp__claude_ai_Atlassian__searchConfluenceUsingCql",
    "mcp__claude_ai_Slack__slack_read_thread",
    "mcp__claude_ai_Slack__slack_search_public",
]
BUILTINS = {"Skill", "Read", "Grep", "Glob", "WebFetch", "Edit", "Write"}
FORBIDDEN = re.compile(
    r"(?:send|post|schedule|reaction|delete|create|update|insert|execute_sql$|write)", re.I
)


def identifier(value, prefix):
    return isinstance(value, str) and bool(re.fullmatch(f"[{prefix}][A-Z0-9]{{2,30}}", value))


def channel_id(value):
    if identifier(value, "CG"):
        return value
    m = re.fullmatch(r"https://[a-zA-Z0-9.-]+\.slack\.com/archives/([CG][A-Z0-9]{2,30})/?", value)
    if m:
        return m[1]
    raise BotError("invalid_channel")


def private_dir(path):
    path = Path(path).expanduser()
    if path.is_symlink():
        raise BotError("unsafe_storage_path")
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.stat().st_uid != os.getuid():
        raise BotError("unsafe_storage_owner")
    path.chmod(0o700)
    return path.resolve()


@dataclass(frozen=True)
class SlackConfig:
    approver_user_id: str = ""
    allowed_channel_ids: list[str] = field(default_factory=list)
    workspace_id: str = ""
    ack_reaction: str = "dougle"
    thread_history_limit: int = 50
    require_approval: bool = False


@dataclass(frozen=True)
class EngineConfig:
    claude_bin: str = "claude"
    model: str = ""
    workdir: str = "~/.dougle-bot/engine"
    timeout_seconds: int | None = None
    max_turns: int | None = None
    max_budget_usd_per_call: float | None = None
    daily_budget_usd: float | None = None
    prompt_cache_ttl: str = ""
    effort: str = ""
    max_parallel: int = 4
    allowed_tools: list[str] = field(default_factory=lambda: sorted(BUILTINS) + DEFAULT_READERS)
    disallowed_tools: list[str] = field(default_factory=lambda: ["Bash", "Agent", "Task"])
    ask_skill: str = "dougle:dougle-ask"
    style_skill: str = "dougle:i-have-adhd"
    plain_language_skill: str = "dougle:plain-language"
    # Opt in only after confirming that account connectors still work without
    # user/project/local Claude settings on the installation that runs the bot.
    isolated_cli: bool = False
    isolated_plugin_dir: str = ""
    # Experimental: use one reviewed policy instead of loading skills.
    # Keep off until its connector and answer-quality checks pass on the bot Mac.
    compact_policy: bool = False
    # Old releases serialized max_parallel=1 because no other value was allowed.
    # This marker distinguishes that legacy default from a new explicit serial choice.
    parallelism_version: int = 1

    @property
    def required_skills(self) -> tuple[str, ...]:
        # Only the core skill authorizes research. Formatting cannot grant or revoke that.
        return (self.ask_skill,)

    @property
    def companions(self) -> tuple[str, ...]:
        if not isinstance(self.ask_skill, str):
            raise BotError("invalid_skill_name")
        namespace = self.ask_skill.rpartition(":")[0]
        editor = f"{namespace}:dougle-humanize-korean" if namespace else "dougle-humanize-korean"
        return self.style_skill, self.plain_language_skill, editor

    @property
    def execution_skills(self) -> tuple[str, ...]:
        return () if self.compact_policy else self.required_skills + self.companions


@dataclass(frozen=True)
class Config:
    slack: SlackConfig
    engine: EngineConfig
    home: Path

    def validate(self):
        if not identifier(self.slack.approver_user_id, "U"):
            raise BotError("invalid_approver")
        if not isinstance(self.slack.allowed_channel_ids, list) or not all(
            identifier(c, "CG") for c in self.slack.allowed_channel_ids
        ):
            raise BotError("invalid_channel")
        if len(set(self.slack.allowed_channel_ids)) != len(self.slack.allowed_channel_ids):
            raise BotError("duplicate_channel")
        if self.slack.workspace_id and not identifier(self.slack.workspace_id, "T"):
            raise BotError("invalid_workspace")
        if type(self.slack.require_approval) is not bool:
            raise BotError("invalid_approval_setting")
        ranges = [
            (self.slack.thread_history_limit, 1, 500),
            (self.engine.parallelism_version, 1, 1),
        ]
        if any(type(v) is not int or not lo <= v <= hi for v, lo, hi in ranges):
            raise BotError("invalid_integer_setting")
        if (
            type(self.engine.max_parallel) is not int
            or not 1 <= self.engine.max_parallel <= 2**63 - 1
        ):
            raise BotError("invalid_integer_setting")
        for value in (self.engine.timeout_seconds, self.engine.max_turns):
            if value is not None and (type(value) is not int or value < 1):
                raise BotError("invalid_integer_setting")
        if self.engine.prompt_cache_ttl not in ("", "5m", "1h") or self.engine.effort not in ("", "low", "medium", "high", "xhigh", "max"):
            raise BotError("invalid_config")
        for v in (self.engine.max_budget_usd_per_call, self.engine.daily_budget_usd):
            if v is None:
                continue
            if type(v) not in (int, float) or not math.isfinite(v) or not v > 0:
                raise BotError("invalid_budget")
        for value in (self.engine.claude_bin, self.engine.workdir):
            if not isinstance(value, str) or not value.strip() or any(ord(c) < 32 for c in value):
                raise BotError("invalid_engine_path")
        if not isinstance(self.slack.ack_reaction, str):
            raise BotError("invalid_reaction")
        if self.slack.ack_reaction and not re.fullmatch(
            r"[a-z0-9_+-]{1,60}", self.slack.ack_reaction
        ):
            raise BotError("invalid_reaction")
        if not isinstance(self.engine.allowed_tools, list):
            raise BotError("invalid_tool_setting")
        if not {"Skill", "Read"} <= set(self.engine.allowed_tools):
            raise BotError("required_tools_missing")
        for tool in self.engine.allowed_tools:
            if not isinstance(tool, str) or (
                tool not in BUILTINS
                and (not re.fullmatch(r"mcp__[A-Za-z0-9_]+", tool) or FORBIDDEN.search(tool))
            ):
                raise BotError("unsafe_allowed_tool")
        if not isinstance(self.engine.disallowed_tools, list) or not all(
            isinstance(t, str) for t in self.engine.disallowed_tools
        ):
            raise BotError("invalid_tool_setting")
        if "/" not in self.engine.claude_bin and not re.fullmatch(
            r"[A-Za-z][A-Za-z0-9_-]*", self.engine.claude_bin
        ):
            raise BotError("invalid_engine_path")
        if not isinstance(self.engine.model, str) or any(ord(c) < 32 for c in self.engine.model):
            raise BotError("invalid_model")
        names = self.engine.required_skills + self.engine.companions
        for name in names:
            if not isinstance(name, str) or not re.fullmatch(r"[a-z][a-z0-9:_-]{1,100}", name):
                raise BotError("invalid_skill_name")
        if len(set(names)) != len(names):
            raise BotError("invalid_skill_name")
        if type(self.engine.isolated_cli) is not bool or type(self.engine.compact_policy) is not bool:
            raise BotError("invalid_config")
        if not isinstance(self.engine.isolated_plugin_dir, str) or any(
            ord(char) < 32 for char in self.engine.isolated_plugin_dir
        ):
            raise BotError("invalid_config")
        if self.engine.isolated_cli and not self.engine.compact_policy:
            plugin = Path(self.engine.isolated_plugin_dir).expanduser()
            if not plugin.is_absolute() or not plugin.is_dir():
                raise BotError("invalid_config")
            try:
                manifest = json.loads((plugin / ".claude-plugin" / "plugin.json").read_text())
            except (OSError, ValueError, UnicodeError):
                raise BotError("invalid_config") from None
            if (
                not isinstance(manifest, dict)
                or not isinstance(manifest.get("name"), str)
                or not re.fullmatch(r"[a-z][a-z0-9_-]*", manifest["name"])
            ):
                raise BotError("invalid_config")
            namespace = manifest["name"]
            if any(
                not name.startswith(namespace + ":")
                or not (plugin / "skills" / name.split(":", 1)[1] / "SKILL.md").is_file()
                for name in self.engine.required_skills
            ):
                raise BotError("invalid_config")
        elif self.engine.isolated_plugin_dir and not (
            self.engine.isolated_cli and self.engine.compact_policy
        ):
            raise BotError("invalid_config")
        return self


def load(path: Path) -> Config:
    try:
        data = tomllib.loads(path.read_text())
        if set(data) - {"slack", "engine", "storage"}:
            raise BotError("unknown_config_section")
        storage = data.get("storage", {})
        if set(storage) - {"home"}:
            raise BotError("unknown_storage_setting")
        home = Path(storage.get("home", "~/.dougle-bot")).expanduser()
        if not home.is_absolute():
            home = path.parent / home
        engine = data.get("engine", {})
        if not isinstance(engine, dict):
            raise BotError("invalid_config")
        engine = dict(engine)
        if (
            "parallelism_version" not in engine
            and type(engine.get("max_parallel")) is int
            and engine["max_parallel"] == 1
        ):
            # In-memory upgrade only. New saves persist the marker, preserving any
            # subsequent explicit max_parallel=1. Do not coerce booleans/floats.
            engine["max_parallel"] = 4
        return Config(SlackConfig(**data.get("slack", {})), EngineConfig(**engine), home).validate()
    except FileNotFoundError:
        raise BotError("setup_required") from None
    except (TypeError, ValueError, AttributeError, OSError):
        raise BotError("invalid_config") from None


def save(config: Config, path: Path):
    config.validate()
    private_dir(path.parent)
    if path.is_symlink():
        raise BotError("unsafe_config_path")
    sections = {
        "slack": asdict(config.slack),
        "engine": asdict(config.engine),
        "storage": {"home": str(config.home)},
    }
    content = "\n".join(
        f"[{section}]\n"
        + "\n".join(f"{k} = {json.dumps(v, ensure_ascii=False)}" for k, v in values.items() if v is not None)
        + "\n"
        for section, values in sections.items()
    )
    fd, name = tempfile.mkstemp(prefix=".config-", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


_SECTION = re.compile(r"\[\s*([A-Za-z0-9_.-]+)\s*\]\s*(?:#.*)?")
_APPROVAL_LINE = re.compile(r"require_approval\s*=")


def set_require_approval(path: Path, value: bool) -> Config:
    """Change only [slack] require_approval, keeping every other line of config.toml.

    The edited text must parse to exactly the original values plus the new setting, and
    pass the normal validation, before it atomically replaces the file.
    """
    if type(value) is not bool:
        raise BotError("invalid_approval_setting")
    path = Path(path)
    if path.is_symlink():
        raise BotError("unsafe_config_path")
    load(path)
    try:
        text = path.read_text()
        original = tomllib.loads(text)
    except FileNotFoundError:
        raise BotError("setup_required") from None
    except (OSError, ValueError):
        raise BotError("invalid_config") from None
    if not isinstance(original.get("slack"), dict):
        raise BotError("config_edit_unsupported")
    line = f"require_approval = {'true' if value else 'false'}\n"
    lines = text.splitlines(keepends=True)
    section = None
    header = None
    replaced = 0
    for index, raw in enumerate(lines):
        stripped = raw.strip()
        match = _SECTION.fullmatch(stripped)
        if match:
            section = match[1]
            if section == "slack" and header is None:
                header = index
            continue
        if section == "slack" and _APPROVAL_LINE.match(stripped):
            lines[index] = line
            replaced += 1
    if replaced > 1 or header is None:
        raise BotError("config_edit_unsupported")
    if not replaced:
        lines.insert(header + 1, line)
    edited = "".join(lines)
    expected = copy.deepcopy(original)
    expected["slack"]["require_approval"] = value
    try:
        if tomllib.loads(edited) != expected:
            raise BotError("config_edit_unsupported")
    except ValueError:
        raise BotError("config_edit_unsupported") from None
    mode = path.stat().st_mode & 0o777
    fd, name = tempfile.mkstemp(prefix=".config-", dir=path.parent)
    try:
        with os.fdopen(fd, "w") as f:
            f.write(edited)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(name, mode & 0o600 or 0o600)
        config = load(Path(name))
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)
    return config
