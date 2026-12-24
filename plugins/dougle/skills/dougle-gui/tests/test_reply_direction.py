import json

import pytest

from dougle_gui import reply


@pytest.mark.parametrize(("forward", "reverse"), [
    ("A에서 B로", "B에서 A로"),
    ("대기에서 승인으로", "승인에서 대기로"),
    ("`PENDING` 상태에서 `DELETED` 상태로", "삭제 상태에서 대기 상태로"),
    ("09:30에서 10:30으로", "10:30에서 09:30으로"),
])
def test_reverse_direction_cannot_pass_shared_predicate(forward, reverse):
    template = "주문 처리 화면에서 배송 단계 값을 {} 변경하면 내역을 저장합니다."
    assert not reply._matches(template.format(forward), template.format(reverse))


@pytest.mark.parametrize(("source", "answer"), [
    ("주문 상태를 A에서 B로 변경합니다.", "A에서 B로 주문 상태를 변경합니다."),
    ("주문 상태를 대기에서 승인으로 변경합니다.", "대기에서 승인으로 주문 상태를 변경합니다."),
    ("목록 화면에서 자동으로 저장합니다.", "자동으로 목록 화면에서 저장합니다."),
    ("주문은 09:30에 `DELETED`로 기록됐습니다.", "09:30에 주문은 삭제로 기록됐습니다."),
    ("주문은 2026년 12월 20일 09:30에 삭제됐습니다.", "09:30에 2026년 12월 20일 주문은 삭제됐습니다."),
])
def test_preserve_meaning_after_reordering(source, answer):
    assert reply._matches(source, answer)


@pytest.mark.parametrize("answer", [
    "주문은 2026-12-20 09:31에 삭제로 기록됐습니다.",
    "주문은 2026-12-20 09:30에 취소로 기록됐습니다.",
    "주문은 2026-12-20에 삭제로 기록됐습니다.",
])
def test_keep_time_and_state(answer):
    assert not reply._matches("주문은 2026-12-20 09:30에 `DELETED`로 기록됐습니다.",
                              answer)


def test_split_sentences_keep_both_events():
    source = "자동 저장 기능은 목록 화면에서 동작하며, 저장은 11:00에 완료됐습니다."
    present = list(reply._statements("자동 저장 기능은 목록 화면에서 동작합니다. 저장은 11:00에 완료됐습니다."))
    assert reply._covered(source, present)
    assert not reply._covered(source, present[:1])


@pytest.mark.parametrize("event", ["접수", "승인", "등록"])
def test_split_keeps_time_with_each_event(event):
    source = f"주문은 09:30에 {event}됐고, 배송은 11:00에 완료됐습니다."
    present = [f"주문은 09:30에 {event}됐습니다.", "배송은 11:00에 완료됐습니다."]
    assert reply._covered(source, present)
    assert reply._covered(source, present[::-1])
    assert not reply._covered(source, present[:1])
    assert not reply._covered(source, [f"주문은 11:00에 {event}됐습니다.", "배송은 09:30에 완료됐습니다."])
    assert not reply._covered(source, [f"주문은 11:00에 {event}됐고, 배송은 09:30에 완료됐습니다."])


@pytest.mark.parametrize(("negative", "positive"), [
    ("누르지 않아", "눌러"),
    ("누르지 않음", "누름"),
    ("안 눌러", "눌러"),
    ("클릭하지 않아", "클릭해"),
    ("선택하지 않아", "선택해"),
])
def test_control_polarity_is_independent_of_failed_save(negative, positive):
    template = "신청 화면에서 확인 버튼을 {} 입력한 주소가 서버에 저장되지 않았습니다."
    assert not reply._matches(template.format(negative), template.format(positive))
    assert not reply._matches(template.format(positive), template.format(negative))


def test_screen_instruction_cannot_replace_negative_report():
    source = next(reply._statements("문의자는 신청 화면에서 **적용하기**를 누르지 않았다고 설명했습니다."))
    report = "`적용하기`를 누르지 않아 주소가 저장되지 않았습니다."
    instruction = "신청 화면에서 주소를 입력하고 `적용하기`를 눌러 저장해 주세요."
    assert reply._covered(source, [report, instruction])
    assert not reply._covered(source, [report.replace("누르지 않아", "눌러"), instruction])
    assert reply._matches("이 버튼을 누를 때 주소를 저장합니다.", "이 버튼을 눌러 주소를 저장합니다.")


