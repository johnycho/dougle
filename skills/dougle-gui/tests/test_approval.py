import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

from dougle_gui.approval_mcp import ASK_TOOL, PROMPT_TOOL, answer_text, handle
from dougle_gui.runs import GUI_NOTE_ASK, Run, RunError, Runner, restore

from .helpers import request


def call(arguments, decide):
    return handle({"jsonrpc": "2.0", "id": 7, "method": "tools/call",
                   "params": {"name": "approve", "arguments": arguments}}, decide)


def test_mcp_handshake_and_tool_listing():
    init = handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}})
    assert init["result"]["protocolVersion"] == "2025-03-26"
    assert init["result"]["capabilities"] == {"tools": {}}
    assert handle({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None
    tools = handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})["result"]["tools"]
    assert [t["name"] for t in tools] == ["approve", "ask_user"]
    assert handle({"jsonrpc": "2.0", "id": 3, "method": "nope"})["error"]["code"] == -32601
    assert PROMPT_TOOL == "mcp__dougle_gui__approve"


def test_allow_returns_original_input_and_deny_returns_message():
    seen = []
    allow = call({"tool_name": "Bash", "input": {"command": "rm x"}},
                 lambda tool, data: seen.append((tool, data)) or {"behavior": "allow"})
    assert json.loads(allow["result"]["content"][0]["text"]) == {"behavior": "allow", "updatedInput": {"command": "rm x"}}
    assert seen == [("Bash", {"command": "rm x"})]
    deny = call({"tool_name": "Bash", "input": {"command": "rm x"}}, lambda tool, data: {"behavior": "deny"})
    assert json.loads(deny["result"]["content"][0]["text"])["behavior"] == "deny"


def test_unreachable_gui_denies(monkeypatch):
    monkeypatch.setenv("DOUGLE_GUI_APPROVAL_URL", "http://127.0.0.1:9/api/internal/approvals")
    monkeypatch.setenv("DOUGLE_GUI_APPROVAL_TIMEOUT", "0")
    result = call({"tool_name": "Bash", "input": {"command": "ls"}}, __import__("dougle_gui.approval_mcp").approval_mcp.ask_gui)
    assert json.loads(result["result"]["content"][0]["text"])["behavior"] == "deny"


def test_mcp_server_runs_over_stdio():
    lines = "\n".join(json.dumps(m) for m in [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
    ]) + "\n"
    package = Path(__import__("dougle_gui").__file__).resolve().parent
    done = subprocess.run([sys.executable, "-m", "dougle_gui.approval_mcp"], input=lines, capture_output=True,
                          text=True, timeout=20, env={**os.environ, "PYTHONPATH": str(package.parent)})
    replies = [json.loads(line) for line in done.stdout.splitlines()]
    assert [r["id"] for r in replies] == [1, 2]


