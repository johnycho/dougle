import json
import stat
import subprocess
import sys
import textwrap
import threading

import pytest

from dougle_gui import account, bot
from dougle_gui.runs import Runner
from dougle_gui.runstore import RunStore
from dougle_gui.server import App, serve
from dougle_gui.store import Store

from .helpers import request
from .test_slack import add_destinations

FAKE_CODEX = r"""
import json
import os
import subprocess
import sys

if sys.argv[1:] == ["--version"]:
    print("codex-cli 0.121.0-beta.2")
    sys.exit()

def receive():
    return json.loads(sys.stdin.readline())

def send(**kwargs):
    print(json.dumps(kwargs), flush=True)

def respond(request, **result):
    send(id=request["id"], result=result)

def ask(method, **params):
    send(id=100, method=method, params={"threadId": thread, "turnId": "turn", **params})
    return receive()

assert sys.argv[1:4] == ["app-server", "--listen", "stdio://"]
init = receive()
assert init["method"] == "initialize"
respond(init, userAgent="fake-codex")
assert receive()["method"] == "initialized"
setup = receive()
config = setup["params"]
if expected_model := os.environ.get("FAKE_CODEX_EXPECT_MODEL"):
    assert config["model"] == expected_model
thread = "11111111-aaaa-4444-8888-012345678910"
if setup["method"] == "thread/resume":
    assert config["threadId"] == thread
policy = config["approvalPolicy"]
sandbox = {"type": "workspaceWrite", "networkAccess": False,
           "writableRoots": config["config"]["sandbox_workspace_write"]["writable_roots"]}
if os.environ.get("FAKE_CODEX_BAD_POLICY"):
    sandbox["networkAccess"] = True
respond(setup, thread={"id": thread}, approvalsReviewer="user", approvalPolicy=policy, sandbox=sandbox)
turn = receive()
if turn["method"] == "mcpServerStatus/list":
    assert turn["params"]["threadId"] == thread
    servers = []
    if "mcp_servers.dougle_gui.env" in config["config"]:
        servers.append({"name": "dougle_gui", "tools": {"ask_user": {}}})
    if os.environ.get("FAKE_SLACK_WRITE"):
        servers.append({"name": "apps", "tools": {"slack_send_message": {}}})
    respond(turn, data=servers, nextCursor=None)
    turn = receive()
assert turn["method"] == "turn/start"
assert turn["params"]["sandboxPolicy"]["networkAccess"] is False
respond(turn, turn={"id": "turn"})
prompt = turn["params"]["input"][0]["text"]
if "QNA_TEST" in prompt:
    assert "GUI 사용자에게 질문하거나 답변을 기다리지 마세요" in prompt and "필요한 정보를 답변에 명시" in prompt
    assert "mcp_servers.dougle_gui.env" not in config["config"]
    assert policy["granular"]["sandbox_approval"] is False
    reply = ask("item/tool/requestUserInput", questions=[{"id": "x", "question": "확인해 주세요."}])
    assert reply["result"]["answers"] == {}
    decision = ask("item/commandExecution/requestApproval", command="echo synthetic", cwd=config["cwd"])
    assert decision["result"]["decision"] == "decline"
if "상호작용" in prompt:
    assert policy["granular"]["sandbox_approval"] is False
    assert ask("item/commandExecution/requestApproval", threadId="wrong")["error"]
    assert ask("item/fileChange/requestApproval", grantRoot="/")["result"]["decision"] == "decline"
    result = ask("item/commandExecution/requestApproval", command="echo synthetic", cwd=config["cwd"])
    assert result["result"]["decision"] == "accept"
    assert ask("item/commandExecution/requestApproval", command="echo refused",
               cwd=config["cwd"])["result"]["decision"] == "decline"
    answer = ask("item/tool/requestUserInput", questions=[
        {"id": "first", "question": "선택해 주세요.", "options": [{"label": "첫째"}]},
    ])
    assert answer["result"]["answers"] == {"first": {"answers": ["첫째"]}}
    req = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
        "name": "ask_user", "arguments": {"question": "보충 설명이 필요합니다."},
    }}
    question_env = config["config"]["mcp_servers.dougle_gui.env"]
    assert "DOUGLE_GUI_SECRET" not in os.environ and "DOUGLE_GUI_APPROVAL_URL" not in question_env
    child = subprocess.run([sys.executable, "-m", "dougle_gui.approval_mcp"],
                           env=os.environ | question_env,
                           input=json.dumps(req) + "\n", text=True, capture_output=True, check=True)
    assert "격리 답변" in json.loads(child.stdout)["result"]["content"][0]["text"]
if "제한시간" in prompt:
    answer = ask("item/tool/requestUserInput", questions=[{"id": "timeout", "question": "답해 주세요."}])
    assert answer["result"]["answers"] == {}
if "취소" in prompt:
    ask("item/commandExecution/requestApproval", command="echo cancelled", cwd=config["cwd"])
answer = "Codex 답변"
if "TEST_SCREEN" in prompt:
    assert "DOUGLE_GUI_VIEW" in prompt
    answer += '\n@@dougle-view {"title":"private-scene","items":[{"id":"a"}]}'
if "QNA_TEST" in prompt and "이 대화에 다른 질문과 답변" in prompt:
    assert setup["method"] == "thread/resume" and "Codex 답변" in prompt
    answer = "격리 DM\n\n**✦ dougle**"
send(method="item/completed", params={"threadId": thread, "turnId": "turn",
     "item": {"type": "agentMessage", "text": answer}})
send(method="turn/completed", params={"threadId": thread, "turn": {"id": "turn", "status": "completed"}})
sys.stdin.read()
"""


