import time

import pytest

from dougle_gui.runs import (
    DEFAULT_ALLOWED_TOOLS,
    GUI_NOTE_NO_ASK,
    PUBLISH_PREPARE_BLOCKED,
    PUBLISH_PREPARE_NOTE,
    RunError,
    Runner,
    build_prompt,
    build_removal,
    translate,
)


def wait(run, timeout=10):
    deadline = time.time() + timeout
    while run.status == "running" and time.time() < deadline:
        time.sleep(0.05)
    with run.cond:
        while not run.events or run.events[-1]["kind"] != "exit":
            if not run.cond.wait(max(0.0, deadline - time.time())):
                break
    return run


def test_default_tools_allow_read_helpers_used_in_compound_commands():
    for rule in ("Bash(cd:*)", "Bash(cat:*)", "Bash(diff:*)", "Bash(git:*)", "Write(~/.dougle/**)"):
        assert rule in DEFAULT_ALLOWED_TOOLS
    assert not any(rule.startswith(("Bash(rm", "Bash(sed", "Bash(curl")) for rule in DEFAULT_ALLOWED_TOOLS)


def test_prompts_invoke_dougle_skills():
    assert build_prompt("ask", "회송  흐름\n알려 줘") == "/dougle:dougle-ask 회송 흐름 알려 줘"
    assert build_prompt("connect", "~/repo").startswith("/dougle:dougle-connect ~/repo")
    assert build_prompt("fetch", "https://x").startswith("/dougle:dougle-fetch https://x")
    assert build_prompt("publish", "https://x").startswith("/dougle:dougle-publish https://x")
    with pytest.raises(RunError):
        build_prompt("delete", "x")


def test_translate_maps_stream_json_events():
    assert translate('{"type":"system","subtype":"init","session_id":"s1"}') == [{"kind": "session", "session": "s1"}]
    events = translate(
        '{"type":"assistant","message":{"content":[{"type":"text","text":"hi"},'
        '{"type":"tool_use","name":"Bash","input":{"command":"git   status"}}]}}'
    )
    assert events == [{"kind": "text", "text": "hi"}, {"kind": "tool", "name": "Bash", "detail": "git status"}]
    assert translate("not json") == [{"kind": "log", "text": "not json"}]
    assert translate("") == []


