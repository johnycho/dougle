import json

import pytest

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