@pytest.fixture
def codex_app(tmp_path, fake_claude, store_root):
    binary = tmp_path / "fake-codex"
    binary.write_text(f"#!{sys.executable}\n" + textwrap.dedent(FAKE_CODEX), encoding="utf-8")
    binary.chmod(binary.stat().st_mode | stat.S_IXUSR)
    store = RunStore(tmp_path / "runs")
    runner = Runner(workdir=tmp_path, agent_name="codex", codex_bin=str(binary), write_dir=tmp_path / ".dougle",
                    claude_bin=str(fake_claude[0]), approval_timeout=2, store=store, auto_approve=True,
                    preferences_path=tmp_path / "gui" / "agent-settings.json")
    app = App(Store(store_root), runner, home=tmp_path / "gui")
    httpd = serve(app)
    threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
    yield app, fake_claude[1]
    runner.shutdown()
    httpd.shutdown()
    httpd.server_close()


def wait(run, predicate):
    with run.cond:
        assert run.cond.wait_for(predicate, timeout=5)


def start(app, text, session=None):
    status, data, _ = request(app, "POST", "/api/runs", body={"kind": "ask", "input": text, "session": session})
    assert status == 201
    return app.runner.runs[data["id"]]


def test_agent_and_model_preferences_apply_to_new_runs_and_keep_followups(codex_app, monkeypatch):
    app, claude_calls = codex_app
    cache = app.runner.workdir / "models_cache.json"
    cache.write_text(json.dumps({"models": [
        {"slug": "gpt-test-codex", "visibility": "list"},
        {"slug": "hidden-model", "visibility": "hide"},
    ]}), encoding="utf-8")
    monkeypatch.setenv("CODEX_HOME", str(cache.parent))
    path = "/api/agent-settings"
    assert request(app, "GET", path)[1]["model_options"]["codex"] == ["gpt-test-codex"]
    assert request(app, "POST", path, body={"agent": "codex", "model": "--bad"})[:2] == (
        400, {"error": "invalid_model"},
    )
    monkeypatch.setenv("FAKE_CODEX_EXPECT_MODEL", "gpt-test-codex")
    assert request(app, "POST", path, body={"agent": "codex", "model": "gpt-test-codex"})[0] == 200
    original = start(app, "합성 질문")
    wait(original, lambda: original.closed)
    assert original.status == "done" and original.model == "gpt-test-codex"

    assert request(app, "POST", path, body={"agent": "claude", "model": "sonnet"})[0] == 200
    assert request(app, "GET", "/api/config")[1]["agent"] == "claude"
    new = start(app, "새 질문")
    wait(new, lambda: new.closed)
    assert new.engine == "claude" and new.model == "sonnet"
    args = claude_calls()[-1]
    assert args[args.index("--model") + 1] == "sonnet"

    followup = start(app, "후속 질문", original.session)
    wait(followup, lambda: followup.closed)
    assert followup.status == "done" and followup.engine == "codex" and followup.model == original.model
    restored = Runner(preferences_path=app.runner.preferences_path, store=app.runner.store)
    assert restored.agent.name == "claude" and restored.models == {"claude": "sonnet", "codex": "gpt-test-codex"}
    assert restored.runs[original.id].model == original.model
    assert request(app, "POST", path, body={"agent": "claude", "model": ""})[1]["models"] == {
        "codex": "gpt-test-codex",
    }


