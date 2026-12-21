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
CLAUDE_VERSIONED = re.compile(
    rf"claude-(?:({_FAMILY})-({_VERSION})|({_VERSION})-({_FAMILY}))(?:-([0-9]{{8}}))?"
)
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


def _claude_parts(model: str) -> tuple[str, str | None] | None:
    match = CLAUDE_VERSIONED.fullmatch(model)
    if not match:
        return None
    family, version, old_version, old_family, date = match.groups()
    label = (family or old_family).capitalize() + " " + (version or old_version).replace("-", ".")
    return label, date


_DEFAULT_LABELS = {parts[0] for model in CLAUDE_MODELS if (parts := _claude_parts(model))}


def model_label(agent: str, model: str | None) -> str | None:
    if agent != "claude" or not model:
        return model
    parts = _claude_parts(model)
    if not parts:
        return None
    label, date = parts
    if model not in CLAUDE_MODELS and label in _DEFAULT_LABELS:
        return f"{label} ({date or model})"
    return label


def claude_options(saved: str | None) -> list[str]:
    options = list(CLAUDE_MODELS)
    if saved and saved not in options and CLAUDE_VERSIONED.fullmatch(saved):
        options.append(saved)
    return options


def _codex_models() -> list[str]:
    codex_home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").expanduser()
    try:
        cache = json.loads((codex_home / "models_cache.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    models = cache.get("models") if isinstance(cache, dict) else None
    if not isinstance(models, list):
        return []
    return list(dict.fromkeys(
        model["slug"] for model in models if isinstance(model, dict) and model.get("visibility") == "list"
        and isinstance(model.get("slug"), str) and MODEL_ID.fullmatch(model["slug"])
    ))


def model_options(saved: dict[str, str]) -> dict[str, list[dict[str, str]]]:
    codex = _codex_models()
    if (model := saved.get("codex")) and model not in codex:
        codex.append(model)
    ids = {"claude": claude_options(saved.get("claude")), "codex": codex}
    return {
        agent: [{"id": model, "label": model_label(agent, model) or model} for model in models]
        for agent, models in ids.items()
    }
