import json

import pytest

from dougle_gui import reply
from dougle_gui.agents.slack import valid_read

CHANNEL = "CFAKE001"
TS = "1700000000.000001"
THREAD = f"""Channel: #test ({CHANNEL})

=== THREAD PARENT MESSAGE ===
Message TS: {TS}
> 질문입니다.

=== THREAD REPLIES (1 of 1 replies) ===
Message TS: 1700000001.000001
> 답글입니다."""
RESULT = {"reader_note": "synthetic", "messages": THREAD, "pagination_info": "There are no more messages in this thread.\n"}


def test_reader_payload():
    assert valid_read([{"type": "text", "text": json.dumps(RESULT)}], CHANNEL, TS)


@pytest.mark.parametrize("changes", [
    {"messages": ""}, {"messages": THREAD.replace(CHANNEL, "CFAKE002")},
    {"messages": THREAD.replace(TS, "1700000002.000001") + "\n> " + TS},
    {"messages": THREAD.replace("질문입니다.", "")}, {"messages": THREAD.replace("답글입니다.", "")},
    {"messages": THREAD.replace("1 of 1", "1 of 2")}, {"pagination_info": "next page"},
    {"pagination_info": ""}, {"has_more": True}, {"truncated": True}, {"error": "failed"},
    {"response_metadata": {"next_cursor": "more"}}, {"channel_id": "CFAKE002"},
    {"messages": THREAD + "\n[truncated]"},
])
def test_incomplete_thread(changes):
    assert not valid_read(json.dumps(RESULT | changes), CHANNEL, TS)


REPORT = """3월 9일 09:15 기준 운영 복제본 조회 결과입니다.
| 항목 | 조회 결과 |
|---|---|
| 신청 상태 | 접수 중 |
| 신청 대상 | 47건 |
| 심사 대기 | 8개 묶음 |
| 기록된 수량 | 0개 |
신청 화면에서 대상 수량을 모두 0개로 입력하고 접수불가 사유를 선택해 저장합니다.
과거 유사 사례에도 0개 신청으로 안내한 이력이 있습니다.
### 출처
비공개 20240309"""
LINES = ["2026년 3월 9일 09:15(KST) 조회 시점에는 접수 중 상태였습니다.",
         "신청 대상은 47건이며 기록된 수량은 0개입니다.", "8개 묶음은 심사 대기 상태입니다.",
         "신청 화면에서 대상 수량을 모두 0개로 입력하고 접수불가 사유를 선택해 저장합니다."]


def packet(lines):
    return json.dumps({"conclusion": lines[0], "sections": [
        {"title": "안내 사항", "type": "bullets", "items": lines[1:]}], "required_facts": lines})


@pytest.mark.parametrize("render", [reply.render, reply.review_draft])
def test_report_equivalence(render):
    assert render(packet([*LINES, "2월 2일 11:00 기준 다른 문서가 접수됐습니다."]), source=REPORT)
    assert render(packet(LINES), source=REPORT.replace("3월", "2026년 3월"))
    assert render(packet(LINES), source=REPORT + "\n| 비공개 | 9건 |")


@pytest.mark.parametrize("render", [reply.render, reply.review_draft])
@pytest.mark.parametrize(("old", "new"), [
    ("09:15", "09:16"), ("9일", "8일"), ("KST", "UTC"), ("47건", "48건"), ("8개", "9개"),
    ("0개", "10개"), ("접수 중", "접수 완료"), ("47건", ""), ("0개로", "10개로"),
    ("09:15(KST)", ""), ("신청 대상", "내부 자료"),
])
def test_report_changes(render, old, new):
    with pytest.raises(ValueError):
        render(packet([s.replace(old, new) for s in LINES]), source=REPORT)


@pytest.mark.parametrize("render", [reply.render, reply.review_draft])
def test_report_explicit_year(render):
    with pytest.raises(ValueError):
        render(packet(LINES), source=REPORT.replace("3월", "2025년 3월"))


@pytest.mark.parametrize(("before", "after"), [
    ("09:15", "9:15"), ("3월 9일", "03월 09일"), ("2026년 3월 9일", "2026-03-09"),
    ("09:15(KST)", "오전 9시 15분"), ("접수 중", "접수중"), ("47건", "47 건"),
    ("0개", "0 개"), ("8개 묶음", "8 개 묶음"),
])
def test_equivalent_report_notation(before, after):
    raw = packet([s.replace(before, after) for s in LINES])
    assert reply.render(raw, source=REPORT, checked=True)
    assert reply.review_draft(raw, source=REPORT)


@pytest.mark.parametrize("after", ["오후 9시 15분", "오전 10시 15분", "09:16(KST)"])
def test_other_lookup_cannot_supply_time(after):
    raw = packet([s.replace("09:15(KST)", after) for s in LINES] + ["3월 9일 09:15 기준 다른 요청입니다."])
    for render in (reply.render, reply.review_draft):
        with pytest.raises(reply.Incomplete, match="conflict_timing"):
            render(raw, source=REPORT)


def test_condition_rewording_preserves_branch():
    source = "접수 상태라면, 사용자가 직접 수정을 할 수 없습니다."
    answer = "접수 상태에서는 사용자가 직접 수정을 할 수 없습니다."
    assert reply._covered(source, [answer])
    assert not reply._covered(source, [answer.replace("접수", "완료")])
    assert not reply._covered(source, [answer.replace("없습니다", "있습니다")])


def test_separate_control_preserves_both_steps():
    source = "신청 화면에서 주소를 변경하면 유효성만 검사하고, 적용을 눌러야 변경값을 저장합니다."
    lines = ["신청 화면에서 주소를 변경하면 입력값이 유효한지만 확인합니다.", "변경 내용을 저장하려면 적용을 눌러야 합니다."]
    assert reply._covered(source, lines)
    assert not reply._covered(source, lines[1:])
    for old, new in [("주소", "금액"), ("적용", "취소"), ("눌러야", "누르지 않아야")]:
        assert not reply._covered(source, [s.replace(old, new) for s in lines])


def test_review_distinguishes_error_code_and_period():
    source = "인증 요청 오류(403)가 발생하면 인증 화면으로 이동합니다."
    period = "인증 요청은 발급 시점부터 4시간 동안 유효합니다."
    assert reply.review_draft(packet([source, period]), source=source + " " + period)
    with pytest.raises(reply.Incomplete):
        reply.review_draft(packet([source, period.replace("4시간", "5시간")]), source=source + " " + period)


def test_repair_refers_to_position_only():
    source = "안내입니다. 요청은 승인 후 17시간 동안 유효합니다."
    with pytest.raises(reply.Incomplete) as error:
        reply.render(json.dumps({"conclusion": "안내입니다."}), source=source)
    prompt = reply.repair_prompt(error.value)
    assert "2번째 문장" in prompt and "17시간" not in prompt and "승인 후" not in prompt