def test_pinned_agent_and_active_run_protect_configuration(codex_app, monkeypatch):
    app, _ = codex_app
    path = "/api/agent-settings"
    app.runner.agent_locked = True
    assert request(app, "POST", path, body={"agent": "claude", "model": ""})[:2] == (409, {"error": "agent_locked"})
    monkeypatch.setattr(app.runner, "active", lambda: object())
    assert request(app, "POST", path, body={"agent": "codex", "model": "gpt-test-codex"})[:2] == (
        409, {"error": "another_run_active"},
    )


def test_agent_status_tracks_the_selected_cli_and_model(codex_app, monkeypatch):
    app, _ = codex_app
    monkeypatch.setattr(account, "gh_user", lambda: None)
    monkeypatch.setattr(account, "gh_accounts", lambda: [])
    monkeypatch.setattr(account, "aws_identity", lambda: None)
    monkeypatch.setattr(bot, "slack_connector", lambda path: "ok" if path == app.runner.claude_bin else "missing")
    codex = {"path": app.runner.adapters["codex"].binary, "version": "0.121.0-beta.2", "model": None}
    claude = {"path": app.runner.claude_bin, "version": "2.1.43", "model": None}

    status, config, _ = request(app, "GET", "/api/config")
    assert status == 200 and config["agent"] == "codex" and config["agent_status"] == codex
    assert config["claude"] == claude["path"]
    who = request(app, "GET", "/api/whoami")[1]
    assert who["slack"] == "ok" and who["claude"] == {"path": claude["path"], "version": claude["version"]}

    settings = "/api/agent-settings"
    assert request(app, "GET", settings)[1]["agent_status"] == codex
    status, saved, _ = request(app, "POST", settings, body={"agent": "claude", "model": "sonnet"})
    assert status == 200 and saved["agent"] == "claude"
    assert saved["agent_status"] == claude | {"model": "sonnet"}
    assert request(app, "GET", "/api/config")[1]["agent_status"] == saved["agent_status"]
    assert request(app, "POST", settings, body={"agent": "claude", "model": ""})[1]["agent_status"] == claude


@pytest.mark.parametrize("failure", ["missing", "unrecognized", "nonzero", "timeout"])
def test_agent_status_distinguishes_a_missing_cli_from_an_unknown_version(codex_app, monkeypatch, failure):
    app, _ = codex_app
    binary = app.runner.adapters["codex"].binary
    if failure == "missing":
        monkeypatch.setattr(app.runner.adapters["codex"], "executable", lambda: None)
    else:
        def version(argv, **kwargs):
            assert argv == [binary, "--version"]
            if failure == "timeout":
                raise subprocess.TimeoutExpired(argv, kwargs["timeout"])
            return subprocess.CompletedProcess(argv, 1 if failure == "nonzero" else 0,
                                               stdout="codex-cli 1.2.3" if failure == "nonzero" else "unknown")

        monkeypatch.setattr(subprocess, "run", version)
    status, config, _ = request(app, "GET", "/api/config")
    assert status == 200 and config["agent"] == "codex"
    assert config["agent_status"] == {"path": None if failure == "missing" else binary, "version": None, "model": None}


def test_codex_approvals_questions_and_resume(codex_app):
    app, _ = codex_app
    run = start(app, "상호작용")
    wait(run, lambda: len(run.approvals) == 1)
    entry = next(iter(run.approvals.values()))
    assert json.loads(entry["detail"])["command"] == "echo synthetic"
    assert entry["single_use"] and entry["status"] == "pending"
    path = f"/api/runs/{run.id}/approvals"
    assert request(app, "POST", path + f"/{entry['id']}", body={"decision": "allow_always"})[0] == 400
    assert request(app, "POST", "/api/approvals/auto", body={"on": True})[0] == 200
    assert entry["status"] == "pending"
    assert request(app, "POST", path + f"/{entry['id']}", body={"decision": "allow"})[0] == 200
    wait(run, lambda: len(run.approvals) == 2)
    other = list(run.approvals)[-1]
    assert request(app, "POST", path + f"/{other}", body={"decision": "deny"})[0] == 200
    wait(run, lambda: len(run.questions) == 1)
    path = f"/api/runs/{run.id}/questions"
    question = next(iter(run.questions.values()))
    assert question["choices"] == ["첫째"]
    assert request(app, "POST", path + f"/{question['id']}", body={"answer": "첫째"})[0] == 200
    wait(run, lambda: len(run.questions) == 2)
    other = list(run.questions)[-1]
    assert request(app, "POST", path + f"/{other}", body={"answer": "격리 답변"})[0] == 200
    wait(run, lambda: run.closed)
    assert run.status == "done" and run.result == "Codex 답변"
    resumed = start(app, "후속", run.session)
    wait(resumed, lambda: resumed.closed)
    assert resumed.status == "done" and resumed.session == run.session and resumed.parent == run.id


