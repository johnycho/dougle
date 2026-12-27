import json
import shlex
import subprocess
import time

import pytest

from dougle_gui import reply
from dougle_gui.runs import (
    DEFAULT_ALLOWED_TOOLS,
    GUI_COMPANION_NOTE,
    GUI_INVESTIGATION_NOTE,
    GUI_NOTE_NO_ASK,
    GUI_VIEW_NOTE,
    PUBLISH_PREPARE_BLOCKED,
    PUBLISH_PREPARE_NOTE,
    SLACK_READ_TOOL,
    SLACK_WRITE_NOTE,
    SLACK_WRITE_TOOLS,
    Run,
    RunError,
    Runner,
    build_prompt,
    build_removal,
    run_snippet,
    search_runs,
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


def test_a_long_question_keeps_its_whole_text_as_the_run_title(fake_claude, tmp_path):
    # The list and the run page show the title whole (wrapped), so it is not cut at a short length.
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    question = "회송 흐름에서 https://wiki.example/pages/" + "a" * 300 + " 문서의 내용을 " + "가" * 600 + " 알려 줘"
    run = wait(runner.start("ask", question))
    assert run.title == question and len(run.title) > 900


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
    assert argv[argv.index("-p") + 1] == f"/dougle:dougle-ask 회송 흐름\n\n{SLACK_WRITE_NOTE}"
    # An ask may write to Slack itself.
    assert argv[argv.index("--allowedTools") + 1] == ",".join((*DEFAULT_ALLOWED_TOOLS, *SLACK_WRITE_TOOLS))
    # Nobody can answer AskUserQuestion in a one-shot run; without the GUI channel the model is told to stop and report.
    assert set(argv[argv.index("--disallowedTools") + 1].split(",")) == {"AskUserQuestion"}
    assert "--resume" not in argv
    assert argv[argv.index("--append-system-prompt") + 1] == (
        GUI_NOTE_NO_ASK + GUI_COMPANION_NOTE + GUI_INVESTIGATION_NOTE + GUI_VIEW_NOTE)
    assert ["--output-format", "stream-json"] == argv[argv.index("--output-format"):argv.index("--output-format") + 2]


def test_follow_up_ask_resumes_session(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    first = wait(runner.start("ask", "첫 질문"))
    second = wait(runner.start("ask", "이어서", session=first.session))
    argv = calls()[1]
    assert argv[argv.index("--resume") + 1] == first.session
    assert set(SLACK_WRITE_TOOLS) <= set(argv[argv.index("--allowedTools") + 1].split(","))
    assert not set(SLACK_WRITE_TOOLS) & set(argv[argv.index("--disallowedTools") + 1].split(","))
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


@pytest.mark.usefixtures("checked_comparison")
def test_publish_prepare_blocks_remote_writes_then_confirm_resumes(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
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
    runner.plan_path(prepare.id).write_text(json.dumps(_plan()))
    confirm = wait(runner.confirm_publish(prepare.id, {"add": ["S001/C01"]}))
    assert confirm.phase == "confirm" and confirm.parent == prepare.id
    # Both steps are one job in the run list.
    assert prepare.summary()["root"] == prepare.id and confirm.summary()["root"] == prepare.id
    argv = calls()[1]
    assert "Bash(git push:*)" in argv[argv.index("--disallowedTools") + 1]
    assert "직접 전송하지 말고" in argv[argv.index("-p") + 1]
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
    runner = Runner(agent_name="claude", claude_bin=str(tmp_path / "missing"), workdir=tmp_path)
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


@pytest.mark.usefixtures("checked_comparison")
def test_publish_follow_up_stays_a_preparation_and_only_confirm_publishes(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge 에 receiving 지식 패키지를 공유해 주세요"))
    redo = wait(runner.start("publish", "C02 항목을 빼고 다시 준비해 주세요", session=prepare.session))
    assert redo.phase == "prepare" and redo.parent == prepare.id and redo.summary()["root"] == prepare.id
    argv = calls()[1]
    assert argv[argv.index("--resume") + 1] == prepare.session
    assert argv[argv.index("-p") + 1].startswith(f"C02 항목을 빼고 다시 준비해 주세요\n\n{PUBLISH_PREPARE_NOTE}")
    blocked = set(argv[argv.index("--disallowedTools") + 1].split(","))
    assert set(PUBLISH_PREPARE_BLOCKED) <= blocked and "Bash(gh api:*)" in blocked
    # The superseded preparation can no longer be confirmed; the latest one can, once.
    with pytest.raises(RunError) as err:
        runner.confirm_publish(prepare.id)
    assert err.value.code == "already_confirmed"
    runner.plan_path(redo.id).write_text(json.dumps(_plan()))
    confirm = wait(runner.confirm_publish(redo.id, {"add": ["S001/C01"]}))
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
    assert "삭제를 확인했습니다. 작업: 삭제." in text and "S001 (S001 — Receiving service); old~S002 (Slack)" in text
    assert "example = github.com/example/knowledge main 브랜치 knowledge/receiving/ (프로젝트 receiving)" in text
    assert "원격 저장소는 바꾸지 마세요" in text
    assert title == "삭제: 소스 S001, old~S002 · 패키지 receiving"
    assert build_prompt("remove", text).startswith("/dougle:dougle-remove 사용자가 Dougle GUI의 정리하기 화면에서")
    for args, code in ((("forget", sources, []), "invalid_action"), (("disconnect", sources, []), "invalid_action"), (("delete", [], []), "empty_selection"),
                       (("delete", sources * 51, []), "too_many_targets")):
        with pytest.raises(RunError) as err:
            build_removal(*args)
        assert err.value.code == code


def _plan(**extra):
    return {"format": "dougle-publish-plan/v1", "repository": "github.com/org/knowledge", "branch": "dougle-knowledge",
            "package": "knowledge/receiving", "remote_commit": "abc123",
            "add": [{"id": "S001/C01", "kind": "claim", "change": "new", "statement": "입고는 검수 후 확정됩니다."},
                    {"id": "S002", "kind": "source", "change": "changed", "statement": "입고 API"}],
            "remove": [],
            "kept": [{"id": "S004/C01", "statement": "팀원이 고친 규칙", "reason": "팀원이 그 뒤 수정함"}],
            "remote_new": 3, **extra}


REMOVALS = [{"id": "S003/C02", "kind": "claim", "statement": "옛 규칙", "reason": "source deleted by the publisher"}]


def _pending_removal(root):
    folder = root / "sharing/team"
    folder.mkdir(parents=True)
    (folder / "binding.md").write_text("- Repository: github.com/org/knowledge\n- Branch: dougle-knowledge\n"
                                       "- Package path: knowledge/receiving/\n")
    notes = folder / "removals.md"
    notes.write_text("## R-op-1\n- ID: S003/C02\n- Kind: claim\n- State: pending\n")
    return notes


@pytest.mark.usefixtures("checked_comparison")
def test_publish_preparation_writes_a_comparison_that_confirm_picks_from(fake_claude, tmp_path):
    import json
    binary, calls = fake_claude
    root = tmp_path / ".dougle"
    _pending_removal(root)
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, write_dir=root, plan_dir=tmp_path / "plans")
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge 에 receiving 공유"))
    argv = calls()[0]
    path = tmp_path / "plans" / f"{prepare.id}.json"
    # The prompt names this run's plan file, and only that file may be written outside the store.
    assert str(path) in argv[argv.index("-p") + 1]
    assert f"Write(/{path})" in argv[argv.index("--allowedTools") + 1].split(",")
    with pytest.raises(RunError) as err:
        runner.plan(prepare.id)
    assert err.value.code == "plan_not_found"
    path.write_text(json.dumps(_plan(remove=REMOVALS)), encoding="utf-8")
    plan = runner.plan(prepare.id)
    assert [i["id"] for i in plan["add"]] == ["S001/C01", "S002"] and plan["remove"][0]["id"] == "S003/C02"
    assert plan["kept"][0]["reason"] == "팀원이 그 뒤 수정함" and plan["remote_new"] == 3
    # Kept items and IDs outside the comparison cannot be picked; an empty pick publishes nothing.
    for selection, code in (({"add": [], "remove": ["S004/C01"]}, "invalid_selection"),
                            ({"add": ["S999/C01"]}, "invalid_selection"),
                            ({"add": [], "remove": []}, "empty_selection")):
        with pytest.raises(RunError) as err:
            runner.confirm_publish(prepare.id, selection)
        assert err.value.code == code
    confirm = wait(runner.confirm_publish(prepare.id, {"add": ["S001/C01"], "remove": ["S003/C02"]}))
    text = calls()[1][calls()[1].index("-p") + 1]
    assert "올리거나 바꿀 항목 1개: S001/C01" in text and "원격에서 지울 항목 1개: S003/C02" in text
    assert "S002" not in text and "abc123" in text and confirm.phase == "confirm"


def test_a_malformed_comparison_is_refused(fake_claude, tmp_path):
    import json
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge"))
    path = tmp_path / "plans" / f"{prepare.id}.json"
    for body in ("not json", json.dumps({"format": "other"}), json.dumps(_plan(add=[{"statement": "id 없음"}])),
                 json.dumps(_plan(remove=[{"id": "S001/C01"}]))):
        path.write_text(body, encoding="utf-8")
        with pytest.raises(RunError) as err:
            runner.plan(prepare.id)
        assert err.value.code == "plan_invalid"
    # Without a comparison the confirmation must fail closed.
    plain = Runner(claude_bin=str(binary), workdir=tmp_path)
    missing = wait(plain.start("publish", "x"))
    with pytest.raises(RunError, match="invalid_selection"):
        plain.confirm_publish(missing.id)
    with pytest.raises(RunError, match="plan_not_found"):
        plain.confirm_publish(missing.id, {"add": ["S001/C01"]})


def _held_plan():
    return _plan(add=[
        {"id": "S001/C01", "kind": "claim", "change": "new", "statement": "입고는 검수 후 확정됩니다."},
        {"id": "S001/C02", "kind": "claim", "change": "new", "statement": "[보류: 직원 이름 포함, 수정 필요] 반품 화면 변경 이력"},
        {"id": "S001/C03", "kind": "claim", "change": "changed", "statement": "토큰 검증 방식", "hold": "보안 세부"},
        {"id": "S002", "kind": "source", "change": "new", "statement": "[보류] 출처"},
    ])


def _fix(*items):
    return {"format": "dougle-publish-fix/v1", "items": list(items)}


EDIT_C02 = {"id": "S001/C02", "action": "edit", "path": "knowledge/return.md",
            "original": "Statement: 홍길동 님이 보고한 반품 화면 변경 이력", "proposed": "Statement: 담당자가 보고한 반품 화면 변경 이력",
            "summary": "직원 이름을 '담당자'로 바꿈", "reason": "직원 이름 포함"}
EXCLUDE_C03 = {"id": "S001/C03", "action": "exclude", "path": "knowledge/auth.md", "original": "토큰 검증 세부",
               "summary": "", "reason": "보안 세부를 빼면 내용이 남지 않음"}


@pytest.mark.usefixtures("checked_comparison")
def test_held_items_carry_their_reason_apart_from_the_statement(fake_claude, tmp_path):
    import json
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge"))
    (tmp_path / "plans" / f"{prepare.id}.json").write_text(json.dumps(_held_plan()), encoding="utf-8")
    add = runner.plan(prepare.id)["add"]
    for selection in (None, {"add": ["S001/C02"]}, {"add": ["S001/C01", "S001/C03"]}, {"add": ["S002"]}):
        with pytest.raises(RunError, match="invalid_selection"):
            runner.confirm_publish(prepare.id, selection)
    assert [(i["hold"], i["statement"]) for i in add] == [
        ("", "입고는 검수 후 확정됩니다."), ("직원 이름 포함, 수정 필요", "반품 화면 변경 이력"),
        ("보안 세부", "토큰 검증 방식"), ("보류", "출처")]


def test_the_preparation_proposes_fixes_for_its_held_items_and_they_can_be_applied(fake_claude, tmp_path):
    import json
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge"))
    prompt = calls()[0][calls()[0].index("-p") + 1]
    # The same run is asked for the proposals, into the comparison file only; no extra run is started.
    assert '"proposal"' in prompt and "노트는 바꾸지 마세요" in prompt and "가장 작은 표현 수정" in prompt
    # The hold reason and the proposal texts are written for the reader, not in review terms.
    assert "hold, summary, reason 은 GUI 화면에 그대로 보입니다" in prompt and "직원 이름이 들어 있어 그대로 공유할 수 없습니다" in prompt
    edit = {k: v for k, v in EDIT_C02.items() if k != "id"}
    plan = _held_plan()
    plan["add"][1]["proposal"] = edit
    plan["add"][2]["proposal"] = {**edit, "proposed": edit["original"]}  # malformed: offered 고치기 instead
    plan["add"][0]["proposal"] = edit  # not held: ignored
    plan["add"][3]["proposal"] = {"action": "exclude", "reason": "C11에만 쓰이는 출처"}
    (tmp_path / "plans" / f"{prepare.id}.json").write_text(json.dumps(plan), encoding="utf-8")
    add = {i["id"]: i for i in runner.plan(prepare.id)["add"]}
    assert add["S001/C02"]["proposal"]["proposed"] == EDIT_C02["proposed"] and "proposal_invalid" not in add["S001/C02"]
    assert "proposal" not in add["S001/C03"] and add["S001/C03"]["proposal_invalid"] is True
    assert "proposal" not in add["S001/C01"] and add["S002"]["proposal"]["action"] == "exclude"
    # An approval names the preparation itself as the proposal's source; an exclude or a missing one is refused.
    for picks in ([{"run": prepare.id, "id": "S002"}], [{"run": prepare.id, "id": "S001/C03"}],
                  [{"run": prepare.id, "id": "S001/C01"}]):
        with pytest.raises(RunError) as err:
            runner.apply_fix(prepare.id, picks)
        assert err.value.code == "fix_selection_invalid"
    assert len(calls()) == 1
    apply = wait(runner.apply_fix(prepare.id, [{"run": prepare.id, "id": "S001/C02"}]))
    text = calls()[-1][calls()[-1].index("-p") + 1]
    assert apply.phase == "prepare" and apply.parent == prepare.id and apply.title == "변경안 반영: S001/C02"
    assert "홍길동 님이 보고한" not in text and "담당자가 보고한" in text and '"proposal"' in text


@pytest.mark.usefixtures("checked_comparison")
def test_a_fix_proposal_reads_only_and_writes_its_own_file(fake_claude, tmp_path):
    import json
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge"))
    (tmp_path / "plans" / f"{prepare.id}.json").write_text(json.dumps(_held_plan()), encoding="utf-8")
    # Only held items of the comparison can be sent for a fix.
    for ids, code in (([], "fix_empty"), (["S001/C01"], "fix_selection_invalid"), (["S999"], "fix_selection_invalid"),
                      ("S001/C02", "fix_empty")):
        with pytest.raises(RunError) as err:
            runner.propose_fix(prepare.id, ids)
        assert err.value.code == code
    fix = wait(runner.propose_fix(prepare.id, ["S001/C02", "S001/C03", "S001/C02"], again=True))
    assert fix.phase == "fix" and fix.parent == prepare.id and fix.summary()["root"] == prepare.id
    assert fix.title == "변경안 요청: S001/C02, S001/C03"
    argv = calls()[1]
    assert argv[argv.index("--resume") + 1] == prepare.session
    prompt = argv[argv.index("-p") + 1]
    path = tmp_path / "plans" / f"{fix.id}.fix.json"
    assert "수정안만 만듭니다" in prompt and 'S001/C02: 보류 이유 "직원 이름 포함, 수정 필요"' in prompt
    assert "다른 방식으로 다시 제안" in prompt and str(path) in prompt and "dougle-publish-fix/v1" in prompt
    # The summary and the reason are shown as written: one plain sentence, 변경했습니다.
    assert "존댓말 평서문 한 문장" in prompt and "변경했습니다" in prompt and "내부 정책 이름" in prompt
    allowed = argv[argv.index("--allowedTools") + 1].split(",")
    blocked = argv[argv.index("--disallowedTools") + 1].split(",")
    # The store cannot be written by this run; only its proposal file can, and remote writes stay blocked.
    assert f"Write(/{path})" in allowed and not any(t in allowed for t in ("Write(~/.dougle/**)", "Edit(~/.dougle/**)"))
    assert {"Write(~/.dougle/**)", "Edit(~/.dougle/**)", "Bash(git push:*)"} <= set(blocked)
    # The preparation can still be confirmed after a proposal: a fix run does not supersede it.
    with pytest.raises(RunError) as err:
        runner.fix(fix.id)
    assert err.value.code == "fix_not_found"
    path.write_text(json.dumps(_fix(EDIT_C02, EXCLUDE_C03)), encoding="utf-8")
    items = runner.fix(fix.id)["items"]
    assert [(i["id"], i["action"]) for i in items] == [("S001/C02", "edit"), ("S001/C03", "exclude")]
    assert items[0]["proposed"].startswith("Statement: 담당자가") and items[1]["proposed"] == ""
    for body in ("not json", json.dumps({"format": "other", "items": []}),
                 json.dumps(_fix({**EDIT_C02, "action": "rewrite"})),
                 json.dumps(_fix({**EDIT_C02, "proposed": EDIT_C02["original"]})),
                 json.dumps(_fix({**EDIT_C02, "original": "x" * 4001})),
                 json.dumps(_fix(EDIT_C02, EDIT_C02))):
        path.write_text(body, encoding="utf-8")
        with pytest.raises(RunError) as err:
            runner.fix(fix.id)
        assert err.value.code == "fix_invalid"
    assert wait(runner.confirm_publish(prepare.id, {"add": ["S001/C01"]})).phase == "confirm"


def test_approved_proposals_are_applied_by_another_preparation(fake_claude, tmp_path):
    import json
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge"))
    (tmp_path / "plans" / f"{prepare.id}.json").write_text(json.dumps(_held_plan()), encoding="utf-8")
    fix = wait(runner.propose_fix(prepare.id, ["S001/C02", "S001/C03"]))
    (tmp_path / "plans" / f"{fix.id}.fix.json").write_text(json.dumps(_fix(EDIT_C02, EXCLUDE_C03)), encoding="utf-8")
    other = wait(runner.start("publish", "https://github.com/org/other"))
    # Only an edit proposal of this preparation's own finished fix run can be applied, each item once.
    for picks, code in (([], "fix_empty"), ([{"run": fix.id, "id": "S001/C03"}], "fix_selection_invalid"),
                        ([{"run": fix.id, "id": "S001/C01"}], "fix_selection_invalid"),
                        ([{"run": other.id, "id": "S001/C02"}], "fix_selection_invalid"),
                        ([{"run": fix.id, "id": "S001/C02"}] * 2, "fix_selection_invalid")):
        with pytest.raises(RunError) as err:
            runner.apply_fix(prepare.id, picks)
        assert err.value.code == code
    apply = wait(runner.apply_fix(prepare.id, [{"run": fix.id, "id": "S001/C02"}]))
    assert apply.phase == "prepare" and apply.parent == prepare.id and apply.summary()["root"] == prepare.id
    assert apply.title == "변경안 반영: S001/C02"
    argv = calls()[-1]
    prompt = argv[argv.index("-p") + 1]
    assert argv[argv.index("--resume") + 1] == prepare.session
    # The texts come from the proposal file; only the approved wording is sent for the sharing copy.
    assert "공유용 사본만 수정" in prompt and "개인 노트와 질문 이력은 절대 수정하지 마세요" in prompt and "### S001/C02" in prompt
    assert "홍길동 님이 보고한" not in prompt and "담당자가 보고한" in prompt and "S001/C03" not in prompt
    assert PUBLISH_PREPARE_NOTE in prompt and str(tmp_path / "plans" / f"{apply.id}.json") in prompt
    assert "Bash(git push:*)" in argv[argv.index("--disallowedTools") + 1].split(",")
    # The old comparison is superseded: neither confirmed nor fixed again.
    for call in (lambda: runner.confirm_publish(prepare.id), lambda: runner.apply_fix(prepare.id, [{"run": fix.id, "id": "S001/C02"}]),
                 lambda: runner.propose_fix(prepare.id, ["S001/C02"])):
        with pytest.raises(RunError) as err:
            call()
        assert err.value.code == "already_confirmed"


def test_a_follow_up_after_a_fix_proposal_continues_the_preparation(fake_claude, tmp_path):
    import json
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge"))
    (tmp_path / "plans" / f"{prepare.id}.json").write_text(json.dumps(_held_plan()), encoding="utf-8")
    wait(runner.propose_fix(prepare.id, ["S001/C02"]))
    redo = wait(runner.start("publish", "C02 를 빼고 다시 준비해 주세요", session=prepare.session))
    assert redo.parent == prepare.id and redo.phase == "prepare"
    with pytest.raises(RunError) as err:
        runner.confirm_publish(prepare.id)
    assert err.value.code == "already_confirmed"


@pytest.mark.usefixtures("checked_comparison")
def test_a_preparation_cannot_be_confirmed_after_another_knowledge_run(fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge"))
    wait(runner.start("ask", "질문은 비교 대상을 바꾸지 않음"))
    wait(runner.start("remove", "가져온 패키지 삭제"))
    with pytest.raises(RunError) as err:
        runner.confirm_publish(prepare.id)
    assert err.value.code == "preparation_stale"
    # Preparing again after the cleanup can be confirmed.
    redo = wait(runner.start("publish", "다시 준비", prepare.session))
    runner.plan_path(redo.id).write_text(json.dumps(_plan()))
    assert wait(runner.confirm_publish(redo.id, {"add": ["S001/C01"]})).phase == "confirm"




def test_a_finished_ask_is_written_as_a_slack_message_in_the_same_session(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    ask = wait(runner.start("ask", "회송 조건"))
    compose = wait(runner.compose_slack(ask.id))
    argv = calls()[-1]
    assert compose.kind == "ask" and compose.phase == "compose" and compose.parent == ask.id
    assert argv[argv.index("--resume") + 1] == ask.session
    prompt = argv[argv.index("-p") + 1]
    rules = argv[argv.index("--append-system-prompt") + 1]
    assert reply.instructions() in rules and "직접 전송하지 마세요" in rules
    # The message never starts with (or carries) the link to the question.
    assert "질문 링크" in rules and "첫 줄에 그 링크를 넣어" not in prompt
    blocked = argv[argv.index("--disallowedTools") + 1].split(",")
    assert set(SLACK_WRITE_TOOLS) <= set(blocked)
    # A finished message is reused, and a message step cannot itself be written again.
    assert runner.compose_slack(ask.id).id == compose.id
    with pytest.raises(RunError) as err:
        runner.compose_slack(compose.id)
    assert err.value.code == "compose_not_available"
    publish = wait(runner.start("publish", "x"))
    with pytest.raises(RunError):
        runner.compose_slack(publish.id)


def test_a_slack_message_is_written_from_its_own_answer_not_the_last_one(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    first = wait(runner.start("ask", "회송 조건"))
    first.result = "회송은 입고 후 7일 안에 신청합니다."
    latest = wait(runner.start("ask", "폐기 조건", first.session))
    latest.result = "폐기는 검수 후 3일 안에 신청합니다."
    before_compose = len(calls())
    compose = wait(runner.compose_slack(first.id))
    writing, *repairs = calls()[before_compose:]
    prompt = writing[writing.index("-p") + 1]
    assert "### 질문\n회송 조건" in prompt and first.result in prompt
    assert latest.title not in prompt and latest.result not in prompt and compose.quotes_answer
    assert repairs
    for repair in repairs:
        assert repair[repair.index("--resume") + 1] == first.session
        prompt = repair[repair.index("-p") + 1]
        assert "원래 조사 답변의 1번째 문장" in prompt and "기간의 시작 기준" in prompt
        assert first.result not in prompt and latest.result not in prompt
    # A message written the old way (from "the last answer") is written again instead of being reused.
    compose.quotes_answer = False
    assert wait(runner.compose_slack(first.id)).id != compose.id


def test_a_send_starts_a_fresh_session_with_only_the_send_tool(fake_claude, tmp_path):
    from dougle_gui.runs import SLACK_SEND_TOOL
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    ask = wait(runner.start("ask", "회송 조건"))
    signed = "**확인** 결과입니다\n\n**✦ dougle**"
    sending = wait(runner.send_slack(ask.id, [{"key": "t1", "channel": "CNQ3E4T9S", "thread_ts": "1796370824.816579",
                                               "destination": {"id": "thread-test", "target": "CNQ3E4T9S"},
                                               "text": signed}]))
    argv = calls()[-1]
    assert sending.phase == "send" and "--resume" not in argv and "--no-session-persistence" in argv
    prompt = argv[argv.index("-p") + 1]
    assert "channel_id: CNQ3E4T9S" in prompt and "thread_ts: 1796370824.816579" in prompt and "unfurl_app_links=false" in prompt
    assert signed in prompt
    hook = json.loads(argv[argv.index("--settings") + 1])["hooks"]["PreToolUse"][0]
    assert hook["matcher"] == ".*"
    assert argv[argv.index("--tools") + 1] == "ToolSearch"
    assert SLACK_SEND_TOOL in argv[argv.index("--allowedTools") + 1].split(",")
    assert SLACK_SEND_TOOL not in argv[argv.index("--disallowedTools") + 1].split(",")
    with pytest.raises(RunError):
        runner.send_slack(sending.id, [])


def test_claude_explicit_slack_message_uses_reply_rules_without_gui_delivery(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    ask = wait(runner.start("ask", "회송 조건"))
    follow = wait(runner.start("ask", "내 DM으로 보내줘", session=ask.session))
    argv = calls()[-1]
    rules = argv[argv.index("--append-system-prompt") + 1]
    assert reply.instructions() in rules and GUI_INVESTIGATION_NOTE not in rules
    assert not follow.structured_reply and not follow.summary()["sends"]
    assert SLACK_WRITE_NOTE in argv[argv.index("-p") + 1]
    assert json.loads(argv[argv.index("--settings") + 1])["hooks"]["PreToolUse"]


def test_only_an_ask_may_write_to_slack_and_the_compose_step_still_may_not(fake_claude, tmp_path):
    from dougle_gui.runs import SLACK_SEND_TOOL
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    ask = wait(runner.start("ask", "회송 조건"))
    assert reply.instructions() not in calls()[-1][calls()[-1].index("--append-system-prompt") + 1]
    # Other kinds never get the Slack write tools.
    wait(runner.start("connect", "/work/rts"))
    argv = calls()[-1]
    assert not set(SLACK_WRITE_TOOLS) & set(argv[argv.index("--allowedTools") + 1].split(","))
    assert SLACK_WRITE_NOTE not in argv[argv.index("-p") + 1]
    # The compose step only writes the text; the send step keeps only the send tool behind its signature hook.
    wait(runner.compose_slack(ask.id))
    argv = calls()[-1]
    assert set(SLACK_WRITE_TOOLS) <= set(argv[argv.index("--disallowedTools") + 1].split(","))
    assert not set(SLACK_WRITE_TOOLS) & set(argv[argv.index("--allowedTools") + 1].split(","))
    wait(runner.send_slack(ask.id, [{"key": "t1", "channel": "C0123ABCD", "thread_ts": None,
                                     "destination": {"id": "channel-test", "target": "C0123ABCD"},
                                     "text": "답\n\n**✦ dougle**"}]))
    argv = calls()[-1]
    assert SLACK_SEND_TOOL in argv[argv.index("--allowedTools") + 1].split(",") and "--settings" in argv
    assert set(SLACK_WRITE_TOOLS) - {SLACK_SEND_TOOL} <= set(argv[argv.index("--disallowedTools") + 1].split(","))


def test_the_messages_an_ask_sent_are_recorded_with_their_links(fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    run = wait(runner.start("ask", "SENDS_TOO 회송"))
    sends = run.summary()["sends"]
    # The refused call sent nothing and is left out; the result without a link might have sent and stays uncertain.
    assert [s["kind"] for s in sends] == ["slack_send", "slack_send_uncertain"]
    assert sends[0]["permalink"] == "https://kurly.slack.com/archives/D0123ABCD/p1796370824816579"
    assert sends[0]["channel"] == "UME00001" and sends[0]["destination"]["type"] == "user"
    assert sends[1]["error"] == "no_link"
    # Another kind never records a send, whatever its tools did.
    assert not wait(runner.start("connect", "SENDS_TOO /work")).summary()["sends"]


def test_slack_sends_pairs_each_send_call_with_its_result():
    from dougle_gui.runs import SLACK_SEND_TOOL, slack_sends
    calls = {}
    use = {"type": "assistant", "message": {"content": [
        {"type": "tool_use", "id": "a", "name": SLACK_SEND_TOOL, "input": {"channel_id": "C1AB", "thread_ts": "1.2"}},
        {"type": "tool_use", "id": "b", "name": "Read", "input": {}}]}}
    assert slack_sends(json.dumps(use), calls) == [] and set(calls) == {"a"}
    link = "https://x.slack.com/archives/C1AB/p1796370824816579?thread_ts=1.2"
    result = {"type": "user", "message": {"content": [
        {"type": "tool_result", "tool_use_id": "b", "content": link},
        {"type": "tool_result", "tool_use_id": "a", "content": json.dumps({"permalink": link})}]}}
    assert slack_sends(json.dumps(result), calls) == [
        {"id": "a", "channel": "C1AB", "thread_ts": "1.2", "permalink": link}]
    assert slack_sends("not json", calls) == []


def test_the_history_search_keeps_whole_jobs_any_run_of_which_holds_every_word():
    def run(rid, title, result="", root="", events=(), denials=(), kind="ask"):
        return Run(id=rid, kind=kind, title=title, phase="answer", argv=[], created=0, result=result, root=root,
                   events=list(events), denials=list(denials))

    prep = run("a" * 12, "receiving 패키지 게시 준비", kind="publish")
    confirm = run("b" * 12, "게시", root=prep.id, kind="publish", result="커밋 abc1234 로 반영했습니다")
    ask = run("c" * 12, "회송 메일은 언제?", events=[{"kind": "tool", "name": "Read", "detail": "/work/rts/MailJob.java"},
                                                 {"kind": "text", "text": "승인 다음 날 09:00"}])
    lost = run("d" * 12, "이어서 질문", root="e" * 12, result="재고 실사 결과")  # its first run is gone from the list
    denied = run("f" * 12, "aws 확인", denials=[{"tool_name": "Bash", "tool_input": {"command": "aws s3 ls"}}])
    runs = [confirm, prep, ask, lost, denied]
    ids = lambda q: [r.id[0] for r in search_runs(runs, q)]  # noqa: E731
    # A word of the confirmation's result brings its whole job, the preparation too, in the given order.
    assert ids("ABC1234") == ["b", "a"]
    # Steps count: a tool's detail, the assistant's text, a denied command.
    assert ids("mailjob") == ["c"] and ids("09:00") == ["c"] and ids("s3 ls") == ["f"]
    # Every word, any case; a continuation without its first run is a job of its own.
    assert ids("재고 실사") == ["d"] and ids("재고 메일") == []
    assert ids("  ") == ["b", "a", "c", "d", "f"]
    # Found by words its title lacks, a run says where: the step or result holding them, as one line.
    assert run_snippet(ask, "회송 09:00") == "승인 다음 날 09:00"
    assert run_snippet(ask, "mailjob") == "/work/rts/MailJob.java"
    assert run_snippet(confirm, "ABC1234") == "커밋 abc1234 로 반영했습니다"
    assert run_snippet(denied, "s3") == 'Bash {"command": "aws s3 ls"}'
    # The title holds every word, or the run does not hold them all: nothing.
    assert run_snippet(ask, "회송 메일") == "" and run_snippet(prep, "ABC1234") == ""
    long = run("g" * 12, "긴 답", result="앞" * 80 + " 결론은 차이 수량입니다 " + "뒤" * 80)
    assert run_snippet(long, "차이") == "…" + "앞" * 35 + " 결론은 차이 수량입니다 " + "뒤" * 33 + "…"


def test_the_runs_route_searches_with_q(server):
    from .helpers import request
    app, _ = server
    one = app.runner.start("ask", "회송 메일 시각")
    wait(one)
    two = app.runner.start("ask", "입하 확정 위치")
    wait(two)
    status, data, _ = request(app, "GET", "/api/runs?q=" + "%ED%9A%8C%EC%86%A1")  # 회송
    assert status == 200 and [r["id"] for r in data] == [one.id]
    # A run found by its title has no excerpt; without q there is no snippet field.
    assert data[0]["snippet"] == ""
    assert "snippet" not in request(app, "GET", "/api/runs")[1][0]
    assert {r["id"] for r in request(app, "GET", "/api/runs")[1]} == {one.id, two.id}
    assert request(app, "GET", "/api/runs?q=" + "x" * 5000)[1] == []


def test_a_run_does_not_pass_on_orca_terminal_variables(monkeypatch, fake_claude, tmp_path):
    from dougle_gui import runs

    # A Runner used without the command line entry point still leaves Orca's terminal variables out of claude's env.
    monkeypatch.setenv("ORCA_PANE_KEY", "tab-1:pane-2")
    monkeypatch.setenv("ORCA_AGENT_HOOK_ENDPOINT", "http://127.0.0.1:4567")
    monkeypatch.setenv("DOUGLE_KEEP_ME", "1")
    seen = {}

    def popen(argv, **kwargs):
        seen.update(kwargs["env"])
        raise OSError("not started")

    monkeypatch.setattr(runs.subprocess, "Popen", popen)
    with pytest.raises(RunError):
        Runner(claude_bin=str(fake_claude[0]), workdir=tmp_path).start("ask", "회송 흐름")
    assert seen and not [key for key in seen if key.startswith("ORCA_")]
    assert seen["DOUGLE_KEEP_ME"] == "1" and "MCP_TOOL_TIMEOUT" in seen


def test_claude_investigation_is_separate_from_text_and_slack(fake_claude, tmp_path):
    from dougle_gui.runs import split_view

    binary, _ = fake_claude
    answer = '확인했습니다.\n@@dougle-view {"title":"private-scene","items":[{"id":"a"}]}'
    binary.write_text(binary.read_text().replace('"최종 답변입니다."', repr(answer)))
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    run = wait(runner.start("ask", "경로"))
    assert run.result == "확인했습니다."
    assert run.view["title"] == "private-scene"
    assert "private-scene" not in json.dumps(run.events)
    assert split_view("답변\n@@dougle-view NOT_JSON") == ("답변", None)
    assert split_view("답변\n@@dougle-view " + "x" * 33000) == ("답변", None)

def test_claude_thread_read_is_scoped_to_question(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    first = wait(runner.start("ask", "https://test.slack.com/archives/C1234567/p1700000000000001"))
    argv = calls()[0]
    assert SLACK_READ_TOOL in argv[argv.index("--allowedTools") + 1].split(",")
    hook = json.loads(argv[argv.index("--settings") + 1])["hooks"]["PreToolUse"][0]
    assert hook["matcher"] == f"^{SLACK_READ_TOOL}$"
    for channel in ("C1234567", "COTHER01"):
        payload = {"tool_name": SLACK_READ_TOOL, "tool_input": {"channel_id": channel, "message_ts": "1700000000.000001"}}
        result = subprocess.run(shlex.split(hook["hooks"][0]["command"]), input=json.dumps(payload),
                                capture_output=True, text=True, check=True)
        assert ("deny" in result.stdout) == (channel == "COTHER01")
    wait(runner.compose_slack(first.id))
    assert SLACK_READ_TOOL in calls()[-1][calls()[-1].index("--disallowedTools") + 1]


def test_direct_claude_slack_message_hook(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    wait(runner.start("ask", "회송 조건"))
    argv = calls()[-1]
    hook = json.loads(argv[argv.index("--settings") + 1])["hooks"]["PreToolUse"][0]
    for tool in SLACK_WRITE_TOOLS[:3]:
        for body, valid in [("확인했습니다.", True), ("확인했다.", False), ("출처 목록", False)]:
            event = {"tool_name": tool, "tool_input": {"channel_id": "C1234567", "message": body + "\n\n**✦ dougle**"}}
            output = subprocess.run(shlex.split(hook["hooks"][0]["command"]), input=json.dumps(event),
                                    text=True, capture_output=True, check=True)
            assert (json.loads(output.stdout) == {}) == valid


def test_absent_shared_rules_stop_drafting(fake_claude, tmp_path, monkeypatch):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    org = (reply.REFERENCES / "organization.md").read_text()
    monkeypatch.setattr(reply, "REFERENCES", tmp_path)
    (tmp_path / "organization.md").write_text(org)
    for content in (None, "", "# Questioner reply format\n"):
        if content is not None:
            (tmp_path / "questioner-reply.md").write_text(content)
        with pytest.raises(RunError, match="reply_rules_unavailable"):
            runner.start("ask", "질문자용으로 정리해 주세요.")
        assert not calls()
    assert wait(runner.start("ask", "회송 조건을 확인해 주세요.")).status == "done"


@pytest.mark.usefixtures("checked_comparison")
def test_question_selection_is_pinned_across_prepare_and_confirmation(fake_claude, tmp_path):
    from pathlib import Path

    from dougle_gui.store import Store

    helper = Path(__file__).resolve().parents[2] / "dougle-ask/assets/materials.pl"
    home = tmp_path / "user"
    root = home / ".dougle"
    (root / "sources").mkdir(parents=True)
    (root / "sources/S001.md").write_text("# S001\nState: read\n")
    data = dict(reviewed=True, scope="입고", case="general", intent="확정", question="언제 확정하나요?",
                answer="검수 후 확정합니다.", claims=["S001/C01"], sources=["S001"])
    subprocess.run(["/usr/bin/perl", str(helper), "record"], env={"HOME": str(home)},
                   input=json.dumps(data).encode(), check=True, capture_output=True)
    row, = Store(root).question_history()
    refs = [row["ref"]]
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, write_dir=root, plan_dir=tmp_path / "plans")
    for invalid in (["unknown"], refs * 2):
        with pytest.raises(RunError):
            runner.start("publish", "공유", history_refs=invalid)
    prepare = wait(runner.start("publish", "공유", history_refs=refs))
    assert refs[0] in prepare.argv[2]
    with pytest.raises(RunError, match="invalid_selection"):
        runner.confirm_publish(prepare.id)
    plan = runner.plan_path(prepare.id)
    for extra in ({"remove": []}, {"add": [], "remove": REMOVALS}):
        plan.write_text(json.dumps(_plan(**extra)))
        with pytest.raises(RunError, match="plan_invalid"):
            runner.plan(prepare.id)
    _pending_removal(root)
    plan.write_text(json.dumps(_plan(add=[{"id": row["id"]}, {"id": "S001/C01"}], remove=REMOVALS)))
    assert len(runner.plan(prepare.id)["add"]) == 2
    path, = (root / "questions").glob("*.json")
    original = path.read_bytes()
    path.write_bytes(original + b"\n")
    with pytest.raises(RunError, match="preparation_stale"):
        runner.confirm_publish(prepare.id, {"add": [row["id"]]})
    path.write_bytes(original)
    confirmed = wait(runner.confirm_publish(prepare.id, {"add": [row["id"]], "remove": ["S003/C02"]}))
    assert "원격에서 지울 항목 1개: S003/C02" in confirmed.argv[2]
    assert confirmed.history_refs == refs
    assert row["id"] in confirmed.argv[2]


@pytest.mark.usefixtures("checked_comparison")
def test_removals_without_questions_are_scoped_and_rechecked(fake_claude, tmp_path):
    root = tmp_path / ".dougle"
    notes = _pending_removal(root)
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, write_dir=root, plan_dir=tmp_path / "plans")
    prep = wait(runner.start("publish", "삭제만", history_refs=[]))
    assert "삭제만 비교" in prep.argv[2]
    path = runner.plan_path(prep.id)
    plan = _plan(add=[], remove=REMOVALS)
    for extra in ({"add": [{"id": "other"}]}, {"branch": "other"}, {"package": "knowledge/other"},
                  {"repository": "other/knowledge"}, {"kept": REMOVALS}, {"remove": [{"id": "S003/C02", "kind": "source"}]}):
        path.write_text(json.dumps({**plan, **extra}))
        with pytest.raises(RunError, match="plan_invalid"):
            runner.plan(prep.id)
    path.write_text(json.dumps(plan))
    assert runner.plan(prep.id)["remove"][0]["id"] == "S003/C02"
    original = notes.read_text()
    notes.write_text(original.replace("pending", "cancelled"))
    with pytest.raises(RunError, match="plan_invalid"):
        runner.confirm_publish(prep.id, {"remove": ["S003/C02"]})
    notes.write_text(original)
    result = wait(runner.confirm_publish(prep.id, {"remove": ["S003/C02"]}))
    assert "올리거나 바꿀 항목 0개" in result.argv[2]


@pytest.mark.usefixtures("checked_comparison")
def test_retry_preserves_unchanged_picks_but_requires_another_confirmation(fake_claude, tmp_path):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, plan_dir=tmp_path / "plans")
    start = wait(runner.start("publish", "선택 공유"))
    runner.plan_path(start.id).write_text(json.dumps(_plan()))
    failed = wait(runner.confirm_publish(start.id, {"add": ["S001/C01"]}))
    assert failed.status == "failed"  # fake did not provide a reviewed copy
    retry = wait(runner.start("publish", "다시 비교", session=failed.session))
    plan = _plan(remote_commit="b" * 40)
    runner.plan_path(retry.id).write_text(json.dumps(plan))
    assert [i["picked"] for i in runner.plan(retry.id)["add"]] == [True, False]
    plan["add"][0]["statement"] = "변경된 내용"
    runner.plan_path(retry.id).write_text(json.dumps(plan))
    assert [i["picked"] for i in runner.plan(retry.id)["add"]] == [False, False]
    assert len(calls()) == 3


@pytest.fixture
def checked_comparison(monkeypatch):
    # Selection tests use synthetic comparisons with abbreviated hashes and no staged files.
    monkeypatch.setattr("dougle_gui.agents.publication.preflight", lambda *args: None)
