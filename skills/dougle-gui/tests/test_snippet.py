"""The excerpt a search list shows when a row's own text does not hold every word searched."""

from dougle_gui.snippet import best_snippet, missing, search_words, snippet


def test_search_words_are_lower_case_and_capped():
    assert search_words("  CAPA  예약 ", 8) == ["capa", "예약"]
    assert search_words("a b c d", 2) == ["a", "b"]


def test_missing_words_are_the_ones_the_shown_text_lacks_any_case():
    assert missing(["capa", "예약", "수량"], "입고 CAPA 예약") == ["수량"]


def test_a_snippet_is_one_line_around_the_first_word_with_ellipses_where_cut():
    text = "가" * 60 + "\n 차이   수량을 \t다시 셉니다 " + "나" * 60
    got = snippet(text, ["수량", "차이"], side=10)
    # Around 차이 (it comes first), ten characters on each side, spaces collapsed, cut on both ends.
    assert got == "…" + "가" * 9 + " 차이 수량을 다시 셉니…"
    # Nothing cut at the edges of a short text; any case; '' when no word is there.
    assert snippet("입고 CAPA 미리 확보", ["capa"]) == "입고 CAPA 미리 확보"
    assert snippet("입고 확보", ["capa"]) == ""
    assert snippet(None, ["x"]) == ""


def test_a_snippet_treats_the_words_as_plain_text():
    assert snippet("값은 a.b(1)* 입니다", ["(1)*"]) == "값은 a.b(1)* 입니다"
    assert snippet("값은 axb 입니다", ["a.b"]) == ""


def test_the_best_snippet_comes_from_the_field_holding_the_most_words():
    fields = ["메일만 보냈습니다", "", "회송 메일을 09:00에 보냈습니다"]
    assert best_snippet(fields, ["회송", "메일"]) == "회송 메일을 09:00에 보냈습니다"
    assert best_snippet(fields, ["메일"]) == "메일만 보냈습니다"
    assert best_snippet(fields, ["없는말"]) == ""
