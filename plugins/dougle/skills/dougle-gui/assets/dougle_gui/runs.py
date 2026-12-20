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

from . import slack_signature
from .approval_mcp import ASK_TOOL, MAX_CHOICES, PROMPT_TOOL, SERVER_NAME
from .runstore import FIELDS, RunStore
from .snippet import best_snippet, missing, search_words

# The magazine is written by an outside automation and read from Confluence, so there is no magazine run any more;
# runs of that kind recorded before stay in the history.
KINDS = ("ask", "connect", "fetch", "publish", "remove")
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
# Turns a finished ask into the message for the person who asked, the way the channel relay's DM does it, except that
# the message never carries the link to the question (thread); the page also drops a first line that is only that link.
# The run only writes the text; posting stays with the send panel and the bot.
SLACK_COMPOSE_TEXT = (
    "아래에 붙인 질문과 답변을 질문한 사람에게 Slack에서 답할 메시지로 정리해 주세요. 이 대화에 다른 질문과 답변이 있어도 "
    "아래 답변만 정리하고, 그 뒤에 나온 질문·답변의 내용은 섞지 마세요. 다시 조사하지 말고 지금까지 확인한 "
    "내용만 쓰세요. 쓰기 전에 dougle:plain-language 스킬을 호출해 그 규칙(질문자의 관심사부터, 구현 세부 대신 실제 영향, "
    "필요한 조건·불확실성·다음 조치는 유지)을 따르세요. 조사 근거·출처 목록·쿼리·파일 경로 같은 내부 자료는 넣지 마세요. "
    "형식은 Dougle의 개인 계정 Slack 답변 규칙(존댓말, 마지막 줄 서명)을 따르되, 질문에 Slack 원문(스레드) 링크가 있었어도 "
    "그 링크는 메시지에 넣지 마세요(첫 줄에도 넣지 않습니다). 표준 Markdown으로 씁니다: 굵게 보여야 하는 곳(소제목, 입고 번호·상품 번호 같은 식별자)은 "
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
# An ask run may use every Slack write tool, so an automation can answer and DM in one run. Nothing else checks those
# writes, so the note asks for the personal-account rules; the messages it sends are recorded on the run.
SLACK_WRITE_NOTE = (
    "이 실행에서는 요청이 Slack에 보내라고 한 경우 Slack 쓰기 도구를 쓸 수 있습니다. 요청이 정한 곳에만 보내고, 개인 계정으로 "
    "보내는 메시지는 Dougle의 개인 계정 Slack 답변 규칙(존댓말, 마지막 줄 **✦ dougle** 서명)을 따르세요."
)
PLAN_FORMAT = "dougle-publish-plan/v1"
PLAN_GROUPS = ("add", "remove", "kept")
MAX_PLAN_ITEMS = 2000
MAX_PLAN_BYTES = 2_000_000
# An item the semantic review or the sensitive-data scan held back carries its reason in `hold`. Plans written before
# that field put it in front of the statement as "[보류: <reason>]"; both read the same.
HOLD_PREFIX = re.compile(r"^\[\s*보류\s*(?:[:：]\s*([^\]]*))?\]\s*")
MAX_HOLD = 200

# Fixing a held item: a run in the preparation's session proposes replacement wording (or leaving the item out) and
# writes it to a file the GUI shows side by side; it reads local knowledge but cannot change it or the remote. Only
# the proposals the user approves are applied, by another preparation run that then compares again.
FIX_FORMAT = "dougle-publish-fix/v1"
FIX_ACTIONS = ("edit", "exclude")
MAX_FIX_ITEMS = 50
MAX_FIX_TEXT = 4000
MAX_FIX_BYTES = 1_000_000
FIX_PROPOSE_BLOCKED = (
    *PUBLISH_PREPARE_BLOCKED,
    "Write(~/.dougle/**)",
    "Edit(~/.dougle/**)",
    "MultiEdit(~/.dougle/**)",
    "NotebookEdit",
)
# How a proposal is made, shared by the preparation (which proposes for every item it holds) and a fix run.
FIX_RULE = (
    "항목마다 로컬 지식에서 그 claim(또는 source 기록)을 다시 읽고, "
    "보류 이유를 없애는 가장 작은 표현 수정을 제안하세요. 직원·고객 이름, 등록되지 않은 채널 ID·메시지 번호 같은 식별자는 "
    "지우거나 일반화하고(예: \"Slack 문의, 비공개 처리\"), 보안 세부는 동작 방식 대신 목적 수준으로 줄이거나 뺍니다. "
    "claim ID, 사실의 의미, 조건·예외·의존관계, 근거 출처·위치·리비전, 관측 시각은 바꾸지 않습니다. 의미나 근거를 지키며 "
    "고칠 수 없으면 수정하지 말고 이번 공유에서 제외하자고 제안하세요(action=exclude). 수정안도 공유 규칙의 의미 검토 기준을 "
    "통과해야 합니다. 답변 본문에는 민감한 값을 다시 쓰지 말고, 항목별로 무엇을 어떻게 수정하자고 했는지만 짧게 알려 주세요."
)
# The hold reason and the proposal's summary and reason are shown to the user as written, so they are plain sentences.
READER_RULE = (
    "hold, summary, reason 은 GUI 화면에 그대로 보입니다. 개발자가 아닌 사람도 읽을 수 있게 존댓말 평서문 한 문장으로 쓰세요. "
    "hold 와 고칠 수 없는 이유(reason)는 무엇이 문제인지와 왜 그대로 공유할 수 없는지를, summary 는 무엇을 어떻게 "
    "변경했는지를 '변경했습니다'로 끝맺어 씁니다(화면의 용어가 '변경 제안', '변경 전/변경 후'입니다). edit 수정안의 reason 은 "
    "변경한 이유(없앤 문제)이며 보류 이유와 같으면 같은 문장을 씁니다. 내부 정책 이름, 괄호 안 나열, 명사형 나열은 쓰지 말고 "
    "의심되는 값 자체도 쓰지 마세요. "
    "나쁜 예: \"보안 세부(인증 검사 범위), 패키지 제외 정책 위반\", \"직원 이름 포함\", \"직원 이름을 역할로 바꿈\". "
    "좋은 예: hold \"직원 이름이 들어 있어 그대로 공유할 수 없습니다.\", summary \"직원 이름을 '입고 운영 담당자'로 변경했습니다.\", "
    "hold 또는 고칠 수 없는 이유 \"인증 검사 범위 같은 보안 세부가 들어 있어 공유 대상에서 제외해야 합니다.\""
)
FIX_PROPOSE_TEXT = (
    "사용자가 Dougle GUI의 원격 비교 결과에서 아래 보류 항목의 수정안을 요청했습니다. 이번 실행은 수정안만 만듭니다. "
    "로컬 지식(~/.dougle)과 원격 저장소에는 쓰지 마세요. " + FIX_RULE + " " + READER_RULE
)
# The preparation proposes a fix for each item it holds in the same run and the same file, so the comparison opens
# with the proposals already beside the held rows; asking for one later is the fallback.
PLAN_PROPOSAL_NOTE = (
    "보류(hold)한 add 항목마다 같은 실행에서 수정안도 만들어 그 항목의 \"proposal\" 필드에 적으세요. 사용자가 따로 요청하지 "
    "않아도 비교 결과에서 바로 원문과 비교해 승인할 수 있게 하려는 것입니다. 수정안은 이 비교 파일에만 쓰고 노트는 바꾸지 "
    "마세요. 반영은 사용자가 항목마다 승인한 뒤에만 합니다. "
    "형식: \"proposal\":{\"action\":\"edit 또는 exclude\",\"path\":\"<~/.dougle 아래 노트의 상대 경로>\","
    "\"original\":\"<노트에 지금 저장된, 바뀌는 줄 전체의 원문 그대로>\",\"proposed\":\"<그 줄들을 바꿀 글(action=edit일 때만)>\","
    "\"summary\":\"<무엇을 어떻게 수정했는지 한 문장>\",\"reason\":\"<고친 문제, 또는 고칠 수 없는 이유를 한 문장>\"}. "
    "original 은 반영할 때 노트에서 그대로 찾아 바꿀 수 있도록 줄 단위로 정확히 옮기고, 글마다 4000자를 넘기지 마세요. "
    "이번 실행에서 수정안을 만들 수 없는 항목에는 proposal 을 넣지 마세요. " + FIX_RULE + " " + READER_RULE
)
FIX_AGAIN_NOTE = "\n\n앞서 낸 수정안은 사용자가 받아들이지 않았습니다. 같은 수정안을 되풀이하지 말고 다른 방식으로 다시 제안하세요."
FIX_FILE_NOTE = (
    "수정안을 다음 파일에 JSON 한 개로 쓰세요: {path}\n"
    "형식: {{\"format\":\"dougle-publish-fix/v1\",\"items\":[{{\"id\":\"<비교 결과의 항목 ID>\",\"action\":\"edit 또는 exclude\","
    "\"path\":\"<~/.dougle 아래 노트의 상대 경로>\",\"original\":\"<노트에 지금 저장된, 바뀌는 줄 전체의 원문 그대로>\","
    "\"proposed\":\"<그 줄들을 바꿀 글(action=edit일 때만)>\",\"summary\":\"<무엇을 어떻게 수정했는지 한 문장>\","
    "\"reason\":\"<고친 문제, 또는 고칠 수 없는 이유를 한 문장>\"}}]}}\n"
    "original 은 반영할 때 노트에서 그대로 찾아 바꿀 수 있도록 줄 단위로 정확히 옮기고, 항목마다 4000자를 넘기지 마세요."
)
FIX_APPLY_TEXT = (
    "사용자가 Dougle GUI에서 아래 수정안을 항목마다 원문과 비교해 보고 승인했습니다. 승인한 항목만 로컬 지식에 반영하세요. "
    "바꿀 노트를 먼저 ~/.dougle 안의 백업 폴더에 복사하고, 노트를 다시 읽어 '원문'이 그대로 있을 때만 그 부분을 '수정안'으로 "
    "바꿉니다. 원문이 달라졌으면 그 항목은 바꾸지 말고 알려 주세요. 공유를 위한 표현 수정이므로 claim ID, 출처 종류, 근거 "
    "출처·위치·리비전, 관측 시각, 조건·예외·의존관계는 그대로 두고, 새 claim을 만들거나 기존 claim을 superseded로 바꾸지 않습니다. "
    "claim의 이력에 '공유를 위해 표현 수정(사용자 승인)'과 날짜를 남깁니다. 목록 밖의 항목은 건드리지 마세요. 반영이 끝나면 "
    "같은 범위로 게시 준비를 다시 하세요."
)


# Variables an Orca terminal gives its own agent (ORCA_PANE_KEY, ORCA_AGENT_HOOK_*, ...). The claude the GUI starts
# would otherwise report its run to Orca as that terminal's session and replace the agent and last request it shows.
ORCA_ENV_PREFIX = "ORCA_"


def drop_orca_env(environ=os.environ) -> list[str]:
    """Remove every ORCA_ variable, so no process the GUI starts belongs to the terminal that started the GUI."""
    dropped = [key for key in environ if key.startswith(ORCA_ENV_PREFIX)]
    for key in dropped:
        del environ[key]
    return dropped


def _proposal(item) -> dict | None:
    """A fix proposal (from a fix run's file or a plan item's `proposal`) reduced to its fields, or None if malformed.

    The original is matched against the note when applied, so a cut text is refused rather than shortened."""
    if not isinstance(item, dict) or item.get("action") not in FIX_ACTIONS:
        return None
    texts = {name: item.get(name) if isinstance(item.get(name), str) else "" for name in ("original", "proposed")}
    if any(len(t) > MAX_FIX_TEXT for t in texts.values()):
        return None
    if item["action"] == "edit" and (not texts["original"].strip() or not texts["proposed"].strip()
                                     or texts["proposed"] == texts["original"]):
        return None
    return {
        "action": item["action"],
        "path": " ".join(str(item.get("path") or "").split())[:300],
        "original": texts["original"],
        "proposed": texts["proposed"] if item["action"] == "edit" else "",
        "summary": " ".join(str(item.get("summary") or "").split())[:300],
        "reason": " ".join(str(item.get("reason") or "").split())[:300],
    }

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


_SENT_LINK = re.compile(r"https://[a-z0-9-]+\.slack\.com/archives/[A-Z0-9]+/p\d{16}[^\s\"'<>)\]]*")
# An error result that says the call was refused means nothing went out; anything else without a link might have.
_NOT_SENT = re.compile(r"hook|denied|permission|not allowed|거절|거부|invalid|not_in_channel|channel_not_found|"
                       r"no such tool|needs authentication", re.I)


def slack_sends(line: str, calls: dict[str, dict]) -> list[dict]:
    """Send tool calls of one stream-json line: a call is remembered by its id, and its result gives the outcome.

    An outcome is {"id", "channel", "thread_ts", "permalink"} for a sent message, or with "error" instead of a link
    when the result has none (a result that says it was refused is left out: nothing was sent)."""
    try:
        data = json.loads(line)
    except json.JSONDecodeError:
        return []
    if not isinstance(data, dict) or data.get("type") not in ("assistant", "user"):
        return []
    outcomes = []
    for part in (data.get("message") or {}).get("content") or []:
        if not isinstance(part, dict):
            continue
        if part.get("type") == "tool_use" and part.get("name") == SLACK_SEND_TOOL:
            given = part.get("input") if isinstance(part.get("input"), dict) else {}
            calls[str(part.get("id") or len(calls))] = {
                "channel": str(given.get("channel_id") or ""),
                "thread_ts": given.get("thread_ts") if isinstance(given.get("thread_ts"), str) else None}
        elif part.get("type") == "tool_result" and str(part.get("tool_use_id") or "") in calls:
            call = calls[str(part["tool_use_id"])]
            content = part.get("content")
            text = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
            link = _SENT_LINK.search(text.replace("\\/", "/"))
            outcome = {"id": str(part["tool_use_id"]), **call}
            if part.get("is_error") or not link:
                if part.get("is_error") and _NOT_SENT.search(text):
                    continue
                outcome["error"] = "tool_error" if part.get("is_error") else "no_link"
            else:
                outcome["permalink"] = link.group(0)
            outcomes.append(outcome)
    return outcomes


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


SEARCH_EVENT_KEYS = ("text", "name", "detail", "tool", "question", "answer", "result", "target", "label", "message")


SEARCH_WORDS = 8


def _fields(run: Run) -> list[str]:
    """The texts of a run for the history search, the title (the one the list shows) first: its request, result, who
    started it and its steps (assistant text, tools with their detail, approvals, questions, Slack sends)."""
    parts = [run.title, run.result or "", run.source or ""]
    parts += [str(d.get("tool_name") or "") + " " + json.dumps(d.get("tool_input") or {}, ensure_ascii=False) for d in run.denials]
    for event in run.events:
        parts += [str(event[k]) for k in SEARCH_EVENT_KEYS if isinstance(event.get(k), (str, int, float))]
        if isinstance(event.get("choices"), list):
            parts += [str(c) for c in event["choices"]]
    return parts


def _haystack(run: Run) -> str:
    """All of a run's search texts in one, lower case."""
    return " ".join(_fields(run)).lower()


def run_snippet(run: Run, q: str) -> str:
    """For a run holding every word of `q` whose title does not: a line of the text that holds the most of the
    words its title lacks (its result, a step), around the first of them, so the list shows where it matched.
    '' otherwise."""
    words = search_words(q, SEARCH_WORDS)
    rest = missing(words, run.title)
    if not rest or not all(w in _haystack(run) for w in words):
        return ""
    return best_snippet(_fields(run)[1:], rest)


def search_runs(runs: list[Run], q: str) -> list[Run]:
    """The runs of every job one of whose runs holds every word of `q` (any case), in the given order. A job is a run
    with the runs that continue it (a publish confirmation, a follow-up); a continuation whose first run is gone from
    the list is a job of its own, as the history shows it."""
    words = search_words(q, SEARCH_WORDS)
    if not words:
        return list(runs)
    ids = {r.id for r in runs}
    job = {r.id: (r.root if r.root and r.root in ids else r.id) for r in runs}
    hit = {job[r.id] for r in runs if all(w in _haystack(r) for w in words)}
    return [r for r in runs if job[r.id] in hit]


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
    ):
        self.claude_bin = claude_bin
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
        hooks: dict | None = None,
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
        settings = {"hooks": hooks} if hooks else {}
        if ask:
            # Ask rules take precedence over allow rules and route to the approval tool.
            settings["permissions"] = {"ask": list(ask)}
        if settings:
            args += ["--settings", json.dumps(settings)]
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
            # A fix proposal is a side step of its preparation: what follows it continues (and supersedes) that one.
            if parent is not None and parent.phase == "fix" and parent.parent in self.runs:
                parent = self.runs[parent.parent]
            # An ask session may come from outside the GUI (an automation); other kinds continue only a GUI run.
            if kind != "ask" and parent is None:
                raise RunError("resume_not_allowed")
        # A follow-up of another kind is the user's own instruction to the same session, not a new skill call.
        prompt = build_prompt(kind, text) if session is None or kind == "ask" else " ".join(text.split())
        blocked: tuple[str, ...] = ()
        ask: tuple[str, ...] = ()
        phase = "run"
        if kind == "ask":
            # An ask, a follow-up included, may write to Slack itself (an automation answers and DMs in one run).
            return self._launch(kind, title or text, phase, f"{prompt}\n\n{SLACK_WRITE_NOTE}", session=session,
                                blocked=blocked, parent=parent, source=source, allow=SLACK_WRITE_TOOLS)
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
                statement = " ".join(str(item.get("statement") or "").split())
                raw = item.get("hold")
                hold = " ".join(raw.split()) if isinstance(raw, str) else ("보류" if raw is True else "")
                if match := HOLD_PREFIX.match(statement):
                    hold = hold or " ".join((match.group(1) or "").split()) or "보류"
                    statement = statement[match.end():]
                entry = {
                    "id": item_id,
                    "kind": "source" if item.get("kind") == "source" else "claim",
                    "change": str(item.get("change") or "")[:20],
                    "statement": statement[:500],
                    "reason": " ".join(str(item.get("reason") or "").split())[:300],
                    "hold": hold[:MAX_HOLD],
                }
                # The proposal the preparation made for a held item. A malformed one is left out (and marked) rather
                # than refusing the comparison: the row then offers 고치기 to ask for one again.
                if group == "add" and entry["hold"] and item.get("proposal") is not None:
                    proposal = _proposal(item["proposal"])
                    if proposal is None:
                        entry["proposal_invalid"] = True
                    else:
                        entry["proposal"] = proposal
                plan[group].append(entry)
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
        texts = [target["text"] for target in targets]
        if not texts or not all(map(slack_signature.signed, texts)):
            raise RunError("slack_signature_required")
        blocks = [f"### 대상 {t['key']}\nchannel_id: {t['channel']}\nthread_ts: {t['thread_ts'] or '없음'}\n"
                  f"--- 메시지 시작 ---\n{t['text']}\n--- 메시지 끝 ---" for t in targets]
        prompt = SLACK_SEND_TEXT.format(tool=SLACK_SEND_TOOL) + "\n\n" + "\n\n".join(blocks)
        others = tuple(tool for tool in SLACK_WRITE_TOOLS if tool != SLACK_SEND_TOOL)
        return self._launch("ask", "Slack 전송", "send", prompt, session=parent.session, blocked=others,
                            parent=parent, allow=(SLACK_SEND_TOOL,),
                            hooks=slack_signature.send_hook(SLACK_SEND_TOOL, texts))

    def _open_preparation(self, run_id: str) -> Run:
        """A finished preparation that was neither confirmed nor prepared again; its fix proposals do not count."""
        parent = self.runs.get(run_id)
        if parent is None:
            raise RunError("run_not_found", 404)
        if parent.kind != "publish" or parent.phase != "prepare":
            raise RunError("not_a_publish_preparation")
        if parent.status != "done" or not parent.session:
            raise RunError("preparation_not_finished", 409)
        if any(run.parent == parent.id and run.phase != "fix" for run in self.runs.values()):
            raise RunError("already_confirmed", 409)
        return parent

    def fix_path(self, run_id: str) -> Path | None:
        if self.plan_dir is None or not re.fullmatch(r"[0-9a-f]{12}", run_id):
            return None
        return self.plan_dir / f"{run_id}.fix.json"

    def propose_fix(self, run_id: str, ids: list, again: bool = False) -> Run:
        """Ask the preparation's session for replacement wording of held items; nothing is changed by this run."""
        parent = self._open_preparation(run_id)
        if self.plan_dir is None:
            raise RunError("plan_not_found", 404)
        held = {item["id"]: item for item in self.plan(run_id)["add"] if item["hold"]}
        if not isinstance(ids, list) or not ids:
            raise RunError("fix_empty")
        if len(ids) > MAX_FIX_ITEMS or not all(isinstance(i, str) and i in held for i in ids):
            raise RunError("fix_selection_invalid")
        ids = list(dict.fromkeys(ids))
        lines = "\n".join(f"- {i}: 보류 이유 \"{held[i]['hold']}\", 요약 \"{held[i]['statement']}\"" for i in ids)
        prompt = f"{FIX_PROPOSE_TEXT}\n\n{lines}{FIX_AGAIN_NOTE if again else ''}"
        # Reads stay as for any run; writes go only to this run's proposal file.
        base = tuple(tool for tool in self.allowed_tools if not tool.startswith(("Write(", "Edit(")))
        return self._launch("publish", f"변경안 요청: {', '.join(ids)}", "fix", prompt, session=parent.session,
                            blocked=FIX_PROPOSE_BLOCKED, ask=PUBLISH_PREPARE_ASK, parent=parent, fix=True, base=base)

    def fix(self, run_id: str) -> dict:
        """The proposals a finished fix run wrote. The file comes from the model, so anything malformed is refused."""
        run = self.runs.get(run_id)
        if run is None:
            raise RunError("run_not_found", 404)
        path = self.fix_path(run_id)
        if run.kind != "publish" or run.phase != "fix" or path is None or not path.is_file():
            raise RunError("fix_not_found", 404)
        try:
            if path.stat().st_size > MAX_FIX_BYTES:
                raise RunError("fix_invalid", 422)
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise RunError("fix_invalid", 422) from exc
        items = data.get("items") if isinstance(data, dict) and data.get("format") == FIX_FORMAT else None
        if not isinstance(items, list) or len(items) > MAX_FIX_ITEMS:
            raise RunError("fix_invalid", 422)
        out, seen = [], set()
        for item in items:
            if not isinstance(item, dict) or not isinstance(item.get("id"), str):
                raise RunError("fix_invalid", 422)
            proposal = _proposal(item)
            item_id = item["id"].strip()[:200]
            if proposal is None or not item_id or item_id in seen:
                raise RunError("fix_invalid", 422)
            seen.add(item_id)
            out.append({"id": item_id, **proposal})
        return {"run": run.id, "parent": run.parent, "items": out}

    def apply_fix(self, run_id: str, picks: list) -> Run:
        """Apply the proposals the user approved, then prepare again in the same session (remote writes blocked).

        Each pick names an item proposed for editing and where the proposal came from: the preparation itself (the
        proposal in its comparison) or a finished fix run of it. The texts come from that file, never from the
        request."""
        parent = self._open_preparation(run_id)
        if not isinstance(picks, list) or not picks:
            raise RunError("fix_empty")
        if len(picks) > MAX_FIX_ITEMS:
            raise RunError("fix_selection_invalid")
        chosen: dict[str, dict] = {}
        planned = None
        for pick in picks:
            source = str(pick.get("run", "")) if isinstance(pick, dict) else ""
            if source == parent.id:
                if planned is None:
                    planned = [{"id": i["id"], **i["proposal"]} for i in self.plan(parent.id)["add"] if i.get("proposal")]
                item = next((i for i in planned if i["id"] == pick.get("id")), None)
            else:
                fix_run = self.runs.get(source)
                if fix_run is None or fix_run.phase != "fix" or fix_run.parent != parent.id or fix_run.status != "done":
                    raise RunError("fix_selection_invalid")
                item = next((i for i in self.fix(fix_run.id)["items"] if i["id"] == pick.get("id")), None)
            if item is None or item["action"] != "edit" or item["id"] in chosen:
                raise RunError("fix_selection_invalid")
            chosen[item["id"]] = item
        blocks = [f"### {item['id']}\n노트: {item['path'] or '기록 없음'}\n--- 원문 시작 ---\n{item['original']}\n"
                  f"--- 원문 끝 ---\n--- 수정안 시작 ---\n{item['proposed']}\n--- 수정안 끝 ---" for item in chosen.values()]
        prompt = f"{FIX_APPLY_TEXT}\n\n" + "\n\n".join(blocks) + f"\n\n{PUBLISH_PREPARE_NOTE}"
        return self._launch("publish", f"변경안 반영: {', '.join(chosen)}", "prepare", prompt,
                            session=parent.session, blocked=PUBLISH_PREPARE_BLOCKED, ask=PUBLISH_PREPARE_ASK,
                            parent=parent, plan=self.plan_dir is not None)

    def confirm_publish(self, run_id: str, selection: dict | None = None) -> Run:
        parent = self._open_preparation(run_id)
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
                base: tuple[str, ...] | None = None, fix: bool = False, hooks: dict | None = None) -> Run:
        with self.lock:
            if self.active() is not None:
                raise RunError("another_run_active", 409)
            run_id = uuid.uuid4().hex[:12]
            secret = secrets.token_urlsafe(24)
            if plan or fix:
                path = self.plan_path(run_id) if plan else self.fix_path(run_id)
                try:
                    self.plan_dir.mkdir(parents=True, exist_ok=True)
                    os.chmod(self.plan_dir, 0o700)
                except OSError as exc:
                    raise RunError("plan_dir_unavailable", 503) from exc
                note = PUBLISH_PLAN_NOTE.format(path=path) + f"\n{PLAN_PROPOSAL_NOTE}" if plan else FIX_FILE_NOTE.format(path=path)
                prompt = f"{prompt}\n\n{note}"
                # A rule path starting with // is absolute; only this run's plan or proposal file may be written there.
                allow = (*allow, f"Write(/{path})")
            run = Run(
                id=run_id,
                kind=kind,
                title=title[:MAX_INPUT],
                phase=phase,
                argv=self.argv(prompt, session=session, blocked=blocked, ask=ask, run_id=run_id, secret=secret,
                               allow=allow, base=base, hooks=hooks),
                created=time.time(),
                secret=secret,
                parent=parent.id if parent else None,
                root=(parent.root or parent.id) if parent else run_id,
                source=source,
            )
            # The approval tool call waits for a person; keep Claude from timing it out first.
            # Also leave out Orca's terminal variables here, for a Runner started without the command line entry point.
            env = {key: value for key, value in os.environ.items() if not key.startswith(ORCA_ENV_PREFIX)}
            env["MCP_TOOL_TIMEOUT"] = str(int((self.approval_timeout + 60) * 1000))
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

        # An ask's own Slack messages; the send step's are recorded on its ask by the server instead.
        records_sends = run.kind == "ask" and run.phase == "run"
        calls: dict[str, dict] = {}
        for line in run.process.stdout:
            if records_sends:
                for outcome in slack_sends(line, calls):
                    self._record_send(run, outcome, len(calls))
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

    def _record_send(self, run: Run, outcome: dict, count: int) -> None:
        """A message the run sent by itself, recorded like the send panel's: a link, or uncertain when none came back."""
        channel = outcome["channel"]
        destination = {"id": f"ask-{channel}-{outcome.get('thread_ts') or 'message'}", "name": channel,
                       "type": "thread" if outcome.get("thread_ts") else "user" if channel[:1] in "UW" else "channel",
                       "target": channel}
        record = {"destination": destination, "thread_ts": outcome.get("thread_ts"), "sources": False, "resend": False,
                  "delivery_id": f"ask-{run.id}-{outcome['id'][-12:] or count}"}
        if outcome.get("permalink"):
            run.emit({"kind": "slack_send", **record, "channel": outcome["channel"], "parts": 1,
                      "permalink": outcome["permalink"], "duplicate": False})
        else:
            run.emit({"kind": "slack_send_uncertain", **record, "error": outcome.get("error") or "no_link"})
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
