import json
import stat
import sys
import textwrap
import threading
from pathlib import Path

import pytest

from dougle_gui.runs import Runner
from dougle_gui.server import App, serve
from dougle_gui.store import Store

from .helpers import TOKEN


@pytest.fixture(autouse=True)
def isolate_personal_slack(monkeypatch):
    monkeypatch.delenv("DOUGLE_MANUAL_SLACK_COMMAND", raising=False)
    monkeypatch.delenv("DOUGLE_SELF_DM_COMMAND", raising=False)


TOPIC = """\
# 입하 확정
Imported-From: example/knowledge@abc1234 knowledge/receiving/topics/receiving.md
Local-Freshness: all claims needs_recheck (imported 2026-01-01T00:00:00Z)
About: 입하 확정의 조건과 기록 흐름

## Claims
### C01 — 저장 위치 (observed)
Statement: 확정 결과는 receipt 테이블에 저장됩니다.
Evidence: [S001](../sources/S001.md), src/ReceiptService.java
Freshness: current_at_observation

### C02 — 취소 조건 (reported: S002)
확정 뒤에는 취소할 수 없다는 보고와 코드가 충돌합니다 (unresolved).
"""

LOCAL_TOPIC = """\
# 회송 메일
Sources: [S002](../sources/S002.md). Observed: 2026-01-02. Freshness: current_at_observation.

## Claims
## C01 — 발송 시각
Provenance: observed
승인 다음 날 09:00 에 회송 안내 메일을 예약합니다.
"""

SOURCE = """\
# S001 — Receiving service
Location: /work/example-receiving
State: partial
Observed: 2026-01-01T00:00:00Z
Related topics: [receiving](../knowledge/receiving.md)
"""


@pytest.fixture
def store_root(tmp_path: Path) -> Path:
    root = tmp_path / "dougle"
    (root / "knowledge").mkdir(parents=True)
    (root / "sources").mkdir()
    (root / "index.md").write_text("# Dougle index\n", encoding="utf-8")
    (root / "knowledge" / "receiving.md").write_text(TOPIC, encoding="utf-8")
    (root / "knowledge" / "rts-mail.md").write_text(LOCAL_TOPIC, encoding="utf-8")
    (root / "sources" / "S001.md").write_text(SOURCE, encoding="utf-8")
    (root / "sources" / "S002.md").write_text("# S002 — Slack\nState: read\n", encoding="utf-8")
    sharing = root / "sharing" / "example"
    sharing.mkdir(parents=True)
    (sharing / "binding.md").write_text(
        "# binding\nRepository: github.com/example/knowledge (private; note)\nBranch: main\n"
        "Package path: knowledge/receiving/\nProject-ID: receiving\n"
        "Last fully merged commit: abc1234def\nLast published commit: none (never published)\n"
        "Pending operation: none\n",
        encoding="utf-8",
    )
    (sharing / "operation.md").write_text("# Operation — fetch example\nStatus: completed 2026-01-01T00:00:00Z\n", encoding="utf-8")
    legacy = root / "workspaces" / "old" / "topics"
    legacy.mkdir(parents=True)
    (legacy / "receiving.md").write_text("# 옛 입하 노트\n## C01 — 옛 규칙\n내용\n", encoding="utf-8")
    schedule = root / "schedules" / "m1"
    (schedule / "inquiries").mkdir(parents=True)
    (schedule / "monitor.md").write_text("Channel: #qna\nStatus: active\n", encoding="utf-8")
    (schedule / "inquiries" / "a.md").write_text("State: awaiting_approval\n", encoding="utf-8")
    (schedule / "inquiries" / "b.md").write_text("State: sent\n", encoding="utf-8")
    return root


