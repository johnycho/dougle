import pytest

from dougle_gui.store import Store, StoreError, parse_topic


def test_overview_counts_topics_claims_sources_and_bindings(store_root):
    overview = Store(store_root).overview()
    assert overview["exists"] is True
    assert overview["topics"] == 3
    assert overview["claims"] == 4
    assert overview["sources"] == 2
    assert overview["source_states"] == {"partial": 1, "read": 1}
    binding = overview["bindings"][0]
    assert binding["repository"] == "github.com/example/knowledge"
    assert binding["project"] == "receiving"
    assert binding["merged"] == "abc1234def"
    assert binding["published"] == ""
    assert binding["pending"] == ""
    assert binding["operation"] == "completed"
    assert binding["operation_at"] == "2026-01-01T00:00:00Z"
    assert binding["operation_kind"] == "fetch"


def test_imported_topic_marks_every_claim_needs_recheck(store_root):
    topic = Store(store_root).topic("receiving")
    assert topic.imported is True
    assert topic.about == "입하 확정의 조건과 기록 흐름"
    assert [c.id for c in topic.claims] == ["C01", "C02"]
    assert {c.freshness for c in topic.claims} == {"needs_recheck"}
    assert topic.claims[0].title == "저장 위치"
    assert topic.claims[0].provenance == "observed"
    assert topic.claims[1].provenance == "reported"
    assert topic.claims[1].conflict is True
    assert topic.claims[0].conflict is False


def test_local_topic_uses_header_freshness_and_body_provenance(store_root):
    topic = Store(store_root).topic("rts-mail")
    assert topic.imported is False
    claim = topic.claims[0]
    assert claim.freshness == "current_at_observation"
    assert claim.provenance == "observed"
    assert "09:00" in claim.body


def test_mixed_provenance_suffix_is_kept():
    topic = parse_topic("x", "", "# X\n### C01 — 규칙 (observed: S001 / reported: S035)\n본문\n")
    assert topic.claims[0].provenance == "observed / reported"
    assert topic.claims[0].title == "규칙"


def test_legacy_collection_is_qualified(store_root):
    store = Store(store_root)
    keys = [t.key for t in store.topics()]
    assert "old~receiving" in keys and "receiving" in keys
    assert store.topic("old~receiving").title == "옛 입하 노트"


@pytest.mark.parametrize("key", ["../index", "a/b", "..", "", "x~../y", "~"])
def test_invalid_ids_are_rejected(store_root, key):
    with pytest.raises(StoreError):
        Store(store_root).topic(key)


def test_symlink_outside_store_is_not_read(store_root, tmp_path):
    secret = tmp_path / "secret.md"
    secret.write_text("# secret\n", encoding="utf-8")
    (store_root / "knowledge" / "leak.md").symlink_to(secret)
    store = Store(store_root)
    with pytest.raises(StoreError):
        store.topic("leak")
    assert "leak" not in [t.key for t in store.topics()]


def test_missing_store_is_empty_not_error(tmp_path):
    store = Store(tmp_path / "none")
    overview = store.overview()
    assert overview["exists"] is False
    assert overview["topics"] == 0
    assert store.index_text() == ""
    assert store.bindings() == []


def test_search_ranks_claims_and_sources(store_root):
    hits = Store(store_root).search("회송 메일")
    assert hits[0]["key"] == "rts-mail"
    hits = Store(store_root).search("receipt")
    assert any(h["type"] == "claim" and h["claim"] == "C01" for h in hits)
    assert any(h["type"] == "source" and h["key"] == "S001" for h in Store(store_root).search("Receiving service"))
    assert Store(store_root).search("   ") == []


def test_schedules_summarize_inquiry_states(store_root):
    schedules = Store(store_root).schedules()
    assert schedules == [
        {"id": "m1", "channel": "#qna", "status": "active", "last_success": "",
         "inquiries": {"awaiting_approval": 1, "sent": 1}}
    ]


def test_store_reading_never_writes(store_root):
    before = {p: p.stat().st_mtime_ns for p in store_root.rglob("*") if p.is_file()}
    store = Store(store_root)
    store.overview()
    store.search("입하")
    store.schedules()
    after = {p: p.stat().st_mtime_ns for p in store_root.rglob("*") if p.is_file()}
    assert before == after