def test_codex_timeout_cancellation_and_policy_failure(codex_app, monkeypatch):
    app, _ = codex_app
    timeout = start(app, "제한시간")
    wait(timeout, lambda: timeout.closed)
    assert any(e["kind"] == "question_done" and e["reason"] == "timeout" for e in timeout.events)
    cancel = start(app, "취소")
    wait(cancel, lambda: bool(cancel.approvals))
    assert request(app, "POST", f"/api/runs/{cancel.id}/cancel", body={})[0] == 200
    wait(cancel, lambda: cancel.closed)
    assert cancel.status == "cancelled"
    assert any(e["kind"] == "approval_done" and e["reason"] == "run_ended" for e in cancel.events)
    monkeypatch.setenv("FAKE_CODEX_BAD_POLICY", "1")
    failed = start(app, "정책 오류")
    wait(failed, lambda: failed.closed)
    assert failed.status == "failed" and "권한 정책" in failed.result


def test_codex_ask_compose_send_saved_self_dm(codex_app):
    app, claude_calls = codex_app
    assert request(app, "GET", "/api/config")[1]["agent"] == "codex"
    ask = start(app, "합성 Slack 스레드의 질문과 답글")
    wait(ask, lambda: ask.closed)
    assert ask.status == "done" and ask.engine == "codex"
    adapter_root = f"/api/runs/{ask.id}"
    status, compose, _ = request(app, "POST", adapter_root + "/slack-compose", body={})
    composing = app.runner.runs[compose["id"]]
    assert status == 201 and compose["phase"] == "compose" and compose["agent"] == "claude"
    wait(composing, lambda: composing.closed)
    assert composing.result == "격리 DM\n\n**✦ dougle**"
    dm = add_destinations(app)["내 DM"]
    payload = {"destinations": [dm], "text": composing.result}
    status, sending, _ = request(app, "POST", adapter_root + "/slack-send", body=payload)
    child = app.runner.runs[sending["id"]]
    assert status == 201 and sending["parent"] == ask.id and sending["agent"] == "claude"
    wait(child, lambda: child.closed)
    compose_args, send_args = claude_calls()
    assert "--resume" not in compose_args and "--resume" not in send_args
    assert "Codex 답변" not in send_args[send_args.index("-p") + 1]
    link = "https://example.slack.com/archives/DTEST001/p1796370824816579"
    assert json.loads(child.result) == {"t1": link}
    delivery = request(app, "GET", adapter_root)[1]["sends"]
    assert len(delivery) == 1 and delivery[0]["destination"]["id"] == dm and delivery[0]["permalink"] == link
    assert delivery[0]["kind"] == "slack_send"
    assert request(app, "POST", adapter_root + "/slack-send", body=payload)[:2] == (409, {"error": "already_sent"})
    restored = Runner(workdir=app.runner.workdir, store=app.runner.store)
    assert restored.runs[ask.id].summary()["sends"] == delivery


def test_publish_keeps_claude_preparation_and_confirmation_gates(codex_app):
    app, calls = codex_app
    prepared = app.runner.start("publish", "합성 저장소")
    wait(prepared, lambda: prepared.closed)
    args = calls()[-1]
    assert prepared.engine == "claude"
    assert "Bash(git push:*)" in args[args.index("--disallowedTools") + 1]
    assert json.loads(args[args.index("--settings") + 1])["permissions"]["ask"] == ["Bash(gh api:*)"]
    confirmed = app.runner.confirm_publish(prepared.id)
    wait(confirmed, lambda: confirmed.closed)
    assert calls()[-1][calls()[-1].index("--resume") + 1] == prepared.session