def test_ask_run_streams_progress_and_result(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    run = wait(runner.start("ask", "회송 흐름"))
    assert run.status == "done"
    assert run.session == "11111111-2222-3333-4444-555555555555"
    assert run.result == "최종 답변입니다."
    assert run.cost == 0.0123 and run.turns == 3
    assert run.denials == [{"tool": "Bash", "detail": "aws s3 ls"}]
    kinds = [e["kind"] for e in run.events]
    for expected in ("session", "tool", "tool_error", "text", "result", "exit"):
        assert expected in kinds
    assert any(e["kind"] == "stderr" for e in run.events)
    argv = calls()[0]
    assert argv[argv.index("-p") + 1] == "/dougle:dougle-ask 회송 흐름"
    assert argv[argv.index("--allowedTools") + 1] == ",".join(DEFAULT_ALLOWED_TOOLS)
    # Nobody can answer AskUserQuestion in a one-shot run; without the GUI channel the model is told to stop and report.
    assert argv[argv.index("--disallowedTools") + 1] == "AskUserQuestion" and "--resume" not in argv
    assert argv[argv.index("--append-system-prompt") + 1] == GUI_NOTE_NO_ASK
    assert ["--output-format", "stream-json"] == argv[argv.index("--output-format"):argv.index("--output-format") + 2]


def test_follow_up_ask_resumes_session(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    first = wait(runner.start("ask", "첫 질문"))
    second = wait(runner.start("ask", "이어서", session=first.session))
    argv = calls()[1]
    assert argv[argv.index("--resume") + 1] == first.session
    assert second.parent == first.id and second.summary()["root"] == first.id
    third = wait(runner.start("ask", "또 이어서", session=second.session))
    assert third.parent == second.id and third.summary()["root"] == first.id
    assert wait(runner.start("ask", "새 대화")).parent is None
    with pytest.raises(RunError) as err:
        runner.start("connect", "~/repo", session=first.session)
    assert err.value.code == "resume_not_allowed"


def test_run_stays_running_between_turns_until_exit(fake_claude, tmp_path):
    binary, _ = fake_claude
    run = Runner(claude_bin=str(binary), workdir=tmp_path).start("ask", "LINGER")
    deadline = time.time() + 10
    while not run.result and time.time() < deadline:
        time.sleep(0.05)
    assert run.result == "최종 답변입니다." and run.status == "running"
    wait(run)
    assert run.status == "done" and run.result == "다음 턴"


def test_failed_result_marks_run_failed(fake_claude, tmp_path):
    binary, _ = fake_claude
    run = wait(Runner(claude_bin=str(binary), workdir=tmp_path).start("ask", "FAIL"))
    assert run.status == "failed"
    assert {k: run.events[-1][k] for k in ("kind", "code", "status")} == {"kind": "exit", "code": 1, "status": "failed"}
    assert run.finished is not None and run.summary()["finished"] == run.finished


def test_only_one_run_at_a_time_and_cancel(fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    slow = runner.start("connect", "SLOW")
    with pytest.raises(RunError) as err:
        runner.start("ask", "다른 질문")
    assert err.value.code == "another_run_active" and err.value.status == 409
    runner.cancel(slow.id)
    wait(slow)
    assert slow.status == "cancelled"
    assert wait(runner.start("ask", "이제 가능")).status == "done"


def test_publish_prepare_blocks_remote_writes_then_confirm_resumes(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge"))
    assert prepare.phase == "prepare" and prepare.status == "done"
    argv = calls()[0]
    assert argv[argv.index("--disallowedTools") + 1].startswith(",".join(PUBLISH_PREPARE_BLOCKED))
    assert "원격 저장소에 쓰지 마세요" in argv[argv.index("-p") + 1]
    blocked = argv[argv.index("--disallowedTools") + 1].split(",")
    assert {"Bash(git push:*)", "Bash(gh repo create:*)"} <= set(blocked)
    assert "Bash(gh repo:*)" not in blocked  # read-only `gh repo view` stays allowed
    # Without an approval channel, calls that would be asked about are denied instead.
    assert "Bash(gh api:*)" in blocked and "--settings" not in argv
    confirm = wait(runner.confirm_publish(prepare.id))
    assert confirm.phase == "confirm" and confirm.parent == prepare.id
    # Both steps are one job in the run list.
    assert prepare.summary()["root"] == prepare.id and confirm.summary()["root"] == prepare.id
    argv = calls()[1]
    assert argv[argv.index("--disallowedTools") + 1] == "AskUserQuestion"
    assert argv[argv.index("--resume") + 1] == prepare.session
    with pytest.raises(RunError) as err:
        runner.confirm_publish(prepare.id)
    assert err.value.code == "already_confirmed"


def test_confirm_requires_finished_publish_preparation(fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    ask = wait(runner.start("ask", "질문"))
    with pytest.raises(RunError) as err:
        runner.confirm_publish(ask.id)
    assert err.value.code == "not_a_publish_preparation"
    failed = wait(runner.start("publish", "FAIL"))
    with pytest.raises(RunError) as err:
        runner.confirm_publish(failed.id)
    assert err.value.code == "preparation_not_finished"


@pytest.mark.parametrize("text,code", [("", "empty_input"), ("   ", "empty_input"), ("x" * 4001, "input_too_long")])
def test_input_validation(fake_claude, tmp_path, text, code):
    binary, calls = fake_claude
    with pytest.raises(RunError) as err:
        Runner(claude_bin=str(binary), workdir=tmp_path).start("ask", text)
    assert err.value.code == code
    assert calls() == []


def test_missing_claude_binary(tmp_path):
    runner = Runner(claude_bin=str(tmp_path / "missing"), workdir=tmp_path)
    assert runner.claude_path() is None
    with pytest.raises(RunError) as err:
        runner.start("ask", "질문")
    assert err.value.code == "claude_not_found"


def test_source_marks_runs_an_automation_started(fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    assert wait(runner.start("ask", "사람이 낸 질문")).summary()["source"] is None
    assert wait(runner.start("ask", "자동 질문", source="  3qna\n자동화 ")).summary()["source"] == "3qna 자동화"
    for bad in ("x" * 61, "a\u0000b"):
        with pytest.raises(RunError) as err:
            runner.start("ask", "질문", source=bad)
        assert err.value.code == "invalid_source"


@pytest.mark.parametrize("kind", ["connect", "fetch", "remove"])
def test_follow_up_resumes_a_finished_run_of_the_same_kind(fake_claude, tmp_path, kind):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    first = wait(runner.start(kind, "FAIL 처음 요청"))
    assert first.status == "failed" and first.session
    follow = wait(runner.start(kind, "중단된 지점부터  이어서 해 주세요", session=first.session))
    argv = calls()[1]
    assert argv[argv.index("--resume") + 1] == first.session
    # The follow-up is the user's own words to the same session, grouped with the run it continues.
    assert argv[argv.index("-p") + 1] == "중단된 지점부터 이어서 해 주세요"
    assert follow.parent == first.id and follow.summary()["root"] == first.id and follow.phase == "run"
    again = wait(runner.start(kind, "실패 원인을 설명해 주세요", session=follow.session))
    assert again.parent == follow.id and again.summary()["root"] == first.id


def test_follow_up_needs_a_gui_run_of_that_kind_in_the_session(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    with pytest.raises(RunError) as err:
        runner.start("fetch", "이어서", session="11111111-2222-3333-4444-555555555555")
    assert err.value.code == "resume_not_allowed"
    asked = wait(runner.start("ask", "질문"))
    with pytest.raises(RunError) as err:
        runner.start("connect", "이어서", session=asked.session)
    assert err.value.code == "resume_not_allowed"
    assert len(calls()) == 1


def test_publish_follow_up_stays_a_preparation_and_only_confirm_publishes(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge 에 receiving 지식 패키지를 공유해 주세요"))
    redo = wait(runner.start("publish", "C02 항목을 빼고 다시 준비해 주세요", session=prepare.session))
    assert redo.phase == "prepare" and redo.parent == prepare.id and redo.summary()["root"] == prepare.id
    argv = calls()[1]
    assert argv[argv.index("--resume") + 1] == prepare.session
    assert argv[argv.index("-p") + 1] == f"C02 항목을 빼고 다시 준비해 주세요\n\n{PUBLISH_PREPARE_NOTE}"
    blocked = set(argv[argv.index("--disallowedTools") + 1].split(","))
    assert set(PUBLISH_PREPARE_BLOCKED) <= blocked and "Bash(gh api:*)" in blocked
    # The superseded preparation can no longer be confirmed; the latest one can, once.
    with pytest.raises(RunError) as err:
        runner.confirm_publish(prepare.id)
    assert err.value.code == "already_confirmed"
    confirm = wait(runner.confirm_publish(redo.id))
    assert confirm.phase == "confirm" and confirm.summary()["root"] == prepare.id
    # A follow-up after publishing is again only a preparation, with remote writes blocked.
    after = wait(runner.start("publish", "게시 결과를 다시 확인해 주세요", session=confirm.session))
    assert after.phase == "prepare" and after.parent == confirm.id
    argv = calls()[3]
    assert "Bash(git push:*)" in argv[argv.index("--disallowedTools") + 1].split(",")


def test_removal_request_names_exact_targets_and_action():
    sources = [{"key": "S001", "title": "S001 — Receiving service"}, {"key": "old~S002", "title": "Slack"}]
    packages = [{"id": "example", "repository": "github.com/example/knowledge", "branch": "main",
                 "package": "knowledge/receiving/", "project": "receiving"}]
    text, title = build_removal("delete", sources, packages)
    assert "삭제(더글 기록에서 지우기)" in text and "S001 (S001 — Receiving service); old~S002 (Slack)" in text
    assert "example = github.com/example/knowledge main 브랜치 knowledge/receiving/ (프로젝트 receiving)" in text
    assert "원격 저장소는 바꾸지 마세요" in text
    assert title == "삭제: 소스 S001, old~S002 · 패키지 receiving"
    assert build_removal("disconnect", sources[:1], [])[1] == "연결 해제: 소스 S001"
    assert build_prompt("remove", text).startswith("/dougle:dougle-remove 사용자가 Dougle GUI의 정리 화면에서")
    for args, code in ((("forget", sources, []), "invalid_action"), (("delete", [], []), "empty_selection"),
                       (("delete", sources * 51, []), "too_many_targets")):
        with pytest.raises(RunError) as err:
            build_removal(*args)
        assert err.value.code == code
