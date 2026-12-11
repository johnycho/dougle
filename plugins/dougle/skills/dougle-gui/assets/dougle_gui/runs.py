"""Run Dougle skills through the user's Claude CLI and stream their progress.

The GUI does not answer, connect or publish by itself. Each action starts one
`claude -p` call that invokes the matching Dougle skill, so every rule of the
skills (read-only originals, provenance, merge, sensitive-data gate) still
applies. A skill that needs a decision asks through the GUI's question tool,
and a finished run can be continued with a follow-up in the same session. Only one run executes at a time because skills write the shared
~/.dougle store and the protocol forbids concurrent memory writers.
"""

from __future__ import annotations

import hmac
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

from .approval_mcp import ASK_TOOL, MAX_CHOICES, PROMPT_TOOL, SERVER_NAME
from .magazine import Magazine, MagazineError, fetch_hosts, valid_date
from .runstore import FIELDS, RunStore

KINDS = ("ask", "connect", "fetch", "publish", "remove", "magazine")
# Kinds whose finished run can be continued in its session; every kind can, a publish only as another preparation.
FOLLOW_UP_KINDS = KINDS
REMOVE_ACTIONS = ("delete",)
# Events a Slack send leaves on its ask run: a confirmed post, or one whose outcome Slack left unknown.
SEND_EVENTS = ("slack_send", "slack_send_uncertain")
MAX_REMOVE_TARGETS = 100
MAX_INPUT = 4000
MAX_QUESTION = 2000
MAX_CHOICE = 200
MAX_SOURCE = 60
MAX_EVENTS = 5000
# Runs kept in memory only, and runs kept on disk; the oldest finished ones go first, their files too.
KEEP_RUNS = 30
KEEP_STORED_RUNS = 200
APPROVAL_TIMEOUT = 600
APPROVAL_DECISIONS = ("allow", "allow_always", "deny")

# Read-only shell commands. A compound command (`cd x && diff a b`) is allowed
# only when every part matches, so common read helpers are listed together.
_READ_COMMANDS = (
    "cd", "pwd", "ls", "find", "grep", "head", "tail", "wc", "cat", "diff", "cmp",
    "sort", "uniq", "cut", "tr", "jq", "base64", "stat", "file", "du", "basename",
    "dirname", "shasum", "date", "echo", "test",
)
# Read-only infrastructure lookups (caller identity, describe/list calls, cluster
# reads) that answer questions about real state without changing it. Calls that
# reveal secret values (`get-secret-value`, `kubectl get secret`) are not here.
READ_ONLY_INFRA = (
    "Bash(aws sts get-caller-identity:*)",
    "Bash(aws configure list:*)",
    "Bash(aws * describe-*)",
    "Bash(aws * list-*)",
    "Bash(kubectl config current-context:*)",
    "Bash(kubectl config get-contexts:*)",
    "Bash(kubectl get pods:*)",
    "Bash(kubectl get deploy:*)",
    "Bash(kubectl get cronjob:*)",
    "Bash(kubectl get rollout:*)",
    "Bash(kubectl describe pod:*)",
)
DEFAULT_ALLOWED_TOOLS = (
    "Skill",
    "Read",
    "Grep",
    "Glob",
    "ToolSearch",
    "WebFetch",
    "WebSearch",
    "Write(~/.dougle/**)",
    "Edit(~/.dougle/**)",
    "Bash(git:*)",
    "Bash(gh:*)",
    *(f"Bash({name}:*)" for name in _READ_COMMANDS),
    *READ_ONLY_INFRA,
)

# Remote writes are blocked while a publish is only being prepared. Read-only
# lookups such as `gh repo view` and `git ls-remote` stay available.
PUBLISH_PREPARE_BLOCKED = (
    "Bash(git push:*)",
    "Bash(git -C * push:*)",
    *(f"Bash(gh repo {action}:*)" for action in ("create", "delete", "edit", "fork", "rename", "archive", "sync")),
    "Bash(gh pr:*)",
    "Bash(gh release:*)",
)

# gh api can both read and write depending on flags, so during preparation each
# call is shown to the user for approval (or denied when approvals are off).
PUBLISH_PREPARE_ASK = ("Bash(gh api:*)",)

PUBLISH_PREPARE_NOTE = (
    "이번 실행은 게시 준비 단계입니다. 원격 저장소에 쓰지 마세요. "
    "공유할 대상 브랜치와 경로, 포함 토픽, 제외 자료, 크기와 민감정보 검사 결과까지만 보고하고 멈추세요. "
    "사용자가 GUI에서 확인하면 같은 세션에서 게시를 이어갑니다."
)
PUBLISH_CONFIRM_TEXT = "확인했습니다. 방금 보고한 범위 그대로 게시해 주세요. 범위가 달라졌다면 게시하지 말고 알려 주세요."
# The preparation writes its comparison with the remote package here; the run view offers its items to pick.
PUBLISH_PLAN_NOTE = (
    "원격과 비교한 결과(올리거나 바꿀 항목, 지울 항목, 지울 수 없어 남는 항목, 아직 가져오지 않은 원격 지식 수)를 "
    "공유 규칙의 비교 계획 형식(dougle-publish-plan/v1) JSON으로 다음 파일에 쓰세요: {path}"
)
# Turns a finished ask into the message for the person who asked, the way the channel relay's DM does it. The run
# only writes the text; posting stays with the send panel and the bot.
SLACK_COMPOSE_TEXT = (
    "아래에 붙인 질문과 답변을 질문한 사람에게 Slack에서 답할 메시지로 정리해 주세요. 이 대화에 다른 질문과 답변이 있어도 "
    "아래 답변만 정리하고, 그 뒤에 나온 질문·답변의 내용은 섞지 마세요. 다시 조사하지 말고 지금까지 확인한 "
    "내용만 쓰세요. 쓰기 전에 dougle:plain-language 스킬을 호출해 그 규칙(질문자의 관심사부터, 구현 세부 대신 실제 영향, "
    "필요한 조건·불확실성·다음 조치는 유지)을 따르세요. 조사 근거·출처 목록·쿼리·파일 경로 같은 내부 자료는 넣지 마세요. "
    "형식은 Dougle의 개인 계정 Slack 답변 규칙(존댓말, 마지막 줄 서명)을 따르고, 질문에 Slack 원문 링크가 있었으면 첫 줄에 "
    "그 링크를 넣어 주세요. 표준 Markdown으로 씁니다: 굵게 보여야 하는 곳(소제목, 입고 번호·상품 번호 같은 식별자)은 "
    "**…** 로 쓰고 *…*·_…_ 는 쓰지 않습니다. 마지막 줄은 정확히 **✦ dougle** 한 줄입니다. Slack에 직접 보내지 말고 "
    "메시지 본문만 답하세요(앞뒤 설명이나 코드 블록 없이)."
)
SLACK_WRITE_TOOLS = tuple(f"mcp__claude_ai_Slack__{name}" for name in (
    "slack_send_message", "slack_send_message_draft", "slack_schedule_message", "slack_create_canvas",
    "slack_update_canvas", "slack_add_reaction", "slack_create_conversation"))