QNA = {"request_id": "CTEST0001:1700000000.000001", "agent": "codex", "input": "QNA_TEST", "source": "3qna 자동화"}
DM_LINK = "https://marketkurly.slack.com/archives/DTEST001/p1700000001000002"


@pytest.fixture
def qna_app(codex_app, tmp_path, monkeypatch):
    app, calls = codex_app
    add_destinations(app)
    command = tmp_path / "fake dm"
    log = tmp_path / "deliveries"
    command.write_text(f"""#!{sys.executable}
import json, sys, os
assert len(sys.argv) == 1
with open({str(log)!r}, 'a') as out:
    print(json.dumps(json.load(sys.stdin)), file=out)
print(json.dumps({{"link": os.getenv("FAKE_LINK", {DM_LINK!r})}}))
""")
    command.chmod(0o700)
    monkeypatch.setenv("DOUGLE_SELF_DM_COMMAND", str(command))
    return app, calls, log


@pytest.mark.parametrize("agent", ["claude", "codex"])
def test_qna_one_post(qna_app, agent, monkeypatch):
    app, calls, log = qna_app
    if agent == "claude":
        (log.parent / "gui" / "self-dm-command").write_text(str(log.parent / "fake dm") + "\n")
        monkeypatch.delenv("DOUGLE_SELF_DM_COMMAND")
    body = dict(QNA, agent=agent)
    status, response, _ = request(app, "POST", "/api/qna", body=body)
    assert status == 200 and response["status"] == "sent" and response["link"] == DM_LINK
    assert response["text"] == "격리 DM\n\n**✦ dougle**"
    assert json.loads(log.read_text()) == {"text": response["text"], "target": "UME00001"}
    assert app.runner.agent.name == "codex"
    for key in ("ask_run", "compose_run"):
        run = app.runner.runs[response[key]]
        assert run.unattended and not run.questions and not run.approvals
        assert not any(event["kind"] == "approval_auto" for event in run.events)
    if agent == "claude":
        ask_args, compose_args = calls()
        for args in (ask_args, compose_args):
            assert "GUI 사용자에게 질문하거나 답변을 기다리지 마세요" in args[args.index("--append-system-prompt") + 1]
            assert "ask_user" not in args[args.index("--allowedTools") + 1]
            assert "ask_user" in args[args.index("--disallowedTools") + 1]
            assert "slack_send_message" in args[args.index("--disallowedTools") + 1]
            assert "slack_send_message" not in args[args.index("--allowedTools") + 1]
        assert "--resume" in compose_args
    else:
        assert not calls()
    app.runner = Runner(workdir=app.runner.workdir, store=app.runner.store)
    ask, compose, send = [app.runner.runs[response[key + "_run"]] for key in ("ask", "compose", "send")]
    assert ask.engine == compose.engine == send.engine == agent
    assert ask.source == QNA["source"] and compose.parent == send.parent == ask.id
    assert compose.phase == "compose" and send.phase == "send" and send.status == "done"
    assert ask.summary()["sends"][0]["permalink"] == DM_LINK and json.loads(send.result) == {"t1": DM_LINK}
    assert request(app, "POST", "/api/qna", body=body)[:2] == (200, response)
    assert request(app, "POST", "/api/qna", body=dict(body, input="changed"))[0] == 409
    assert len(log.read_text().splitlines()) == 1


def test_qna_local_only(qna_app):
    app, _, log = qna_app
    app.remote_hosts = ("mobile.ts.net",)
    for headers in ({"Host": "mobile.ts.net"}, {"X-Forwarded-For": "127.0.0.1"}, {"Tailscale-User-Login": "x"},
                    {"Origin": f"http://127.0.0.1:{app.port}"}, {"Sec-Fetch-Site": "same-origin"}):
        assert request(app, "POST", "/api/qna", body=QNA, headers=headers)[0] == 403
    app.token = "secret"
    assert request(app, "POST", "/api/qna", body=QNA)[0] == 401
    assert not app.runner.runs and not log.exists()


def test_qna_rejects_untrusted_settings_and_payload(qna_app, monkeypatch):
    app, _, log = qna_app
    for changes in ({"target": "UOTHER"}, {"agent": "other"}, {"source": "other"}, {"request_id": "../x"}):
        assert request(app, "POST", "/api/qna", body=QNA | changes)[0] == 400
    app.destinations.change("add", {"type": "user", "name": "두 번째", "target": "UOTHER", "self": True})
    assert request(app, "POST", "/api/qna", body=QNA)[0] == 409
    monkeypatch.setenv("DOUGLE_SELF_DM_COMMAND", "relative --flag")
    assert request(app, "POST", "/api/qna", body=QNA)[0] == 503
    assert not app.runner.runs and not log.exists()


