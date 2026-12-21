"""Provider-neutral contract for interactive agent processes."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class AgentEvent:
    kind: str
    data: dict


@dataclass
class AgentRun:
    argv: list[str]
    env: dict[str, str]
    interaction: dict | None = None


class AgentAdapter(Protocol):
    name: str

    def executable(self) -> str | None: ...

    def start(self, prompt: str, *, session: str | None, workdir: str, env: dict[str, str],
              settings: dict) -> AgentRun: ...

    def parse_event(self, line: str) -> list[AgentEvent]: ...

    def resume_session(self, event: AgentEvent) -> str | None: ...

    def result(self, event: AgentEvent) -> dict | None: ...