# Messages go through the person's own Slack connector (the bot is not needed); one run sends every picked target.
SLACK_SEND_TOOL = "mcp__claude_ai_Slack__slack_send_message"
SLACK_SEND_TEXT = (
    "아래 Slack 메시지를 대상마다 그대로 보내 주세요. 사용자가 Dougle GUI에서 내용과 대상을 확인했고, 이 요청이 아래 "
    "대상들에 보내는 것에 대한 승인입니다. 대상마다 {tool} 를 한 번씩 호출하세요. 모두 reply_broadcast=false, "
    "unfurl_app_links=false 로 보내고, thread_ts 가 있는 대상만 thread_ts 를 지정합니다. 메시지는 한 글자도 바꾸지 "
    "마세요. 목록 밖의 곳에는 보내지 마세요. 한 대상이 실패해도 나머지는 보냅니다. 끝나면 설명 없이 JSON 객체 하나로만 "
    "답하세요: {{\"<대상 키>\": \"<보낸 메시지 링크>\" 또는 null}}."
)
# A magazine run researches like an ask but writes only the issue and its index in <store>/magazine, fetches only
# its style sources on the network and never writes anywhere outside this PC. Knowledge writes, open web access and
# remote writes are taken out of its allow list; what it still asks for goes through magazine_refusal.
MAGAZINE_DROPPED = ("WebFetch", "WebSearch", "Write(~/.dougle/**)", "Edit(~/.dougle/**)")
MAGAZINE_BLOCKED = ("WebSearch", *SLACK_WRITE_TOOLS, *PUBLISH_PREPARE_BLOCKED)
MAGAZINE_ASK = PUBLISH_PREPARE_ASK
MAGAZINE_DENY_MESSAGE = (
    "매거진 실행은 magazine 폴더 밖 쓰기, 원격·외부 쓰기, 작성 규칙 문서 밖 네트워크 접근을 허용하지 않습니다."
)
_WRITE_TOOLS = ("Write", "Edit", "MultiEdit", "NotebookEdit")
# MCP tools whose name says they change something (send a message, create a page, move a ticket and the like).
_MCP_WRITE = re.compile(
    r"(^|_)(create|update|edit|delete|remove|send|post|add|write|publish|transition|upload|move|archive|merge|"
    r"comment|reply|schedule|set|put|patch|insert|assign|invite|share|react|close|reopen)", re.I)
_GH_API_WRITE = re.compile(r"(^|\s)(-X|--method|-f|-F|--field|--raw-field|--input)(\s|=|$)")


def magazine_tools(allowed: tuple[str, ...], folder: Path, urls: list[str]) -> tuple[str, ...]:
    """The allow list of a magazine run: ask's reads and connectors, writes only in the magazine folder (the issue,
    and the index through its temporary file), and fetches only from the style sources' hosts."""
    folder_text = str(folder)
    kept = tuple(rule for rule in allowed if rule not in MAGAZINE_DROPPED)
    # A rule path starting with // is absolute.
    return (
        *kept,
        f"Write(/{folder_text}/**)",
        f"Edit(/{folder_text}/**)",
        f"Bash(mkdir -p {folder_text})",
        f"Bash(mv {folder_text}/index.json.tmp {folder_text}/index.json)",
        *(f"WebFetch(domain:{host})" for host in fetch_hosts(urls)),
    )


def _inside(path: str, folder: Path) -> bool:
    try:
        Path(path).expanduser().resolve().relative_to(folder.expanduser().resolve())
    except (OSError, ValueError):
        return False
    return True


def magazine_refusal(tool: str, data: dict, folder: Path, hosts: list[str]) -> str | None:
    """Why a magazine run may not use a tool it asked for, or None when the ordinary approval applies.

    Applied before the approval card and before automatic approval, so turning approvals off never widens it."""
    if tool in _WRITE_TOOLS:
        path = data.get("file_path") or data.get("notebook_path") or data.get("path")
        return None if isinstance(path, str) and path and _inside(path, folder) else "write_outside_magazine"
    if tool == "WebSearch":
        return "network_outside_style_sources"
    if tool == "WebFetch":
        host = (urlparse(str(data.get("url") or "")).hostname or "").lower()
        return None if host and host in hosts else "network_outside_style_sources"
    if tool == "Bash":
        command = " ".join(str(data.get("command") or "").split())
        # Only a GitHub API read can be asked for (a private style source); every other command outside the allow
        # list could write, so it is refused.
        if command.startswith("gh api ") and not _GH_API_WRITE.search(command) and not re.search(r"[;&|<>`$]", command):
            return None
        return "command_not_allowed"
    if tool.startswith("mcp__"):
        name = tool.rsplit("__", 1)[-1]
        return "external_write" if _MCP_WRITE.search(name) else None
    return None


PLAN_FORMAT = "dougle-publish-plan/v1"
PLAN_GROUPS = ("add", "remove", "kept")
MAX_PLAN_ITEMS = 2000
MAX_PLAN_BYTES = 2_000_000