FAKE = """\
#!{python}
import json, os, shlex, subprocess, sys, time
args = sys.argv[1:]
if args == ["--version"]:
    print("2.1.43 (Claude Code)")
    sys.exit()
with open({log!r}, "a", encoding="utf-8") as fh:
    fh.write(json.dumps(args) + "\\n")
prompt = args[args.index("-p") + 1]
def out(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)
out({{"type": "system", "subtype": "init", "session_id": "11111111-2222-3333-4444-555555555555"}})
if "GUI 전용 확인입니다" in prompt and "FAKE_PUBLISH_SPEC" in os.environ:
    out({{"type":"result", "subtype":"success", "result":os.environ["FAKE_PUBLISH_SPEC"]}})
    sys.exit(0)
failure = os.environ.get("FAKE_QNA_FAILURE")
if failure:
    if failure == "write":
        out({{"type": "assistant", "message": {{"content": [{{"type": "tool_use", "id": "attempt",
             "name": "mcp__claude_ai_Slack__slack_send_message", "input": {{}}}}]}}}})
    if failure == "ambiguous":
        out({{"type": "rate_limit_event", "rate_limit_info": {{"status": "rejected"}}}})
        out({{"type": "assistant", "message": {{"content": [{{"type": "text", "text": "You've hit your limit"}}]}}}})
        print("Rate limit exceeded", file=sys.stderr)
    if failure in ("limit", "write", "cancel", "timeout"):
        out({{"type": "assistant", "error": "rate_limit", "message": {{"content": []}}}})
    out({{"type": "result", "subtype": "success", "is_error": True,
         "result": "You've hit your limit · resets 7pm" if failure == "notice" else "CLI_FAILURE_ONLY"}})
    if failure in ("cancel", "timeout"):
        time.sleep(30)
    sys.exit(1)
if "SLOW" in prompt:
    time.sleep(30)
out({{"type": "assistant", "message": {{"content": [
    {{"type": "tool_use", "name": "Read", "input": {{"file_path": "/home/x/.dougle/index.md"}}}}]}}}})
out({{"type": "user", "message": {{"content": [
    {{"type": "tool_result", "is_error": True, "content": "denied"}}]}}}})
print("warning line", file=sys.stderr, flush=True)
out({{"type": "assistant", "message": {{"content": [{{"type": "text", "text": "답변 초안"}}]}}}})
if "SENDS_TOO" in prompt:
    # Three send calls: one sent with its link, one refused by the hook, one whose result has no link.
    send = "mcp__claude_ai_Slack__slack_send_message"
    for i, channel in enumerate(("UME00001", "CQNA0001", "UME00001")):
        out({{"type": "assistant", "message": {{"content": [{{"type": "tool_use", "id": f"toolu_{{i}}", "name": send,
             "input": {{"channel_id": channel, "message": "답\\n\\n**✦ dougle**"}}}}]}}}})
    out({{"type": "user", "message": {{"content": [
        {{"type": "tool_result", "tool_use_id": "toolu_0",
          "content": [{{"type": "text", "text": "Message sent: https://kurly.slack.com/archives/D0123ABCD/p1796370824816579"}}]}},
        {{"type": "tool_result", "tool_use_id": "toolu_1", "is_error": True,
          "content": "PreToolUse:mcp hook error: denied this tool"}},
        {{"type": "tool_result", "tool_use_id": "toolu_2", "content": "ok"}}]}}}})
if "FAIL" in prompt:
    out({{"type": "result", "subtype": "error_during_execution", "is_error": True, "result": "",
         "session_id": "11111111-2222-3333-4444-555555555555"}})
    sys.exit(1)
if "--no-session-persistence" in args and ("격리 DM" in prompt or os.getenv("FAKE_CLAUDE_QNA")):
    tool = "mcp__claude_ai_Slack__slack_send_message"
    hook = json.loads(args[args.index("--settings") + 1])["hooks"]["PreToolUse"][0]["hooks"][0]
    given = {{"channel_id": "UME00001", "message": "격리 DM\\n\\n**✦ dougle**", "unfurl_app_links": False}}
    if os.getenv("FAKE_CLAUDE_QNA"):
        given["message"] = prompt.split("--- 메시지 시작 ---\\n")[1].split("\\n--- 메시지 끝 ---")[0]
    attempt = lambda payload: subprocess.run(shlex.split(hook["command"]), text=True, capture_output=True,
        input=json.dumps({{"tool_name": tool, "tool_input": payload, "tool_use_id": "toolu_approved"}}), check=True).stdout
    assert json.loads(attempt(dict(given, channel_id="UOTHER01")))["hookSpecificOutput"]["permissionDecision"] == "deny"
    assert json.loads(attempt(dict(given, reply_broadcast=True)))["hookSpecificOutput"]["permissionDecision"] == "deny"
    assert json.loads(attempt(dict(given, attachments=[{{"text": "추가 본문"}}])))["hookSpecificOutput"]["permissionDecision"] == "deny"
    assert json.loads(attempt(dict(given, thread_ts="1796370824.816579")))["hookSpecificOutput"]["permissionDecision"] == "deny"
    assert json.loads(attempt(dict(given, message="바뀐 본문\\n\\n**✦ dougle**")))["hookSpecificOutput"]["permissionDecision"] == "deny"
    assert json.loads(attempt(given)) == {{}}
    if os.getenv("FAKE_CLAUDE_QNA"):
        with open(os.path.join(os.environ["HOME"], "deliveries"), "a") as delivery:
            print(json.dumps({{"target": given["channel_id"], "text": given["message"]}}), file=delivery)
    if os.getenv("FAKE_POST_RECEIPT"):
        post = json.loads(args[args.index("--settings") + 1])["hooks"]["PostToolUse"][0]["hooks"][0]
        subprocess.run(shlex.split(post["command"]), text=True, capture_output=True, check=True,
            input=json.dumps({{"tool_name": tool, "tool_input": given, "tool_use_id": "toolu_approved",
                "hook_event_name": "PostToolUse", "tool_response": {{"permalink": os.getenv("FAKE_POST_RECEIPT")}}}}))
    assert json.loads(attempt(given))["hookSpecificOutput"]["permissionDecision"] == "deny"
    out({{"type": "assistant", "message": {{"content": [{{"type": "tool_use", "id": "toolu_approved",
        "name": tool, "input": given}}]}}}})
    out({{"type": "user", "message": {{"content": [{{"type": "tool_result", "tool_use_id": "toolu_approved",
        "content": ("ok" if os.getenv("FAKE_NO_LINK") else "https://marketkurly.slack.com/archives/DTEST001/p1700000001000002" if os.getenv("FAKE_CLAUDE_QNA")
                    else "https://example.slack.com/archives/DTEST001/p1796370824816579")}}]}}}})
elif "--no-session-persistence" in args:
    # A plausible final answer without a successful connector receipt cannot confirm delivery.
    out({{"type": "result", "subtype": "success", "result":
         '{{"t1": "https://example.slack.com/archives/DTEST001/p1796370824816579"}}'}})
    sys.exit(0)
if "아래 Slack 문의 글에" in prompt and "무인 자동 Q&A" in args[args.index("--append-system-prompt") + 1]:
    if os.getenv("FAKE_PROGRESS"):
        out({{"type": "assistant", "message": {{"content": [
            {{"type": "text", "text": "진행 상황을 말씀드리면, 지시서 삭제 조건을 코드와 데이터에서 확인하고 있습니다."}},
            {{"type": "tool_use", "id": "private-id", "name": "Glob", "input": {{"pattern": "private-*.kt"}}}}]}}}})
        out({{"type": "user", "message": {{"content": [{{"type": "tool_result", "tool_use_id": "private-id",
             "is_error": True, "content": "timed out private-result"}}]}}}})
    mode = os.getenv("FAKE_READ")
    if mode != "missing":
        out({{"type": "assistant", "message": {{"content": [{{"type": "tool_use", "id": "read",
             "name": "mcp__claude_ai_Slack__slack_read_thread", "input": {{"channel_id": "C1234567",
             "thread_ts": "1700000000.000002" if mode == "wrong" else "1700000000.000001"}}}}]}}}})
        out({{"type": "user", "message": {{"content": [{{"type": "tool_result", "tool_use_id": "read",
             "is_error": mode == "error", "content": mode or "합성 원문과 댓글"}}]}}}})
for i, (sql, error) in enumerate(json.loads(os.getenv("FAKE_SQL_EVENTS", "[]"))):
    out({{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":str(i),
        "name":"mcp__bigquery-toolbox__execute_sql","input":{{"sql":sql}}}}]}}}})
    out({{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":str(i),
        "is_error":bool(error),"content":error or "hidden-result"}}]}}}})
if "[DOUGLE_GUI_REPLY_V1]" in args[args.index("--append-system-prompt") + 1]:
    if os.getenv("FAKE_QNA_WRITE"):
        # The investigation itself posts somewhere; unattended Q&A no longer blocks the tool.
        out({{"type": "assistant", "message": {{"content": [{{"type": "tool_use", "id": "toolu_write",
             "name": "mcp__claude_ai_Slack__slack_send_message",
             "input": {{"channel_id": "COTHER01", "message": "조사 메모\\n\\n**✦ dougle**"}}}}]}}}})
        out({{"type": "user", "message": {{"content": [{{"type": "tool_result", "tool_use_id": "toolu_write",
             "content": "https://marketkurly.slack.com/archives/COTHER01/p1700000009000001"}}]}}}})
    packet = os.getenv("FAKE_QNA_BODY", json.dumps({{"conclusion": "격리 DM입니다."}}))
    out({{"type": "assistant", "message": {{"content": [{{"type": "text", "text": packet}}]}}}})
    print(packet, file=sys.stderr, flush=True)
    denied = [{{"tool_name": "Bash", "tool_input": {{"command": "echo synthetic"}}}}] * 2 if os.getenv("FAKE_QNA_DENY") else []
    if os.getenv("FAKE_DENY_TOOL"):
        denied.append({{"tool_name": os.getenv("FAKE_DENY_TOOL"), "tool_input": {{"file_id": "FPRIVATE01"}}}})
    if os.getenv("FAKE_DENIED_READ"):
        denied.extend([
            {{"tool_name": "mcp__claude_ai_Google_Cloud_BigQuery__execute_sql_readonly", "tool_input": {{"query": "SELECT 1"}}}},
            {{"tool_name": "mcp__bigquery-toolbox__execute_sql", "tool_input": {{"sql": "SELECT 1"}}}},
        ])
        if os.getenv("FAKE_DENIED_READ") == "git":
            denied.append({{"tool_name": "Bash", "tool_input": {{"command": "cd /example && git cat-file -t HEAD"}}}})
    out({{"type": "result", "subtype": "success", "result": packet, "permission_denials": denied}})
    sys.exit(0)
out({{"type": "result", "subtype": "success", "is_error": False, "result": "최종 답변입니다.",
     "session_id": "11111111-2222-3333-4444-555555555555", "total_cost_usd": 0.0123, "num_turns": 3,
     "permission_denials": [] if os.getenv("FAKE_NO_LINK") else [{{"tool_name": "Bash", "tool_input": {{"command": "aws s3 ls"}}}}]}})
if "LINGER" in prompt:
    time.sleep(1.5)
    out({{"type": "assistant", "message": {{"content": [{{"type": "text", "text": "백그라운드 결과"}}]}}}})
    out({{"type": "result", "subtype": "success", "is_error": False, "result": "다음 턴",
         "session_id": "11111111-2222-3333-4444-555555555555", "total_cost_usd": 0.02, "num_turns": 1}})
"""


@pytest.fixture
def fake_claude(tmp_path: Path):
    log = tmp_path / "claude-calls.jsonl"
    path = tmp_path / "fake-claude"
    path.write_text(textwrap.dedent(FAKE.format(python=sys.executable, log=str(log))), encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)

    def calls():
        if not log.exists():
            return []
        return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]

    return path, calls


@pytest.fixture
def server(store_root, fake_claude, tmp_path):
    binary, calls = fake_claude
    app = App(Store(store_root), Runner(claude_bin=str(binary), workdir=tmp_path),
              token=TOKEN)
    httpd = serve(app)
    thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    thread.start()
    yield app, calls
    app.runner.shutdown()
    httpd.shutdown()
    httpd.server_close()


@pytest.fixture
def open_server(store_root, fake_claude, tmp_path):
    binary, calls = fake_claude
    app = App(Store(store_root), Runner(claude_bin=str(binary), workdir=tmp_path))
    httpd = serve(app)
    threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
    yield app, calls
    app.runner.shutdown()
    httpd.shutdown()
    httpd.server_close()
