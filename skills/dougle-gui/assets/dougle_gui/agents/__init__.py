"""Agent adapters used by Dougle GUI."""

from .base import AgentAdapter, AgentEvent, AgentRun
from .claude import ClaudeAdapter
from .codex import CodexAdapter


def create_adapter(name: str, **options) -> AgentAdapter:
    adapters = {"claude": ClaudeAdapter, "codex": CodexAdapter}
    try:
        adapter = adapters[name]
    except KeyError as exc:
        raise ValueError(f"지원하지 않는 에이전트입니다: {name}") from exc
    return adapter(**options)


__all__ = ["AgentAdapter", "AgentEvent", "AgentRun", "ClaudeAdapter", "CodexAdapter", "create_adapter"]