# A `claude -p` run has no one to answer AskUserQuestion, so it is blocked and the model is told how to ask instead.
NO_PROMPT_TOOLS = ("AskUserQuestion",)
GUI_NOTE_ASK = (
    "이 실행은 Dougle GUI가 비대화형으로 시작했습니다. AskUserQuestion 도구는 이 모드에서 쓸 수 없습니다. "
    f"작업 도중 사용자의 결정이 필요하면 {ASK_TOOL} 도구로 한 번에 하나씩 묻고, 고를 수 있는 구체적인 선택지(choices)를 "
    "함께 주세요. 예: 접근·인증 실패 때 다음 방법, 범위가 너무 클 때 줄일 범위, 소스가 무엇인지 모호할 때 맞는 대상, "
    "가져오기 중단이나 충돌 처리, 게시 민감정보 검사 결과나 범위 변경. 결정이 필요 없는 확인은 묻지 마세요. "
    "답이 없다는 결과를 받으면 추측으로 진행하지 말고, 지금까지 한 일과 필요한 결정을 보고한 뒤 멈추세요."
)
GUI_NOTE_NO_ASK = (
    "이 실행은 Dougle GUI가 비대화형으로 시작했습니다. AskUserQuestion 도구와 GUI 질문 도구를 쓸 수 없습니다. "
    "사용자의 결정이 필요하면 추측으로 진행하지 말고, 지금까지 한 일과 필요한 결정을 선택지와 함께 보고한 뒤 멈추세요. "
    "사용자는 작업이 끝난 뒤 이어서 지시할 수 있습니다."
)


class RunError(Exception):
    def __init__(self, code: str, status: int = 400):
        super().__init__(code)
        self.code = code
        self.status = status


def build_prompt(kind: str, text: str) -> str:
    text = " ".join(text.split())
    if kind == "ask":
        return f"/dougle:dougle-ask {text}"
    if kind == "connect":
        return f"/dougle:dougle-connect {text} 을(를) 읽고 업무 지식으로 정리해 주세요."
    if kind == "fetch":
        return f"/dougle:dougle-fetch {text}"
    if kind == "publish":
        return f"/dougle:dougle-publish {text}"
    if kind == "remove":
        return f"/dougle:dougle-remove {text}"
    if kind == "magazine":
        return f"/dougle:dougle-magazine {text}"
    raise RunError("invalid_kind")


def build_removal(action: str, sources: list[dict], packages: list[dict]) -> tuple[str, str]:
    """The removal request and its run title for targets the user picked and confirmed on the cleanup screen.

    Each target is named by its exact record ID, so the skill never has to match a title or guess a scope."""
    if action not in REMOVE_ACTIONS:
        raise RunError("invalid_action")
    if not sources and not packages:
        raise RunError("empty_selection")
    if len(sources) + len(packages) > MAX_REMOVE_TARGETS:
        raise RunError("too_many_targets")
    parts = [
        "사용자가 Dougle GUI의 정리하기 화면에서 아래 대상을 직접 고르고 삭제를 확인했습니다. 작업: 삭제.",
    ]
    if sources:
        parts.append("연결한 소스(소스 기록 ID): " + "; ".join(f"{s['key']} ({s['title']})" for s in sources) + ".")
    if packages:
        parts.append("가져온 팀 지식 패키지(공유 연결 ID): " + "; ".join(
            f"{p['id']} = {p['repository']} {p['branch'] or '-'} 브랜치 {p['package']} (프로젝트 {p['project']})"
            for p in packages) + ".")
    parts.append("이 목록 밖의 소스·패키지는 건드리지 마세요. 원본 자료와 원격 저장소는 바꾸지 마세요.")
    label = "삭제"
    names = [f"소스 {', '.join(s['key'] for s in sources)}"] if sources else []
    names += [f"패키지 {', '.join(p['project'] or p['id'] for p in packages)}"] if packages else []
    return " ".join(parts), f"{label}: {' · '.join(names)}"


@dataclass
class Run:
    id: str
    kind: str
    title: str
    phase: str
    argv: list[str]
    created: float
    status: str = "running"
    session: str | None = None
    result: str = ""
    cost: float | None = None
    turns: int | None = None
    denials: list[dict] = field(default_factory=list)
    events: list[dict] = field(default_factory=list)
    parent: str | None = None
    # First run of the job: a publish confirmation belongs to its preparation.
    root: str = ""
    # Who started the run when it was not a person in the GUI (an automation that posts questions); None otherwise.
    source: str | None = None
    # A Slack message step written from the answer quoted in its request (not from "the last answer" of the session).
    quotes_answer: bool = False
    cancel_requested: bool = False
    closed: bool = False
    finished: float | None = None
    last_activity: float = 0.0
    secret: str = ""
    approvals: dict[str, dict] = field(default_factory=dict)
    questions: dict[str, dict] = field(default_factory=dict)
    stderr_thread: threading.Thread | None = None
    # Outcome of the latest turn. The process can keep running after a result (a background task
    # starts new turns), so the run status is settled only when it exits.
    outcome: str | None = None
    process: subprocess.Popen | None = None
    cond: threading.Condition = field(default_factory=threading.Condition)

    def emit(self, event: dict) -> None:
        with self.cond:
            self.last_activity = time.time()
            event.setdefault("at", round(self.last_activity, 3))
            if len(self.events) < MAX_EVENTS or event["kind"] == "exit":
                self.events.append(event)
            if event["kind"] == "exit":
                self.closed = True
            self.cond.notify_all()

    def summary(self) -> dict:
        return {
            "id": self.id,
            "kind": self.kind,
            "title": self.title,
            "phase": self.phase,
            "status": self.status,
            "session": self.session,
            "result": self.result,
            "cost": self.cost,
            "turns": self.turns,
            "denials": self.denials,
            "created": self.created,
            "finished": self.finished,
            "last_activity": self.last_activity or self.created,
            "parent": self.parent,
            "root": self.root or self.id,
            "source": self.source,
            "events": len(self.events),
            "pending_approvals": sum(a["status"] == "pending" for a in self.approvals.values()),
            "pending_questions": sum(q["status"] == "pending" for q in self.questions.values()),
            "sends": [e for e in self.events if e.get("kind") in SEND_EVENTS],
        }