@pytest.mark.parametrize("unsafe", ["unsigned", "write"])
def test_qna_no_delivery(qna_app, monkeypatch, unsafe):
    app, _, log = qna_app
    if unsafe == "write":
        monkeypatch.setenv("FAKE_SLACK_WRITE", "1")
    response = request(app, "POST", "/api/qna", body=dict(QNA, input="서명 없음"))
    assert response[1]["error"] == ("qna_run_failed" if unsafe == "write" else "slack_signature_required")
    assert not log.exists()


def test_qna_no_retry_after_bad_receipt(qna_app, monkeypatch):
    app, _, log = qna_app
    monkeypatch.setenv("FAKE_LINK", DM_LINK.replace("/D", "/C"))
    assert request(app, "POST", "/api/qna", body=QNA)[:2] == (502, {"error": "delivery_uncertain"})
    app.runner = Runner(workdir=app.runner.workdir, store=app.runner.store)
    assert request(app, "POST", "/api/qna", body=QNA)[0] == 409
    assert len(log.read_text().splitlines()) == 1
    ask, compose, send = sorted(app.runner.runs.values(), key=lambda run: run.created)
    assert ask.summary()["sends"][0]["kind"] == "slack_send_uncertain" and send.status == "failed"


def test_qna_waits_for_manual_and_rejects_duplicate(qna_app, monkeypatch):
    app, _, log = qna_app
    manual = app.runner.start("ask", "취소")
    waiting = threading.Event()
    original = app.runner.slot.wait_for

    def observe(*args):
        waiting.set()
        return original(*args)

    monkeypatch.setattr(app.runner.slot, "wait_for", observe)
    responses = []
    worker = threading.Thread(target=lambda: responses.append(request(app, "POST", "/api/qna", body=QNA)))
    worker.start()
    assert waiting.wait(3) and worker.is_alive() and not log.exists()
    app.runner.cancel(manual.id)
    duplicate = request(app, "POST", "/api/qna", body=QNA)
    worker.join(5)
    assert sorted([responses[0][0], duplicate[0]]) in ([200, 409], [200, 200])
    assert len(log.read_text().splitlines()) == 1


def test_qna_manual_wait_timeout(qna_app, monkeypatch):
    app, _, log = qna_app
    monkeypatch.setattr("dougle_gui.runs.QNA_WAIT_SECONDS", 0)
    manual = app.runner.start("ask", "취소")
    try:
        assert request(app, "POST", "/api/qna", body=QNA)[:2] == (503, {"error": "qna_wait_timeout"})
        assert not log.exists() and not manual.cancel_requested
    finally:
        app.runner.cancel(manual.id)
        wait(manual, lambda: manual.closed)


def test_qna_fails_closed_if_destination_changes(qna_app, monkeypatch):
    app, _, log = qna_app
    compose = app.runner.compose_slack

    def change_destination(run_id):
        entry = next(d for d in app.destinations.list()["destinations"] if d["self"])
        app.destinations.change("remove", entry)
        app.destinations.change("add", {"name": "다른 DM", "type": "user", "self": True, "target": "UOTHER"})
        return compose(run_id)

    monkeypatch.setattr(app.runner, "compose_slack", change_destination)
    assert request(app, "POST", "/api/qna", body=QNA)[:2] == (409, {"error": "qna_settings_changed"})
    assert not log.exists()

def test_codex_investigation_stays_out_of_saved_answer(codex_app, tmp_path):
    app, _ = codex_app
    run = start(app, "TEST_SCREEN")
    wait(run, lambda: run.closed)
    assert run.result == "Codex 답변"
    assert "private-scene" not in (tmp_path / "runs" / f"{run.id}.json").read_text()
    assert "private-scene" not in json.dumps(request(app, "GET", f"/api/runs/{run.id}")[1])
    path = f"/api/runs/{run.id}/events"
    assert b"private-scene" not in request(app, "GET", path)[1]
    assert b"private-scene" in request(app, "GET", path + "?view=1")[1]
    assert b"private-scene" not in request(app, "GET", path + "?view=1")[1]