def test_negation_cannot_move_between_button_presses():
    source = "수정을 눌러 주소를 바꾸고 확인을 누르지 않아 저장되지 않았습니다."
    swapped = "수정을 누르지 않아 주소를 바꾸고 확인을 눌러 저장되지 않았습니다."
    assert not reply._matches(source, swapped)


@pytest.mark.parametrize("state", ["삭제", "승인", "반려"])
def test_completed_state_reports_keep_subject_and_reading(state):
    source = f"로그에서 신청서는 08:40에 {state}로 기록됐습니다."
    answer = f"08:40에 신청서는 {state} 처리된 것으로 확인했습니다."
    assert reply._matches(source, answer)
    for before, after in [("신청서", "계약서"), ("08:40", "08:41"), (state, "취소"),
                          ("처리된 것으로 확인했습니다", "처리를 요청했습니다")]:
        assert not reply._matches(source, answer.replace(before, after))


def test_limit_keeps_scope_and_action():
    source = "포털의 일반 취소 기능은 대기에서만 동작하며, 쿠폰이 있으면 복구를 요청합니다."
    limit = "포털에서 예약을 직접 취소할 수 있는 상태는 대기뿐입니다."
    result = "쿠폰이 있으면 복구를 요청합니다."
    assert reply._covered(source, [limit, result])
    for before, after in [("대기뿐", "대기"), ("대기", "완료"), ("취소", "삭제"), ("포털", "앱")]:
        assert not reply._covered(source, [limit.replace(before, after), result])
    assert not reply._covered(source, [limit])


def test_report_keeps_actor_direction_and_negative_action():
    source = "문의자는 구역을 북쪽에서 남쪽으로 바꾸려 했으나, 적용하기를 누르지 않았다고 설명했습니다."
    answer = "구역을 북쪽에서 남쪽으로 바꾸려다 적용하기를 누르지 않았다고 알려주셨습니다."
    assert reply._matches(source, answer)
    assert not reply._matches(source, "관리자가 " + answer)
    assert not reply._matches(source, answer.replace("북쪽에서 남쪽", "남쪽에서 북쪽"))
    assert not reply._matches(source, answer.replace("누르지 않았", "눌렀"))


def test_split_steps_keep_condition_value_and_order():
    source = "재고가 없다면 수량을 0으로 입력하고, 사유를 저장해 주세요."
    first = "재고가 없다면 수량을 0으로 입력해 주세요."
    last = "사유를 저장해 주세요."
    assert reply._covered(source, [first, last])
    assert not reply._covered(source, [first.replace("0", "3"), last])
    assert not reply._covered(source, [first.replace("없다면", "있다면"), last])
    assert not reply._covered(source, [last, first])


def test_split_control_keeps_actor_and_outcome():
    source = "신청 담당자가 제출하기를 누르면, 모든 문서가 대기로 바뀝니다."
    first = "신청 담당자가 제출하기를 눌러 주세요."
    last = "제출하기 후 모든 문서가 대기로 바뀝니다."
    assert reply._covered(source, [first, last])
    assert not reply._covered(source, [first.replace("담당자", "고객"), last])
    assert not reply._covered(source, [first, last.replace("제출하기", "취소하기")])
    assert not reply._covered(source, [first, last.replace("대기", "승인")])


def test_unknown_scope_cannot_be_narrowed_or_confirmed():
    source = "현재 발송 상태는 확인되지 않았습니다."
    assert reply._matches(source, "발송 상태는 아직 확인되지 않았습니다.")
    assert not reply._matches(source, "발송 상태는 이미 확인됐습니다.")
    assert not reply._matches(source, "현재 발송 번호 발급 여부는 확인되지 않았습니다.")


def test_limit_preserves_order():
    source = "접수 전 대기 상태에서만 변경할 수 있습니다."
    assert not reply._matches(source, source.replace("접수 전", "접수 후"))


