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
    respond(turn, data=[{"name": "dougle_gui", "tools": {"ask_user": {}}}], nextCursor=None)
    turn = receive()
assert turn["method"] == "turn/start"
assert turn["params"]["sandboxPolicy"]["networkAccess"] is False
respond(turn, turn={"id": "turn"})
prompt = turn["params"]["input"][0]["text"]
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
send(method="item/completed", params={"threadId": thread, "turnId": "turn",
     "item": {"type": "agentMessage", "text": "Codex 답변"}})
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