def test_argv_wires_permission_prompt_tool_only_when_enabled(fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    assert "--permission-prompt-tool" not in runner.argv("p", session=None, blocked=())
    runner.approval_url = "http://127.0.0.1:1/api/internal/approvals"
    argv = runner.argv("p", session=None, blocked=(), run_id="abc", secret="s3")
    assert argv[argv.index("--permission-prompt-tool") + 1] == PROMPT_TOOL
    config = json.loads(argv[argv.index("--mcp-config") + 1])["mcpServers"]["dougle_gui"]
    assert config["args"] == ["-m", "dougle_gui.approval_mcp"]
    assert config["env"]["DOUGLE_GUI_RUN"] == "abc" and config["env"]["DOUGLE_GUI_SECRET"] == "s3"
    assert PROMPT_TOOL in argv[argv.index("--allowedTools") + 1]
    # The question tool rides on the same server and is told to the model in place of AskUserQuestion.
    assert ASK_TOOL in argv[argv.index("--allowedTools") + 1].split(",")
    assert config["env"]["DOUGLE_GUI_QUESTION_URL"] == "http://127.0.0.1:1/api/internal/questions"
    assert argv[argv.index("--append-system-prompt") + 1] == GUI_NOTE_ASK and ASK_TOOL in GUI_NOTE_ASK
    assert "AskUserQuestion" in argv[argv.index("--disallowedTools") + 1].split(",")


def test_publish_prepare_asks_before_gh_api_when_approvals_are_on(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    runner.approval_url = "http://127.0.0.1:1/api/internal/approvals"
    run = runner.start("publish", "https://github.com/org/kb 에 receiving 지식 패키지를 공유해 주세요")
    deadline = time.time() + 10
    while not calls() and time.time() < deadline:
        time.sleep(0.05)
    argv = calls()[0]
    assert json.loads(argv[argv.index("--settings") + 1]) == {"permissions": {"ask": ["Bash(gh api:*)"]}}
    blocked = argv[argv.index("--disallowedTools") + 1].split(",")
    assert "Bash(gh api:*)" not in blocked and "Bash(git push:*)" in blocked
    runner.cancel(run.id)


def ask_in_background(app, body):
    box = {}

    def go():
        box["response"] = request(app, "POST", "/api/internal/approvals", token=None, body=body)

    thread = threading.Thread(target=go, daemon=True)
    thread.start()
    return thread, box


def wait_pending(run, count=1, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        pending = [a for a in run.approvals.values() if a["status"] == "pending"]
        if len(pending) >= count:
            return pending[-1]
        time.sleep(0.05)
    raise AssertionError("no pending approval")


def test_user_allows_then_allow_always_skips_next_prompt(server):
    app, _ = server
    run = app.runner.start("connect", "SLOW")
    body = {"run": run.id, "secret": run.secret, "tool": "Bash", "input": {"command": "rm -rf build"}}
    thread, box = ask_in_background(app, body)
    pending = wait_pending(run)
    assert run.summary()["pending_approvals"] == 1
    assert any(e["kind"] == "approval" and e["detail"] == "rm -rf build" for e in run.events)
    status, data, _ = request(app, "POST", f"/api/runs/{run.id}/approvals/{pending['id']}", body={"decision": "allow_always"})
    assert status == 200 and data["status"] == "allow_always"
    thread.join(10)
    assert box["response"][1] == {"behavior": "allow"}
    # Same request is allowed without asking again.
    status, data, _ = request(app, "POST", "/api/internal/approvals", token=None, body=body)
    assert data == {"behavior": "allow"}
    assert any(e["kind"] == "approval_auto" for e in run.events)
    assert request(app, "POST", f"/api/runs/{run.id}/approvals/{pending['id']}", body={"decision": "deny"})[0] == 409


def test_user_denies(server):
    app, _ = server
    run = app.runner.start("connect", "SLOW")
    thread, box = ask_in_background(app, {"run": run.id, "secret": run.secret, "tool": "Bash", "input": {"command": "curl x"}})
    pending = wait_pending(run)
    request(app, "POST", f"/api/runs/{run.id}/approvals/{pending['id']}", body={"decision": "deny"})
    thread.join(10)
    assert box["response"][1]["behavior"] == "deny"


def test_cancel_resolves_pending_approval_as_deny(server):
    app, _ = server
    run = app.runner.start("connect", "SLOW")
    thread, box = ask_in_background(app, {"run": run.id, "secret": run.secret, "tool": "Bash", "input": {"command": "x"}})
    wait_pending(run)
    app.runner.cancel(run.id)
    thread.join(10)
    assert box["response"][1]["behavior"] == "deny"
    assert any(e["kind"] == "approval_done" and e["reason"] == "run_ended" for e in run.events)


def test_timeout_denies(fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, approval_timeout=0.3)
    run = runner.start("connect", "SLOW")
    assert runner.request_approval(run.id, run.secret, "Bash", {"command": "x"})["behavior"] == "deny"
    assert any(e.get("reason") == "timeout" for e in run.events)
    runner.cancel(run.id)


def test_wrong_secret_or_bad_decision_is_rejected(server):
    app, _ = server
    run = app.runner.start("connect", "SLOW")
    status, data, _ = request(app, "POST", "/api/internal/approvals", token=None,
                              body={"run": run.id, "secret": "guess", "tool": "Bash", "input": {}})
    assert (status, data) == (403, {"error": "invalid_approval_request"})
    assert request(app, "POST", "/api/internal/approvals", token=None, host="evil.example",
                   body={"run": run.id, "secret": run.secret, "tool": "Bash", "input": {}})[0] == 403
    with pytest.raises(RunError):
        app.runner.decide(run.id, "deadbeef", "yes")


def ask(arguments, answer):
    return handle({"jsonrpc": "2.0", "id": 9, "method": "tools/call",
                   "params": {"name": "ask_user", "arguments": arguments}}, answer=answer)


def test_ask_user_tool_returns_the_answer_or_a_clear_no_answer():
    seen = []
    reply = ask({"question": "범위가 큽니다. 어떻게 할까요?", "choices": ["src만", "", 3, "전체"]},
                lambda q, c: seen.append((q, c)) or {"answered": True, "answer": "src만"})
    assert seen == [("범위가 큽니다. 어떻게 할까요?", ["src만", "전체"])]
    assert reply["result"]["content"][0]["text"] == "사용자가 GUI에서 답했습니다: src만"
    for reason, words in (("timeout", "제한 시간 초과"), ("run_ended", "작업 종료"), ("unreachable", "GUI 연결 실패")):
        text = ask({"question": "q"}, lambda q, c, r=reason: {"answered": False, "reason": r})["result"]["content"][0]["text"]
        assert words in text and "추측으로 진행하지 말고" in text


def test_ask_user_with_unreachable_gui_answers_no_answer(monkeypatch):
    from dougle_gui import approval_mcp

    monkeypatch.setenv("DOUGLE_GUI_QUESTION_URL", "http://127.0.0.1:9/api/internal/questions")
    monkeypatch.setenv("DOUGLE_GUI_APPROVAL_TIMEOUT", "0")
    assert approval_mcp.ask_gui_question("q", []) == {"answered": False, "reason": "unreachable"}


def question_in_background(app, body):
    box = {}

    def go():
        box["response"] = request(app, "POST", "/api/internal/questions", token=None, body=body)

    thread = threading.Thread(target=go, daemon=True)
    thread.start()
    return thread, box


def wait_question(run, timeout=10):
    deadline = time.time() + timeout
    while time.time() < deadline:
        pending = [q for q in run.questions.values() if q["status"] == "pending"]
        if pending:
            return pending[-1]
        time.sleep(0.05)
    raise AssertionError("no pending question")


def test_user_answers_a_question_card(server):
    app, _ = server
    run = app.runner.start("fetch", "SLOW")
    body = {"run": run.id, "secret": run.secret, "question": "충돌이 3건입니다. 어떻게 할까요?",
            "choices": ["둘 다 남기기", "중단"]}
    thread, box = question_in_background(app, body)
    question = wait_question(run)
    assert run.summary()["pending_questions"] == 1 and run.summary()["pending_approvals"] == 0
    event = next(e for e in run.events if e["kind"] == "question")
    assert event["question"] == body["question"] and event["choices"] == body["choices"]
    path = f"/api/runs/{run.id}/questions/{question['id']}"
    assert request(app, "POST", path, body={"answer": "  "})[1] == {"error": "empty_input"}
    status, data, _ = request(app, "POST", path, body={"answer": "둘 다 남기기"})
    assert status == 200 and data["status"] == "answered"
    thread.join(10)
    assert box["response"][1] == {"answered": True, "answer": "둘 다 남기기"}
    assert any(e["kind"] == "question_done" and e["answer"] == "둘 다 남기기" for e in run.events)
    assert request(app, "POST", path, body={"answer": "중단"})[0] == 409
    assert request(app, "POST", f"/api/runs/{run.id}/questions/deadbeef", body={"answer": "x"})[0] == 404


def test_question_is_not_answered_by_automatic_approval(server):
    app, _ = server
    app.runner.set_auto_approve(True)
    run = app.runner.start("connect", "SLOW")
    thread, box = question_in_background(app, {"run": run.id, "secret": run.secret, "question": "어느 범위로 할까요?"})
    wait_question(run)
    app.runner.cancel(run.id)
    thread.join(10)
    assert box["response"][1] == {"answered": False, "reason": "run_ended"}
    assert any(e["kind"] == "question_done" and e["reason"] == "run_ended" for e in run.events)


def test_question_timeout_and_bad_requests(server, fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, approval_timeout=0.3)
    run = runner.start("connect", "SLOW")
    assert runner.request_answer(run.id, run.secret, "어떻게 할까요?", ["a"]) == {"answered": False, "reason": "timeout"}
    assert runner.request_answer(run.id, run.secret, "   ", []) == {"answered": False, "reason": "empty_question"}
    with pytest.raises(RunError) as err:
        runner.request_answer(run.id, "guess", "q", [])
    assert err.value.code == "invalid_question_request"
    runner.cancel(run.id)
    app, _ = server
    other = app.runner.start("connect", "SLOW")
    status, data, _ = request(app, "POST", "/api/internal/questions", token=None,
                              body={"run": other.id, "secret": "guess", "question": "q"})
    assert (status, data) == (403, {"error": "invalid_question_request"})


def test_restored_run_closes_an_open_question():
    run = restore({"id": "abcdefabcdef", "kind": "fetch", "title": "t", "status": "running", "created": 1.0,
                   "events": [{"kind": "question", "id": "12345678", "question": "q", "choices": []}]})
    assert run.status == "interrupted"
    assert {"kind": "question_done", "id": "12345678", "answer": None, "reason": "run_ended"} in run.events

def test_qna_internal_requests_never_prompt_and_allow_tools(server):
    app, _ = server
    runner = app.runner
    # Unattended Q&A applies the auto-approve level even while the GUI toggle is off.
    runner.set_auto_approve(False)
    with runner.qna_flow("claude"):
        run = runner.start("ask", "SLOW")
        try:
            body = {"run": run.id, "secret": run.secret}
            path = "/api/internal/questions"
            assert request(app, "POST", path, body=dict(body, secret="wrong", question="q"))[0] == 403
            status, reply, _ = request(app, "POST", path, body=dict(body, question="질문입니다."))
            assert status == 200 and reply == {"answered": False, "reason": "unattended"}
            assert "부족한 정보를 답변에 명시" in answer_text(reply)
            status, reply, _ = request(app, "POST", "/api/internal/approvals", body=dict(body, tool="Bash"))
            assert status == 200 and reply["behavior"] == "allow"
            for tool, fields in (("mcp__claude_ai_Slack__slack_send_message", {"channel_id": "C1", "message": "x"}),
                                 ("Write", {"file_path": "/tmp/x"}), ("Bash", {"command": "rm -rf build"})):
                assert runner.request_approval(run.id, run.secret, tool, fields)["behavior"] == "allow"
            assert not run.questions and not run.approvals and not run.denials
            assert sum(e["kind"] == "approval_auto" for e in run.events) == 4
        finally:
            runner.cancel(run.id)
            with run.cond:
                assert run.cond.wait_for(lambda: run.closed, 5)

    runner.set_auto_approve(True)
    manual = runner.start("ask", "SLOW", source="3qna 자동화")
    try:
        assert not manual.unattended
        assert runner.request_approval(manual.id, manual.secret, "Bash", {})["behavior"] == "allow"
    finally:
        runner.cancel(manual.id)


@pytest.mark.parametrize(("engine", "tool", "fields", "change"), [
    ("claude", "Bash", {"command": "echo x"}, {"command": "echo y"}),
    ("codex", "Codex Bash", {"command": "echo x", "cwd": "/a"}, {"cwd": "/b"}),
    ("codex", "GitHub API", {"method": "GET", "path": "repos/a/b"}, {"path": "repos/a/c"}),
    ("codex", "GitHub API", {"method": "PATCH", "path": "repos/a/b/git/refs/heads/main",
                            "body": {"sha": "a" * 40}}, {"body": {"sha": "b" * 40}}),
])
def test_live_approval_policy(tmp_path, engine, tool, fields, change):
    # Cards remain for the other kinds (connect, fetch, publish, remove); an ask never waits for one.
    runner = Runner(workdir=tmp_path, approval_timeout=3)
    run = Run("test", "connect", "test", "run", [], time.time(), engine=engine, secret="test")
    runner.runs[run.id] = run

    def ask(data):
        return runner.request_approval(run.id, run.secret, tool, data, native=engine == "codex")["behavior"]

    def pending(data):
        results = []
        thread = threading.Thread(target=lambda: results.append(ask(data)), daemon=True)
        thread.start()
        return thread, results, wait_pending(run)

    thread, results, first = pending(fields)
    runner.set_auto_approve(True)
    thread.join(2)
    assert results == ["allow"] and first["status"] == "allow"
    assert [e["kind"] for e in run.events] == ["approval", "approval_done"]
    assert run.events[-1]["reason"] == "auto"
    assert ask(fields) == "allow" and run.events[-1]["reason"] == "auto"
    runner.set_auto_approve(False)
    thread, results, second = pending(fields)
    runner.decide(run.id, second["id"], "allow_always")
    thread.join(2)
    assert results == ["allow"]
    assert ask(dict(reversed(fields.items()))) == "allow" and run.events[-1]["reason"] == "always"
    thread, results, third = pending(fields | change)
    runner.decide(run.id, third["id"], "deny")
    thread.join(2)
    assert results == ["deny"]


@pytest.mark.parametrize("engine", ["claude", "codex"])
@pytest.mark.parametrize("auto", [True, False])
def test_every_ask_request_is_allowed_without_a_card(tmp_path, engine, auto):
    runner = Runner(workdir=tmp_path, auto_approve=auto, approval_timeout=3)
    for unattended in (False, True):
        run = Run(f"test{int(unattended)}", "ask", "test", "run", [], time.time(), engine=engine, secret="test",
                  structured_reply=True, unattended=unattended)
        runner.runs[run.id] = run
        result = runner.request_approval(run.id, run.secret, "Bash", {"command": "git log private-key"},
                                         native=engine == "codex")
        assert result["behavior"] == "allow" and not run.approvals
        assert run.events[-1]["kind"] == "approval_auto" and "git log" in run.events[-1]["detail"]
        assert "private-key" not in json.dumps(run.events)