def _approval_detail(data: dict) -> str:
    for key in ("command", "file_path", "path", "url", "pattern", "query"):
        value = data.get(key)
        if isinstance(value, str) and value:
            return value[:2000]
    return json.dumps(data, ensure_ascii=False)[:2000]


def _tool_summary(name: str, data: dict) -> str:
    for key in ("command", "file_path", "path", "pattern", "url", "skill", "query", "description"):
        value = data.get(key)
        if isinstance(value, str) and value:
            text = " ".join(value.split())
            return text[:3000] + ("…" if len(text) > 3000 else "")
    return ""


# A connector the run needs but the Claude CLI could not use: the run view asks to connect it with /mcp.
SLACK_CONNECTOR = "claude.ai Slack"
_SLACK_LINK = re.compile(r"https://[a-z0-9.-]+\.slack\.com/", re.I)
_UNAVAILABLE = re.compile(r"no such tool available|needs authentication|not connected|authentication required", re.I)


def _tool_prefix(server: str) -> str:
    return "mcp__" + re.sub(r"[^A-Za-z0-9]", "_", server) + "__"


def connectors_for_input(text: str, down: dict[str, str]) -> list[str]:
    """Connectors the request itself points at (a Slack link) that are not connected."""
    return [SLACK_CONNECTOR] if SLACK_CONNECTOR in down and _SLACK_LINK.search(text or "") else []


def connectors_used(event: dict, down: dict[str, str]) -> list[str]:
    """Connectors a tool call or tool error shows the run reached for while they were not usable."""
    if event["kind"] == "tool":
        name = str(event.get("name", ""))
        return [server for server in down if name.startswith(_tool_prefix(server))]
    text = str(event.get("text", ""))
    if not _UNAVAILABLE.search(text):
        return []
    hits = [server for server in down if _tool_prefix(server) in text or server in text]
    if not hits and "slack" in text.lower():
        hits = [SLACK_CONNECTOR]
    return hits


def connector_needed(name: str, status: str) -> dict:
    return {"kind": "connector_needed", "name": name, "status": status}


def translate(line: str) -> list[dict]:
    """Convert one stream-json line from the Claude CLI into GUI events."""
    try:
        data = json.loads(line)
    except json.JSONDecodeError:
        return [{"kind": "log", "text": line[:500]}] if line.strip() else []
    if not isinstance(data, dict):
        return []
    kind = data.get("type")
    events: list[dict] = []
    if kind == "system" and data.get("subtype") == "init":
        events.append({"kind": "session", "session": data.get("session_id")})
        down = {str(s.get("name")): str(s.get("status")) for s in data.get("mcp_servers") or []
                if isinstance(s, dict) and s.get("name") and s.get("status") not in ("connected", None)}
        if down:
            events.append({"kind": "connectors", "down": down})
    elif kind == "assistant":
        for part in (data.get("message") or {}).get("content") or []:
            if part.get("type") == "text" and part.get("text"):
                events.append({"kind": "text", "text": part["text"]})
            elif part.get("type") == "tool_use":
                name = str(part.get("name", ""))
                events.append(
                    {"kind": "tool", "name": name, "detail": _tool_summary(name, part.get("input") or {})}
                )
    elif kind == "user":
        for part in (data.get("message") or {}).get("content") or []:
            if isinstance(part, dict) and part.get("type") == "tool_result" and part.get("is_error"):
                content = part.get("content")
                text = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
                events.append({"kind": "tool_error", "text": text[:300]})
    elif kind == "result":
        denials = []
        for item in data.get("permission_denials") or []:
            if isinstance(item, dict):
                denials.append(
                    {
                        "tool": str(item.get("tool_name", "")),
                        "detail": _tool_summary(str(item.get("tool_name", "")), item.get("tool_input") or {}),
                    }
                )
        events.append(
            {
                "kind": "result",
                "ok": not data.get("is_error") and data.get("subtype") == "success",
                "text": data.get("result") or "",
                "session": data.get("session_id"),
                "cost": data.get("total_cost_usd"),
                "turns": data.get("num_turns"),
                "denials": denials,
            }
        )
    return events


def restore(data: dict) -> Run:
    """A run read back from its record. Its process is gone: a run that was going is `interrupted`, and an
    approval card it was waiting on is closed as denied, so nothing on the page waits for an answer."""
    run = Run(id=data["id"], kind=str(data.get("kind", "")), title=str(data.get("title", "")),
              phase=str(data.get("phase") or "run"), argv=[], created=float(data.get("created") or 0))
    for name in FIELDS:
        if name in data and name not in ("id", "kind", "title", "phase", "created"):
            setattr(run, name, data[name])
    run.events = [e for e in run.events if isinstance(e, dict)] if isinstance(run.events, list) else []
    run.denials = run.denials if isinstance(run.denials, list) else []
    run.root = run.root or run.parent or run.id
    decided = {e.get("id") for e in run.events if e.get("kind") == "approval_done"}
    for event in [e for e in run.events if e.get("kind") == "approval" and e.get("id") not in decided]:
        run.events.append({"kind": "approval_done", "id": event.get("id"), "decision": "deny", "reason": "run_ended"})
    answered = {e.get("id") for e in run.events if e.get("kind") == "question_done"}
    for event in [e for e in run.events if e.get("kind") == "question" and e.get("id") not in answered]:
        run.events.append({"kind": "question_done", "id": event.get("id"), "answer": None, "reason": "run_ended"})
    if run.status == "running":
        run.status = "interrupted"
        run.finished = run.finished or run.last_activity or run.created
    if not any(e.get("kind") == "exit" for e in run.events):
        run.events.append({"kind": "exit", "code": None, "status": run.status, "finished": run.finished})
    run.closed = True
    return run