def test_removal_preview_counts_claims_that_depend_on_the_selection(store_root):
    store = Store(store_root)
    one = store.removal_preview(["S001"], [])
    assert one["sources"] == [{"key": "S001", "title": "S001 — Receiving service", "state": "partial"}]
    assert (one["topics"], one["claims_only"], one["claims_shared"], one["topics_emptied"]) == (1, 1, 0, 0)
    # rts-mail's claim names no source itself and inherits the topic's source list.
    two = store.removal_preview(["S002"], [])
    assert (two["topics"], two["claims_only"], two["topics_emptied"]) == (2, 2, 1)
    assert {t["key"]: t["emptied"] for t in two["topic_list"]} == {"receiving": False, "rts-mail": True}


def test_removal_preview_deletes_a_package_topic_whole(store_root):
    store = Store(store_root)
    package = store.removal_preview([], ["example"])
    assert package["packages"][0]["project"] == "receiving"
    # The imported topic goes whole, even though both of its claims also cite local source records.
    assert (package["topics"], package["claims_only"], package["claims_shared"], package["topics_emptied"]) == (1, 2, 0, 1)
    both = store.removal_preview(["S001", "S002"], ["example"])
    assert (both["claims_only"], both["claims_shared"], both["topics_emptied"]) == (3, 0, 2)


def test_removal_preview_rejects_unknown_targets_and_never_writes(store_root):
    store = Store(store_root)
    before = {p: p.stat().st_mtime_ns for p in store_root.rglob("*") if p.is_file()}
    with pytest.raises(StoreError, match="unknown_source"):
        store.removal_preview(["S999"], [])
    with pytest.raises(StoreError, match="unknown_package"):
        store.removal_targets([], ["nope"])
    store.removal_preview(["S001", "S002"], ["example"])
    assert before == {p: p.stat().st_mtime_ns for p in store_root.rglob("*") if p.is_file()}


def test_a_package_without_its_knowledge_is_no_longer_a_cleanup_target(store_root):
    store = Store(store_root)
    (store_root / "sources" / "S003.md").write_text(
        "# S003 — Imported API\nState: read\nImported-From: github.com/example/knowledge knowledge/receiving S001\n",
        encoding="utf-8")
    assert {s["key"]: s["package"] for s in store.sources()} == {"S001": "", "S002": "", "S003": "example"}
    assert "origin" not in store.source("S003")
    assert store.bindings()[0]["holds_knowledge"] is True
    assert store.removal_targets([], ["example"])[1][0]["id"] == "example"
    # A binding left by an earlier version after its notes were deleted holds nothing: not a cleanup target.
    binding = store_root / "sharing" / "example" / "binding.md"
    binding.write_text("State: removed 2026-12-04T00:00:00Z (dougle-remove)\n" + binding.read_text(), encoding="utf-8")
    (store_root / "sources" / "S003.md").unlink()
    for note in (store_root / "knowledge").glob("*.md"):
        if "Imported-From" in note.read_text(encoding="utf-8"):
            note.unlink()
    assert store.bindings()[0]["holds_knowledge"] is False
    with pytest.raises(StoreError, match="package_already_removed"):
        store.removal_targets([], ["example"])


def test_source_destinations_use_only_matching_publication_receipts(store_root):
    import json

    for i, repo in enumerate(["team/one", "team/two", "team/one", "team/stale", "team/fetched"]):
        path = store_root / "sharing" / f"publish-{i}"
        path.mkdir()
        commit = "" if i == 4 else "1234567"
        (path / "binding.md").write_text(f"Repository: https://github.com/{repo}\nLast published commit: {commit}\n")
        (path / "published-sources.json").write_text(json.dumps({
            "commit": "abcdef1" if i == 3 else commit, "repository": repo, "sources": ["S001"],
        }))
    store = Store(store_root)
    assert store.source("S001")["published"] == ["team/one", "team/two"]
    assert next(s for s in store.sources() if s["key"] == "S002")["published"] == []


def test_material_units_follow_exact_connected_source(store_root):
    store = Store(store_root)
    folder = store_root / "materials/S001"
    folder.mkdir(parents=True)
    (folder / "U000001.md").write_text("# 예외\n취소 보류")
    (folder / "U000002.md").symlink_to(folder / "U000001.md")
    assert store.material_units("S001") == [{"id": "U000001", "title": "예외"}]
    assert "취소 보류" in store.material_text("S001", "U000001")
    for key, unit in [("S999", "U000001"), ("S001", "U000002"), ("S001", "../../index")]:
        with pytest.raises(StoreError):
            store.material_text(key, unit)
