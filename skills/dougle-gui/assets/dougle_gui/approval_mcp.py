"""Stdio MCP server that forwards Claude permission prompts and questions to the GUI.

Claude CLI runs this as `--permission-prompt-tool mcp__dougle_gui__approve`.
When a tool is neither allowed nor denied by rules, Claude calls `approve`;
this server asks the GUI (which waits for the user's click) and returns the
decision. Deny rules are evaluated by Claude first, so blocked tools never
reach here. Any failure answers deny.

`ask_user` stands in for AskUserQuestion, which a one-shot `claude -p` run
cannot use: the skill asks a question with optional choices, the GUI shows it
as a card and the user's answer comes back as the tool result. No answer
(timeout, cancelled run, unreachable GUI) comes back as a plain "no answer"
so the skill stops instead of guessing.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request

from . import __version__

SERVER_NAME = "dougle_gui"
TOOL_NAME = "approve"
PROMPT_TOOL = f"mcp__{SERVER_NAME}__{TOOL_NAME}"
ASK_TOOL_NAME = "ask_user"
ASK_TOOL = f"mcp__{SERVER_NAME}__{ASK_TOOL_NAME}"
MAX_CHOICES = 8
DEFAULT_PROTOCOL = "2025-06-18"

TOOL_SPEC = {
    "name": TOOL_NAME,
    "description": "Ask the dougle GUI user to allow or deny a tool call.",
    "inputSchema": {
        "type": "object",
        "properties": {
            "tool_name": {"type": "string"},
            "input": {"type": "object"},
            "tool_use_id": {"type": "string"},
        },
        "required": ["tool_name", "input"],
    },
}

ASK_TOOL_SPEC = {
    "name": ASK_TOOL_NAME,
    "description": (
        "Ask the Dougle GUI user one question and wait for the answer. Use it whenever a decision is needed "
        "mid-run (AskUserQuestion is not available here). Give concrete choices when possible; the user can "
        "also type a free answer. Write the question in polite Korean. If the result says there was no answer, "
        "do not guess: report what was done and what decision is needed, then stop."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "question": {"type": "string", "description": "The question, in polite Korean."},
            "choices": {
                "type": "array",
                "items": {"type": "string"},
                "maxItems": MAX_CHOICES,
                "description": "Short answer options shown as buttons. Optional.",
            },
        },
        "required": ["question"],
    },
}

NO_ANSWER = (
    "사용자가 GUI에서 답하지 않았습니다({reason}). 추측으로 진행하지 말고, 지금까지 한 일과 결정이 필요한 점을 "
    "선택지와 함께 보고한 뒤 멈추세요. 사용자는 작업이 끝난 뒤 이어서 지시할 수 있습니다."
)
NO_ANSWER_REASON = {"timeout": "제한 시간 초과", "run_ended": "작업 종료", "unreachable": "GUI 연결 실패"}


def decision_text(decision: dict, tool_input: dict) -> str:
    if decision.get("behavior") == "allow":
        return json.dumps({"behavior": "allow", "updatedInput": tool_input}, ensure_ascii=False)
    message = decision.get("message") or "사용자가 GUI에서 거부했습니다."
    return json.dumps({"behavior": "deny", "message": message}, ensure_ascii=False)


def ask_gui(tool_name: str, tool_input: dict) -> dict:
    url = os.environ.get("DOUGLE_GUI_APPROVAL_URL", "")
    body = json.dumps(
        {
            "run": os.environ.get("DOUGLE_GUI_RUN", ""),
            "secret": os.environ.get("DOUGLE_GUI_SECRET", ""),
            "tool": tool_name,
            "input": tool_input,
        }
    ).encode()
    timeout = float(os.environ.get("DOUGLE_GUI_APPROVAL_TIMEOUT", "600")) + 30
    try:
        request = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read() or b"{}")
    except (urllib.error.URLError, OSError, ValueError):
        return {"behavior": "deny", "message": "GUI에 승인 요청을 보내지 못해 거부했습니다."}


def answer_text(answer: dict) -> str:
    if answer.get("answered") and isinstance(answer.get("answer"), str):
        return f"사용자가 GUI에서 답했습니다: {answer['answer']}"
    if answer.get("reason") == "unattended":
        return "무인 자동 Q&A에서는 사용자에게 질문하지 마세요. 확인한 사실과 부족한 정보를 답변에 명시해 주세요."
    reason = NO_ANSWER_REASON.get(str(answer.get("reason")), "응답 없음")
    return NO_ANSWER.format(reason=reason)


def ask_gui_question(question: str, choices: list[str]) -> dict:
    url = os.environ.get("DOUGLE_GUI_QUESTION_URL", "")
    body = json.dumps(
        {
            "run": os.environ.get("DOUGLE_GUI_RUN", ""),
            "secret": os.environ.get("DOUGLE_GUI_SECRET", ""),
            "question": question,
            "choices": choices,
        }
    ).encode()
    timeout = float(os.environ.get("DOUGLE_GUI_APPROVAL_TIMEOUT", "600")) + 30
    try:
        request = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read() or b"{}")
    except (urllib.error.URLError, OSError, ValueError):
        return {"answered": False, "reason": "unreachable"}


def reader_request(method, params):
    payload = {"run": os.environ["DOUGLE_GUI_RUN"], "secret": os.environ["DOUGLE_GUI_SECRET"],
               "method": method, "params": params}
    request = urllib.request.Request(os.environ["DOUGLE_GUI_READER_URL"], data=json.dumps(payload).encode(),
                                     headers={"Content-Type": "application/json"})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request) as response:
            return json.load(response)
    except (OSError, ValueError):
        if method == "tools/list":
            return {"tools": []}
        return {"isError": True, "content": [{"type": "text", "text": "Slack 조회 연결을 확인해 주세요."}]}


def handle(message: dict, decide=ask_gui, answer=ask_gui_question) -> dict | None:
    """Return the JSON-RPC response for one message (None for notifications)."""
    method = message.get("method")
    msg_id = message.get("id")
    reader = bool(os.environ.get("DOUGLE_GUI_READER_URL"))
    question_only = os.environ.get("DOUGLE_GUI_QUESTION_ONLY") == "1"
    if msg_id is None:
        return None
    if method == "initialize":
        params = message.get("params") or {}
        result = {
            "protocolVersion": params.get("protocolVersion") or DEFAULT_PROTOCOL,
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "dougle_slack" if reader else SERVER_NAME, "version": __version__},
        }
    elif method == "ping":
        result = {}
    elif reader and method in ("tools/list", "tools/call"):
        result = reader_request(method, message.get("params") or {})
    elif method == "tools/list":
        result = {"tools": [ASK_TOOL_SPEC] if question_only else [TOOL_SPEC, ASK_TOOL_SPEC]}
    elif method == "tools/call":
        params = message.get("params") or {}
        arguments = params.get("arguments") or {}
        if params.get("name") == TOOL_NAME and not question_only:
            tool_input = arguments.get("input") if isinstance(arguments.get("input"), dict) else {}
            decision = decide(str(arguments.get("tool_name", "")), tool_input)
            result = {"content": [{"type": "text", "text": decision_text(decision, tool_input)}]}
        elif params.get("name") == ASK_TOOL_NAME:
            choices = arguments.get("choices") if isinstance(arguments.get("choices"), list) else []
            choices = [str(c) for c in choices if isinstance(c, str) and c.strip()][:MAX_CHOICES]
            reply = answer(str(arguments.get("question", "")), choices)
            result = {"content": [{"type": "text", "text": answer_text(reply if isinstance(reply, dict) else {})}]}
        else:
            return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32602, "message": "unknown tool"}}
    else:
        return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32601, "message": "method not found"}}
    return {"jsonrpc": "2.0", "id": msg_id, "result": result}


def main() -> int:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(message, dict):
            continue
        response = handle(message)
        if response is not None:
            sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