def test_condition_heading_binds_to_its_own_action():
    source = "**쿠폰이 없는 경우**\n신규 발급을 요청해 주세요.\n**쿠폰이 있는 경우**\n번호를 확인해 주세요."
    facts = ["쿠폰이 없다면 신규 발급을 요청해 주세요.", "쿠폰이 있다면 번호를 확인해 주세요."]
    raw = json.dumps({"conclusion": " ".join(facts), "required_facts": facts}, ensure_ascii=False)
    assert reply.render(raw, source=source, checked=True)
    with pytest.raises(reply.Incomplete):
        reply.render(raw.replace("없다면", "있다면"), source=source, checked=True)


def test_dated_record_preserves_preceding_subject_without_private_id():
    source = "배송신청 `XX012345678`은 승인 처리됐습니다. 로그에서 09:15에 승인으로 기록됐습니다."
    fact = "배송신청서는 09:15에 승인 처리된 것으로 확인했습니다."
    raw = json.dumps({"conclusion": fact, "required_facts": [fact]}, ensure_ascii=False)
    assert "XX012345678" not in reply.render(raw, source=source, checked=True)
    for other in ["반품신청서", "내부 근거: 배송신청서"]:
        with pytest.raises(reply.Incomplete):
            reply.render(raw.replace("배송신청서", other), source=source, checked=True)


@pytest.mark.parametrize("verb", ["누르면", "누를 때", "눌렀을 때"])
def test_marked_control_and_split_outcome(verb):
    source = f"담당자가 **발급하기**를 {verb}, 신청서는 `승인`으로 바뀝니다."
    action = "담당자가 `발급하기`를 눌러 주세요."
    result = "**발급하기** 후 신청서는 승인으로 바뀝니다."
    assert reply._covered(source, [action, result])
    for wrong in [result.replace("발급하기", "회수하기"), result.replace("후", "전"),
                  result.replace("승인", "취소"), result.replace("후", "후 2시간")]:
        assert not reply._covered(source, [action, wrong])
    assert not reply._covered(source, [action.replace("눌러", "누르지 말아"), result])


def test_named_button_inherits_screen_and_preserves_action():
    source = ("문의자는 예약 화면에서 **적용하기**를 누르지 않았다고 설명했습니다. "
              "화면 코드에서도 이 버튼을 누를 때 이름을 서버에 저장하도록 되어 있습니다.")
    report = "예약 화면에서 `적용하기`를 누르지 않았다고 알려주셨습니다."
    action = "예약 화면에서 `적용하기`를 누르면 이름이 저장됩니다."
    raw = json.dumps({"conclusion": report + " " + action, "required_facts": [report, action]},
                     ensure_ascii=False)
    assert reply.render(raw, source=source, checked=True)
    for before, after in [("적용하기", "취소하기"), ("예약", "다른"), ("누르면", "누르지 않으면"),
                          ("저장됩니다", "삭제됩니다"), ("누르면", "누른 후 3분 뒤")]:
        with pytest.raises(reply.Incomplete):
            reply.render(raw.replace(action, action.replace(before, after)), source=source, checked=True)


@pytest.mark.parametrize("answer", [
    "신청서가 4월 5일 08:40 KST에 `DELETED`로 기록된 것을 확인했습니다.",
    "08:40 KST에 신청서는 4월 5일 삭제 처리된 사실을 확인했습니다.",
    "삭제 상태로 신청서가 4월 5일 08:40 KST에 확인됐습니다.",
    "4월 5일 신청서는 08:40 KST에 삭제 상태였습니다.",
    "신청서의 상태는 4월 5일 08:40 KST에 삭제로 확인됐습니다.",
    "신청서는 4월 5일 08:40 KST에 삭제로 기록되어 있습니다.",
    "신청서는 4월 5일 08:40 KST에 삭제 처리되었음을 확인했습니다.",
    "신청서는 삭제로 4월 5일 08:40 KST에 기록되었습니다.",
    "신청서는 4월 5일 08:40 KST에 삭제 상태인 것으로 확인됐습니다.",
])
def test_confirmed_record_uses_same_event_in_both_directions(answer):
    source = "로그에서 신청서는 4월 5일 08:40 KST에 삭제로 기록됐습니다."
    assert reply._matches(source, answer)
    assert reply._matches(answer, source)