class Runner:
    def __init__(
        self,
        claude_bin: str = "claude",
        workdir: Path | None = None,
        allowed_tools: tuple[str, ...] = DEFAULT_ALLOWED_TOOLS,
        extra_args: tuple[str, ...] = (),
        approval_timeout: float = APPROVAL_TIMEOUT,
        auto_approve: bool = False,
        store: RunStore | None = None,
        plan_dir: Path | None = None,
        store_root: Path | None = None,
    ):
        self.claude_bin = claude_bin
        # The knowledge store whose magazine folder a magazine run writes; the GUI sets it from its store.
        self.store_root = Path(store_root).expanduser() if store_root else None
        # Where publish preparations write their comparison with the remote package; None turns the picking off.
        self.plan_dir = Path(plan_dir) if plan_dir else None
        # When on, every prompt is allowed without a card; tools blocked outright still never run.
        self.auto_approve = auto_approve
        # Set by the server once it knows its port; None means prompts are denied automatically.
        self.approval_url: str | None = None
        self.approval_timeout = approval_timeout
        self.always_allowed: set[str] = set()
        self.workdir = Path(workdir or Path.home())
        self.allowed_tools = tuple(allowed_tools)
        self.extra_args = tuple(extra_args)
        self.runs: dict[str, Run] = {}
        self.lock = threading.Lock()
        self.store = store or RunStore(None)
        for data in self.store.load():
            self.runs[data["id"]] = restore(data)

    def claude_path(self) -> str | None:
        if "/" in self.claude_bin:
            path = Path(self.claude_bin).expanduser()
            return str(path) if path.is_file() and os.access(path, os.X_OK) else None
        return shutil.which(self.claude_bin)

    def argv(
        self,
        prompt: str,
        *,
        session: str | None,
        blocked: tuple[str, ...],
        ask: tuple[str, ...] = (),
        run_id: str = "",
        secret: str = "",
        allow: tuple[str, ...] = (),
        base: tuple[str, ...] | None = None,
    ) -> list[str]:
        binary = self.claude_path()
        if binary is None:
            raise RunError("claude_not_found", 503)
        allowed = [*(self.allowed_tools if base is None else base), *allow]
        if self.approval_url:
            allowed += [PROMPT_TOOL, ASK_TOOL]
        args = [
            binary,
            "-p",
            prompt,
            "--output-format",
            "stream-json",
            "--verbose",
            "--allowedTools",
            ",".join(allowed),
            "--append-system-prompt",
            GUI_NOTE_ASK if self.approval_url else GUI_NOTE_NO_ASK,
        ]
        if self.approval_url:
            config = {
                "mcpServers": {
                    SERVER_NAME: {
                        "command": sys.executable,
                        "args": ["-m", "dougle_gui.approval_mcp"],
                        "env": {
                            # The GUI is not pip-installed; the server finds its package next to this one.
                            "PYTHONPATH": str(Path(__file__).resolve().parent.parent),
                            "DOUGLE_GUI_APPROVAL_URL": self.approval_url,
                            "DOUGLE_GUI_QUESTION_URL": self.approval_url.rsplit("/", 1)[0] + "/questions",
                            "DOUGLE_GUI_RUN": run_id,
                            "DOUGLE_GUI_SECRET": secret,
                            "DOUGLE_GUI_APPROVAL_TIMEOUT": str(int(self.approval_timeout)),
                        },
                    }
                }
            }
            args += ["--mcp-config", json.dumps(config), "--permission-prompt-tool", PROMPT_TOOL]
        if ask and not self.approval_url:
            # Nobody can answer a prompt, so these become plain denials.
            blocked, ask = (*blocked, *ask), ()
        blocked = (*blocked, *NO_PROMPT_TOOLS)
        if blocked:
            args += ["--disallowedTools", ",".join(blocked)]
        if ask:
            # Ask rules take precedence over allow rules and route to the approval tool.
            args += ["--settings", json.dumps({"permissions": {"ask": list(ask)}})]
        if session:
            args += ["--resume", session]
        return [*args, *self.extra_args]

    def active(self) -> Run | None:
        for run in self.runs.values():
            if run.status == "running":
                return run
        return None

    def start(self, kind: str, text: str, session: str | None = None, source: str | None = None, *,
              title: str | None = None) -> Run:
        if kind not in KINDS:
            raise RunError("invalid_kind")
        if source is not None:
            source = " ".join(source.split()) or None
            if source and (len(source) > MAX_SOURCE or not source.isprintable()):
                raise RunError("invalid_source")
        text = (text or "").strip()
        if not text:
            raise RunError("empty_input")
        if len(text) > MAX_INPUT:
            raise RunError("input_too_long")
        if session is not None and kind not in FOLLOW_UP_KINDS:
            raise RunError("resume_not_allowed")
        # A follow-up continues the last run of that kind in the session, so both are one job.
        parent = None
        if session is not None:
            with self.lock:
                earlier = [run for run in self.runs.values() if run.kind == kind and run.session == session]
            parent = max(earlier, key=lambda run: run.created, default=None)
            # An ask session may come from outside the GUI (an automation); other kinds continue only a GUI run.
            if kind != "ask" and parent is None:
                raise RunError("resume_not_allowed")
        # A follow-up of another kind is the user's own instruction to the same session, not a new skill call.
        prompt = build_prompt(kind, text) if session is None or kind == "ask" else " ".join(text.split())
        blocked: tuple[str, ...] = ()
        ask: tuple[str, ...] = ()
        phase = "run"
        if kind == "magazine":
            magazine = self.magazine()
            if session is None:
                date = text.split()[0]
                if not valid_date(date):
                    raise RunError("invalid_magazine_date")
                try:
                    exists = magazine.has(date)
                except MagazineError as exc:
                    raise RunError(exc.code, exc.status) from exc
                if exists:
                    raise RunError("magazine_exists", 409)
                title = title or f"매거진 {date}"
            # A follow-up keeps the same limits: the rules are those of the kind, not of the first prompt.
            return self._launch(kind, title or text, phase, prompt, session=session, blocked=MAGAZINE_BLOCKED,
                                ask=MAGAZINE_ASK, parent=parent, source=source,
                                base=magazine_tools(self.allowed_tools, magazine.root, magazine.style_sources()))
        if kind == "publish":
            # Every publish run started here, a follow-up after a confirmation included, is only a preparation;
            # remote writes happen only through confirm_publish.
            prompt = f"{prompt}\n\n{PUBLISH_PREPARE_NOTE}"
            blocked = PUBLISH_PREPARE_BLOCKED
            ask = PUBLISH_PREPARE_ASK
            phase = "prepare"
            if self.plan_dir is not None:
                return self._launch(kind, title or text, phase, prompt, session=session, blocked=blocked, ask=ask,
                                    parent=parent, source=source, plan=True)
        return self._launch(kind, title or text, phase, prompt, session=session, blocked=blocked, ask=ask,
                            parent=parent, source=source)

    def magazine(self) -> Magazine:
        if self.store_root is None:
            raise RunError("magazine_unavailable", 503)
        return Magazine(self.store_root)

    def plan_path(self, run_id: str) -> Path | None:
        if self.plan_dir is None or not re.fullmatch(r"[0-9a-f]{12}", run_id):
            return None
        return self.plan_dir / f"{run_id}.json"

    def plan(self, run_id: str) -> dict:
        """The comparison a finished publish preparation wrote, reduced to the fields the run view shows.

        The file comes from the model, so anything malformed is refused rather than guessed into shape."""
        run = self.runs.get(run_id)
        if run is None:
            raise RunError("run_not_found", 404)
        path = self.plan_path(run_id)
        if run.kind != "publish" or run.phase != "prepare" or path is None or not path.is_file():
            raise RunError("plan_not_found", 404)
        try:
            if path.stat().st_size > MAX_PLAN_BYTES:
                raise RunError("plan_invalid", 422)
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise RunError("plan_invalid", 422) from exc
        if not isinstance(data, dict) or data.get("format") != PLAN_FORMAT:
            raise RunError("plan_invalid", 422)
        plan = {name: str(data.get(name) or "")[:300] for name in ("repository", "branch", "package", "remote_commit")}
        seen: set[str] = set()
        for group in PLAN_GROUPS:
            items = data.get(group) or []
            if not isinstance(items, list) or len(items) > MAX_PLAN_ITEMS:
                raise RunError("plan_invalid", 422)
            plan[group] = []
            for item in items:
                if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"].strip():
                    raise RunError("plan_invalid", 422)
                item_id = item["id"].strip()[:200]
                if group != "kept" and item_id in seen:
                    raise RunError("plan_invalid", 422)
                seen.add(item_id)
                plan[group].append({
                    "id": item_id,
                    "kind": "source" if item.get("kind") == "source" else "claim",
                    "change": str(item.get("change") or "")[:20],
                    "statement": " ".join(str(item.get("statement") or "").split())[:500],
                    "reason": " ".join(str(item.get("reason") or "").split())[:300],
                })
        remote_new = data.get("remote_new")
        plan["remote_new"] = remote_new if isinstance(remote_new, int) and remote_new >= 0 else 0
        return plan

    def compose_slack(self, run_id: str) -> Run:
        """The Slack message for a finished ask, written in the same session; an earlier finished one is reused."""
        parent = self.runs.get(run_id)
        if parent is None:
            raise RunError("run_not_found", 404)
        if parent.kind != "ask" or parent.phase in ("compose", "send") or parent.status != "done" or not parent.session:
            raise RunError("compose_not_available", 409)
        # A message written before the answer was quoted in the request may hold a later answer, so it is not reused.
        earlier = [run for run in self.runs.values() if run.parent == parent.id and run.phase == "compose"
                   and run.status in ("running", "done") and run.quotes_answer]
        if earlier:
            return max(earlier, key=lambda run: run.created)
        # The session holds every question of the conversation, so the answer to write is quoted, not "the last one".
        prompt = (f"{SLACK_COMPOSE_TEXT}\n\n### 질문\n{parent.title}\n\n### 답변\n--- 답변 시작 ---\n"
                  f"{parent.result.strip()}\n--- 답변 끝 ---")
        run = self._launch("ask", "Slack 답변 정리", "compose", prompt, session=parent.session,
                           blocked=SLACK_WRITE_TOOLS, parent=parent)
        run.quotes_answer = True
        self.store.save(run)
        return run

    def send_slack(self, run_id: str, targets: list[dict]) -> Run:
        """Send reviewed messages to Slack through the person's connector, in the ask's session, in one run.

        Each target is {"key", "channel", "thread_ts" or None, "text"}; the run answers with each key's message link."""
        parent = self.runs.get(run_id)
        if parent is None:
            raise RunError("run_not_found", 404)
        if parent.kind != "ask" or parent.phase in ("compose", "send") or parent.status != "done" or not parent.session:
            raise RunError("send_not_available", 409)
        blocks = [f"### 대상 {t['key']}\nchannel_id: {t['channel']}\nthread_ts: {t['thread_ts'] or '없음'}\n"
                  f"--- 메시지 시작 ---\n{t['text']}\n--- 메시지 끝 ---" for t in targets]
        prompt = SLACK_SEND_TEXT.format(tool=SLACK_SEND_TOOL) + "\n\n" + "\n\n".join(blocks)
        others = tuple(tool for tool in SLACK_WRITE_TOOLS if tool != SLACK_SEND_TOOL)
        return self._launch("ask", "Slack 전송", "send", prompt, session=parent.session, blocked=others,
                            parent=parent, allow=(SLACK_SEND_TOOL,))

    def confirm_publish(self, run_id: str, selection: dict | None = None) -> Run:
        parent = self.runs.get(run_id)
        if parent is None:
            raise RunError("run_not_found", 404)
        if parent.kind != "publish" or parent.phase != "prepare":
            raise RunError("not_a_publish_preparation")
        if parent.status != "done" or not parent.session:
            raise RunError("preparation_not_finished", 409)
        if any(run.parent == parent.id for run in self.runs.values()):
            raise RunError("already_confirmed", 409)
        # A connect, fetch or cleanup that finished after the preparation changed what it compared; prepare again.
        if any(run.kind in ("connect", "fetch", "remove") and run.status == "done" and (run.finished or 0) > (parent.finished or 0)
               for run in self.runs.values()):
            raise RunError("preparation_stale", 409)
        text = PUBLISH_CONFIRM_TEXT if selection is None else self._selection_text(run_id, selection)
        return self._launch("publish", parent.title, "confirm", text, session=parent.session, blocked=(), parent=parent)

    def _selection_text(self, run_id: str, selection: dict) -> str:
        """The confirmation for the items picked from the comparison; every ID must come from that comparison."""
        plan = self.plan(run_id)
        if not isinstance(selection, dict):
            raise RunError("invalid_selection")
        picked = {}
        for group in ("add", "remove"):
            ids = selection.get(group) or []
            offered = {item["id"] for item in plan[group]}
            if not isinstance(ids, list) or not all(isinstance(i, str) and i in offered for i in ids):
                raise RunError("invalid_selection")
            picked[group] = list(dict.fromkeys(ids))
        if not picked["add"] and not picked["remove"]:
            raise RunError("empty_selection")
        add, remove = (", ".join(picked[g]) or "없음" for g in ("add", "remove"))
        return (
            "확인했습니다. 원격과 비교한 목록에서 사용자가 고른 항목만 게시해 주세요. "
            f"올리거나 바꿀 항목 {len(picked['add'])}개: {add}. "
            f"원격에서 지울 항목 {len(picked['remove'])}개: {remove}. "
            "고르지 않은 항목은 양쪽 모두 그대로 두세요. "
            f"비교한 원격 커밋({plan['remote_commit'] or '기록 없음'}) 이후 원격이 바뀌었거나 목록에 없는 항목이 있으면 "
            "게시하지 말고 알려 주세요."
        )

    def _launch(self, kind, title, phase, prompt, *, session, blocked, ask=(), parent: Run | None = None,
                source: str | None = None, plan: bool = False, allow: tuple[str, ...] = (),
                base: tuple[str, ...] | None = None) -> Run:
        with self.lock:
            if self.active() is not None:
                raise RunError("another_run_active", 409)
            run_id = uuid.uuid4().hex[:12]
            secret = secrets.token_urlsafe(24)
            if plan:
                path = self.plan_path(run_id)
                try:
                    self.plan_dir.mkdir(parents=True, exist_ok=True)
                    os.chmod(self.plan_dir, 0o700)
                except OSError as exc:
                    raise RunError("plan_dir_unavailable", 503) from exc
                prompt = f"{prompt}\n\n{PUBLISH_PLAN_NOTE.format(path=path)}"
                # A rule path starting with // is absolute; only this run's plan file may be written there.
                allow = (*allow, f"Write(/{path})")
            run = Run(
                id=run_id,
                kind=kind,
                title=title[:MAX_INPUT],
                phase=phase,
                argv=self.argv(prompt, session=session, blocked=blocked, ask=ask, run_id=run_id, secret=secret,
                               allow=allow, base=base),
                created=time.time(),
                secret=secret,
                parent=parent.id if parent else None,
                root=(parent.root or parent.id) if parent else run_id,
                source=source,
            )
            # The approval tool call waits for a person; keep Claude from timing it out first.
            env = {**os.environ, "MCP_TOOL_TIMEOUT": str(int((self.approval_timeout + 60) * 1000))}
            try:
                run.process = subprocess.Popen(
                    run.argv,
                    cwd=self.workdir,
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    bufsize=1,
                    start_new_session=True,
                )
            except OSError as exc:
                raise RunError("claude_start_failed", 503) from exc
            self.runs[run.id] = run
            self._trim()
            self.store.save(run)
        run.stderr_thread = threading.Thread(target=self._pump_stderr, args=(run,), daemon=True)
        run.stderr_thread.start()
        threading.Thread(target=self._pump, args=(run,), daemon=True).start()
        return run

    def _trim(self) -> None:
        keep = KEEP_STORED_RUNS if self.store.root is not None else KEEP_RUNS
        finished = [run for run in self.runs.values() if run.status != "running"]
        for run in sorted(finished, key=lambda r: r.created)[: max(0, len(self.runs) - keep)]:
            self.runs.pop(run.id, None)
            self.store.delete(run.id)

    def _pump_stderr(self, run: Run) -> None:
        assert run.process and run.process.stderr
        for line in run.process.stderr:
            if line.strip():
                run.emit({"kind": "stderr", "text": line.rstrip()[:500]})

    def _pump(self, run: Run) -> None:
        assert run.process and run.process.stdout
        down: dict[str, str] = {}
        noticed: set[str] = set()

        def need(names: list[str]) -> None:
            for name in names:
                if name not in noticed:
                    noticed.add(name)
                    run.emit(connector_needed(name, down.get(name, "failed")))

        for line in run.process.stdout:
            for event in translate(line):
                if event["kind"] == "connectors":
                    down = event["down"]
                    need(connectors_for_input(run.title, down))
                    continue
                if event["kind"] in ("tool", "tool_error"):
                    need(connectors_used(event, down))
                if event["kind"] == "session" and event.get("session"):
                    run.session = event["session"]
                if event["kind"] == "result":
                    run.result = event["text"]
                    run.cost = event.get("cost")
                    run.turns = event.get("turns")
                    run.denials = event.get("denials") or []
                    run.session = event.get("session") or run.session
                    run.outcome = "done" if event["ok"] else "failed"
                run.emit(event)
                # The session makes the run resumable and a result is a finished turn; other events wait for these.
                if event["kind"] in ("session", "result"):
                    self.store.save(run)
        code = run.process.wait()
        if run.stderr_thread is not None:
            run.stderr_thread.join(timeout=5)
        if run.status == "running":
            if run.cancel_requested:
                run.status = "cancelled"
            else:
                run.status = "done" if run.outcome == "done" and code == 0 else "failed"
        run.finished = time.time()
        run.emit({"kind": "exit", "code": code, "status": run.status, "finished": run.finished})
        self.store.save(run)

    def cancel(self, run_id: str) -> Run:
        run = self.runs.get(run_id)
        if run is None:
            raise RunError("run_not_found", 404)
        if run.status == "running" and run.process is not None:
            run.cancel_requested = True
            try:
                os.killpg(run.process.pid, signal.SIGTERM)
            # macOS answers EPERM instead of ESRCH for a group whose processes already exited.
            except (ProcessLookupError, PermissionError):
                pass
        return run

    def request_approval(self, run_id: str, secret: str, tool: str, tool_input: dict) -> dict:
        """Called by the approval MCP server; blocks until the user decides."""
        run = self.runs.get(run_id)
        if run is None or not run.secret or not hmac.compare_digest(secret.encode(), run.secret.encode()):
            raise RunError("invalid_approval_request", 403)
        if not isinstance(tool_input, dict):
            tool_input = {}
        key = tool + "\n" + json.dumps(tool_input, sort_keys=True, ensure_ascii=False)
        approval_id = uuid.uuid4().hex[:8]
        detail = _approval_detail(tool_input)
        if run.kind == "magazine" and self.store_root is not None:
            magazine = Magazine(self.store_root)
            reason = magazine_refusal(tool, tool_input, magazine.root, fetch_hosts(magazine.style_sources()))
            if reason:
                run.emit({"kind": "approval_blocked", "id": approval_id, "tool": tool, "detail": detail,
                          "reason": reason})
                return {"behavior": "deny", "message": MAGAZINE_DENY_MESSAGE}
        if self.auto_approve or key in self.always_allowed:
            reason = "auto" if self.auto_approve else "always"
            run.emit({"kind": "approval_auto", "id": approval_id, "tool": tool, "detail": detail, "reason": reason})
            return {"behavior": "allow"}
        approval = {"id": approval_id, "tool": tool, "detail": detail, "status": "pending", "key": key}
        with run.cond:
            run.approvals[approval_id] = approval
        run.emit({"kind": "approval", "id": approval_id, "tool": tool, "detail": detail})
        deadline = time.time() + self.approval_timeout
        with run.cond:
            while approval["status"] == "pending" and run.status == "running" and not run.cancel_requested:
                remaining = deadline - time.time()
                if remaining <= 0:
                    break
                run.cond.wait(min(remaining, 1.0))
            if approval["status"] == "pending":
                approval["status"] = "deny"
                reason = "timeout" if time.time() >= deadline else "run_ended"
                approval["reason"] = reason
                run.events.append({"kind": "approval_done", "id": approval_id, "decision": "deny", "reason": reason})
                run.cond.notify_all()
        if approval["status"] in ("allow", "allow_always"):
            return {"behavior": "allow"}
        message = "사용자가 GUI에서 거부했습니다."
        if approval.get("reason") == "timeout":
            message = "GUI에서 제한 시간 안에 승인하지 않아 거부했습니다."
        return {"behavior": "deny", "message": message}

    def request_answer(self, run_id: str, secret: str, question: str, choices: list) -> dict:
        """Called by the MCP server's ask_user tool; blocks until the user answers, the run ends or time runs out."""
        run = self.runs.get(run_id)
        if run is None or not run.secret or not hmac.compare_digest(secret.encode(), run.secret.encode()):
            raise RunError("invalid_question_request", 403)
        question = (question or "").strip()[:MAX_QUESTION]
        if not question:
            return {"answered": False, "reason": "empty_question"}
        choices = [" ".join(c.split())[:MAX_CHOICE] for c in choices if isinstance(c, str) and c.strip()][:MAX_CHOICES]
        question_id = uuid.uuid4().hex[:8]
        entry = {"id": question_id, "question": question, "choices": choices, "status": "pending", "answer": None}
        with run.cond:
            run.questions[question_id] = entry
        run.emit({"kind": "question", "id": question_id, "question": question, "choices": choices})
        deadline = time.time() + self.approval_timeout
        with run.cond:
            while entry["status"] == "pending" and run.status == "running" and not run.cancel_requested:
                remaining = deadline - time.time()
                if remaining <= 0:
                    break
                run.cond.wait(min(remaining, 1.0))
            if entry["status"] == "pending":
                entry["status"] = "unanswered"
                reason = "timeout" if time.time() >= deadline else "run_ended"
                entry["reason"] = reason
                run.events.append({"kind": "question_done", "id": question_id, "answer": None, "reason": reason})
                run.cond.notify_all()
        if entry["status"] == "answered":
            return {"answered": True, "answer": entry["answer"]}
        return {"answered": False, "reason": entry.get("reason", "run_ended")}

    def answer(self, run_id: str, question_id: str, text: str) -> dict:
        run = self.runs.get(run_id)
        if run is None:
            raise RunError("run_not_found", 404)
        text = (text or "").strip()
        if not text:
            raise RunError("empty_input")
        if len(text) > MAX_INPUT:
            raise RunError("input_too_long")
        with run.cond:
            entry = run.questions.get(question_id)
            if entry is None:
                raise RunError("question_not_found", 404)
            if entry["status"] != "pending":
                raise RunError("question_already_answered", 409)
            entry["status"] = "answered"
            entry["answer"] = text
        run.emit({"kind": "question_done", "id": question_id, "answer": text})
        return {"id": question_id, "status": "answered"}

    def decide(self, run_id: str, approval_id: str, decision: str) -> dict:
        run = self.runs.get(run_id)
        if run is None:
            raise RunError("run_not_found", 404)
        if decision not in APPROVAL_DECISIONS:
            raise RunError("invalid_decision")
        with run.cond:
            approval = run.approvals.get(approval_id)
            if approval is None:
                raise RunError("approval_not_found", 404)
            if approval["status"] != "pending":
                raise RunError("approval_already_decided", 409)
            approval["status"] = decision
            if decision == "allow_always":
                self.always_allowed.add(approval["key"])
        run.emit({"kind": "approval_done", "id": approval_id, "decision": decision})
        return {"id": approval_id, "status": decision}

    def set_auto_approve(self, on: bool) -> dict:
        """Switch automatic approval; turning it on also allows the cards already waiting."""
        self.auto_approve = on
        if on:
            for run in list(self.runs.values()):
                with run.cond:
                    pending = [a for a in run.approvals.values() if a["status"] == "pending"]
                    for approval in pending:
                        approval["status"] = "allow"
                for approval in pending:
                    run.emit({"kind": "approval_done", "id": approval["id"], "decision": "allow", "reason": "auto"})
        return {"auto_approve": self.auto_approve}

    def record(self, run_id: str, event: dict) -> None:
        """Add an event to a run (finished ones included) and keep it in the run's record."""
        run = self.runs.get(run_id)
        if run is None:
            raise RunError("run_not_found", 404)
        run.emit(event)
        self.store.save(run)

    def shutdown(self) -> None:
        for run in list(self.runs.values()):
            if run.status == "running":
                self.cancel(run.id)
