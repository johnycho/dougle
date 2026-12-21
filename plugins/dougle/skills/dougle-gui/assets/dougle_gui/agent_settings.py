"""The GUI's agent preference lives alongside its other local settings."""

import json
import os
import re
import tempfile
from pathlib import Path

AGENTS = ("claude", "codex")
# https://platform.claude.com/docs/en/models/overview — API IDs, not an account entitlement check.
CLAUDE_MODELS = ("claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2")
_FAMILY = r"(?:opus|sonnet|haiku|fable)"
_VERSION = r"[0-9]{1,2}(?:[-.][0-9]{1,2})?"
CLAUDE_VERSIONED = re.compile(rf"claude-(?:{_FAMILY}-{_VERSION}|{_VERSION}-{_FAMILY})(?:-[0-9]{{8}})?")
MODEL_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}")


def load(path: Path | None) -> tuple[str | None, dict[str, str]]:
    try:
        value = json.loads(path.read_text(encoding="utf-8")) if path else {}
    except (OSError, ValueError):
        return None, {}
    if not isinstance(value, dict):
        return None, {}
    agent = value.get("agent")
    models = value.get("models")
    return (agent if agent in AGENTS else None, {
        key: model for key, model in models.items()
        if key in AGENTS and isinstance(model, str) and MODEL_ID.fullmatch(model)
    } if isinstance(models, dict) else {})


def save(path: Path | None, agent: str | None, models: dict[str, str]) -> None:
    if path is None:
        return
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump({"agent": agent, "models": models}, handle)
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def model_options() -> dict[str, list[str]]:
    options: dict[str, list[str]] = {"claude": list(CLAUDE_MODELS), "codex": []}
    codex_home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").expanduser()
    try:
        cache = json.loads((codex_home / "models_cache.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return options
    models = cache.get("models") if isinstance(cache, dict) else None
    if isinstance(models, list):
        options["codex"] = list(dict.fromkeys(
            model["slug"] for model in models if isinstance(model, dict) and model.get("visibility") == "list"
            and isinstance(model.get("slug"), str) and MODEL_ID.fullmatch(model["slug"])
        ))
    return options
