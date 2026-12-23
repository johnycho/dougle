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