@pytest.mark.parametrize("change", [
    ("기록됐습니다", "기록을 요청했습니다"),
    ("기록됐습니다", "처리될 예정입니다"),
    ("기록됐습니다", "기록된 것으로 추정됩니다"),
    ("기록됐습니다", "기록됐는지 확인했습니다"),
    ("기록됐습니다", "기록된 것은 아닙니다"),
    ("기록됐습니다", "기록되지 않았습니다"),
    ("기록됐습니다", "처리된 것을 확인하지 못했습니다"),
    ("기록됐습니다", "기록된 것을 확인해 주세요"),
    ("기록됐습니다", "기록된 예시를 확인했습니다"),
    ("신청서는", "다른 신청서는"),
    ("신청서는", "신청서의 첨부파일은"),
    ("신청서는", ""),
    ("08:40", "08:41"),
    ("KST", "UTC"),
    ("삭제", "반려"),
])
def test_dated_result_rejects_different_or_unconfirmed_event(change):
    source = "신청서는 08:40 KST에 삭제로 기록됐습니다."
    answer = source.replace(*change)
    assert not reply._matches(source, answer)
    assert not reply._matches(answer, source)


def test_implicit_record_subject_cannot_be_a_modifier():
    source = "배송신청 `XX012345678`은 승인 처리됐습니다. 로그에서 09:15에 승인으로 기록됐습니다."
    fact = "배송신청서 첨부파일은 09:15에 승인으로 기록된 것을 확인했습니다."
    raw = json.dumps({"conclusion": fact, "required_facts": [fact]}, ensure_ascii=False)
    with pytest.raises(reply.Incomplete, match="missing_timing") as failure:
        reply.render(raw, source=source, checked=True)
    prompt = reply.repair_prompt(failure.value)
    assert "빠진 사실" in prompt and "시간대" in prompt
    assert all(value not in prompt for value in ("XX012345678", "09:15", fact))


@pytest.mark.parametrize("issue", reply.ISSUES)
@pytest.mark.parametrize("topic", reply.TOPICS)
def test_repair_uses_only_fixed_diagnostics_and_keeps_output_contract(issue, topic):
    failure = reply.Incomplete(issue, topic)
    failure.args = ("private-draft@example.com",)
    prompt = reply.repair_prompt(failure)
    assert "private-draft" not in prompt
    assert reply.TOPICS[topic] in prompt
    assert reply.ISSUES[issue] in prompt
    for rule in ("같은 대화의 원래 조사 결과", "questioner-reply.md", "[DOUGLE_GUI_REPLY_V1]",
                 "required_facts", "conclusion", "sections", "민감정보", "불확실성",
                 "도구나 스킬을 호출하지 마세요", "재조사하거나 발송하지 마세요", "전체 구조화 JSON 객체 하나만"):
        assert rule in prompt


def test_unknown_repair_categories_fall_back_to_fixed_message():
    failure = reply.Incomplete("private-draft@example.com", "private-topic")
    assert reply.repair_prompt(failure) == reply.repair_prompt(reply.Incomplete("invalid"))


def test_review_marks_missing_draft_without_restoring_unverified_facts():
    source = "창구에서는 예약이 불가능합니다."
    raw = json.dumps({"conclusion": "예약 내역을 확인해 주세요.", "required_facts": ["수수료는 300원입니다."]})
    with pytest.raises(reply.Incomplete, match="unverified"):
        reply.render(raw, source=source, checked=True)
    text = reply.review_draft(raw, source=source)
    assert text.startswith("[확인 필요]\n안녕하세요")
    assert reply.safe(text) and text.count("✦ dougle") == 1
    assert "예약 내역" in text and "300원" not in text and source not in text


@pytest.mark.parametrize("packet", [
    {"unavailable": True}, {"conclusion": ""}, {"conclusion": "문의는 user@example.org로 해 주세요."},
    {"conclusion": "확인했습니다.", "sections": [{"title": "김철수님", "type": "paragraph", "body": "확인했습니다."}]},
    {"conclusion": "확인했습니다.", "required_facts": ["응답은 대기 중입니다.", "사번: 123입니다."]},
    {"conclusion": "확인했습니다.", "required_facts": ["응답은 대기 중입니다.", "문장 아님"]},
    {"conclusion": "확인했습니다.", "required_facts": ["발급 후 3시간 유효합니다.", "발급 후 5시간 유효합니다."]},
    {"conclusion": "확인했습니다. 발급 후 5시간 유효합니다."},
])
def test_missing_does_not_hide_invalid_unsafe_or_conflicting_content(packet):
    with pytest.raises(ValueError):
        reply.review_draft(json.dumps(packet), source="발급 후 3시간 유효합니다.")


@pytest.mark.parametrize(("source", "before", "after"), [
    ("계약서는 07:20 KST에 승인 처리됐습니다.", "07:20", "07:21"),
    ("계약서는 07:20 KST에 승인 처리됐습니다.", "승인", "취소"),
    ("계약서는 07:20 KST에 승인 처리됐습니다.", "KST", "UTC"),
    ("주문 화면에서 A에서 B로 변경하면 저장됩니다.", "A에서 B로", "B에서 A로"),
    ("신청 화면에서 제출하기를 누르지 않았습니다.", "누르지 않았습니다", "눌렀습니다"),
    ("신청서의 처리 여부는 확인되지 않았습니다.", "확인되지 않았습니다", "확인됐습니다"),
    ("상품이 없다면 수량을 0으로 입력해 주세요.", "0으로", "2로"),
])
def test_review_allows_missing_event_but_rejects_changed_event(source, before, after):
    raw = json.dumps({"conclusion": "추가 확인이 필요합니다."})
    assert reply.review_draft(raw, source=source).startswith("[확인 필요]")
    with pytest.raises(ValueError):
        reply.review_draft(json.dumps({"conclusion": source.replace(before, after)}), source=source)


LOOKUP_SOURCE = "RMS 조회 결과, 추가로 해제할 재고 할당 내역도 확인되지 않았습니다."
LOOKUP_REPLY = "2026-12-23 10:57~10:58 RMS 조회 기준으로 추가로 해제할 재고 할당 내역은 확인되지 않았습니다."


@pytest.mark.parametrize("prefix", [
    "2026-12-23 10:57~10:58 RMS 조회 기준으로",
    "2026-12-23 10:57~10:58 KST 기준으로 RMS에서",
    "12월 23일 10시 57분~10시 58분 RMS 조회 기준으로",
    "2026-12-23 10:57~10:58 KST RMS 조회 기준으로",
])
def test_lookup_time_and_particle_do_not_change_finding(prefix):
    answer = prefix + " 추가로 해제할 재고 할당 내역은 확인되지 않았습니다."
    raw = json.dumps({"conclusion": answer, "required_facts": [answer]})
    assert answer in reply.render(raw, source=LOOKUP_SOURCE, checked=True)


@pytest.mark.parametrize(("source", "changed"), [
    (LOOKUP_SOURCE, LOOKUP_REPLY.replace("되지 않았습니다", "됐습니다")),
    (LOOKUP_SOURCE, LOOKUP_REPLY.replace("RMS", "WMS")),
    (LOOKUP_SOURCE, LOOKUP_REPLY.replace("재고", "주문")),
    (LOOKUP_SOURCE, LOOKUP_REPLY.replace("해제할", "등록할")),
    (LOOKUP_SOURCE.replace("내역도", "내역 3건도"), LOOKUP_REPLY.replace("내역은", "내역 4건은")),
    (LOOKUP_REPLY, LOOKUP_REPLY.replace("12-23", "12-24")),
    (LOOKUP_REPLY, LOOKUP_REPLY.replace("10:58", "10:59")),
])
def test_lookup_changes_block_render_and_review(source, changed):
    raw = json.dumps({"conclusion": changed, "required_facts": [changed]})
    assert not reply._matches(source, changed)
    with pytest.raises(reply.Incomplete):
        reply.render(raw, source=source, checked=True)
    with pytest.raises(reply.Incomplete):
        reply.review_draft(raw, source=source)
