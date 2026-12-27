import http.client
import json
import time

from dougle_gui.server import url

from .helpers import TOKEN, request


def test_binds_loopback_and_prints_token_url(server):
    app, _ = server
    assert url(app) == f"http://127.0.0.1:{app.port}/#token={TOKEN}"


def test_static_page_is_served_with_csp(server):
    app, _ = server
    status, body, response = request(app, "GET", "/", token=None)
    assert status == 200 and b"dougle" in body
    assert "frame-ancestors 'none'" in response.getheader("Content-Security-Policy")
    assert request(app, "GET", "/app.js", token=None)[0] == 200
    # The tab icon is served without the token, as the browser asks for it on its own.
    conn = http.client.HTTPConnection("127.0.0.1", app.port, timeout=5)
    conn.request("GET", "/favicon.png", headers={"Host": f"127.0.0.1:{app.port}"})
    icon = conn.getresponse()
    assert icon.status == 200 and icon.getheader("Content-Type") == "image/png" and icon.read()[:8] == b"\x89PNG\r\n\x1a\n"
    conn.close()


def test_api_requires_token(server):
    app, _ = server
    assert request(app, "GET", "/api/overview", token=None)[:2] == (401, {"error": "invalid_token"})
    assert request(app, "GET", "/api/overview", token="wrong")[0] == 401
    assert request(app, "GET", f"/api/overview?token={TOKEN}", token=None)[0] == 200
    assert request(app, "POST", f"/api/runs?token={TOKEN}", token=None, body={"kind": "ask", "input": "x"})[0] == 401


def test_foreign_host_and_origin_are_rejected(server):
    app, calls = server
    assert request(app, "GET", "/api/overview", host="evil.example")[0] == 403
    status, data, _ = request(app, "POST", "/api/runs", body={"kind": "ask", "input": "x"},
                              headers={"Origin": "http://evil.example"})
    assert (status, data) == (403, {"error": "invalid_origin"})
    assert calls() == []


def test_knowledge_endpoints(server):
    app, _ = server
    status, overview, _ = request(app, "GET", "/api/overview")
    assert status == 200 and overview["topics"] == 3
    topics = request(app, "GET", "/api/topics")[1]
    receiving = next(t for t in topics if t["key"] == "receiving")
    assert receiving["freshness"] == {"needs_recheck": 2} and receiving["conflicts"] == 1
    topic = request(app, "GET", "/api/topics/receiving")[1]
    assert topic["claims"][0]["id"] == "C01" and "text" in topic
    assert request(app, "GET", "/api/topics/old~receiving")[1]["title"] == "옛 입하 노트"
    assert request(app, "GET", "/api/topics/missing")[0] == 404
    assert request(app, "GET", "/api/topics/..%2Findex")[0] in (400, 404)
    assert request(app, "GET", "/api/sources/S001")[1]["state"] == "partial"
    assert request(app, "GET", "/api/question-history")[1] == []
    folder = app.store.root / "materials/S001"
    folder.mkdir(parents=True)
    (folder / "U000001.md").write_text("# 검수\n입고 보류")
    assert request(app, "GET", "/api/sources/S001")[1]["units"] == [{"id": "U000001", "title": "검수"}]
    assert request(app, "GET", "/api/sources/S001/U000001")[1] == {"text": "# 검수\n입고 보류"}
    assert request(app, "GET", "/api/removal?sources=S001")[1]["material_units"] == 1
    assert request(app, "POST", "/api/runs", body={"kind": "publish", "input": "공유", "history_refs": []})[0] == 400
    assert request(app, "GET", "/api/search?q=%ED%9A%8C%EC%86%A1")[1][0]["key"] == "rts-mail"
    assert request(app, "GET", "/api/bot")[0] == 404
    assert request(app, "POST", "/api/bot/start", body={})[0] == 404


def test_run_lifecycle_over_http_and_sse(server):
    app, calls = server
    status, run, _ = request(app, "POST", "/api/runs", body={"kind": "ask", "input": "회송 흐름"})
    assert status == 201 and run["kind"] == "ask"
    conn = http.client.HTTPConnection("127.0.0.1", app.port, timeout=15)
    conn.request("GET", f"/api/runs/{run['id']}/events?token={TOKEN}", headers={"Host": f"127.0.0.1:{app.port}"})
    response = conn.getresponse()
    assert response.getheader("Content-Type").startswith("text/event-stream")
    stream = response.read().decode()
    conn.close()
    events = [json.loads(line[6:]) for line in stream.splitlines() if line.startswith("data: {\"")]
    assert [e["seq"] for e in events] == list(range(1, len(events) + 1))
    assert events[-1]["kind"] == "exit" and "event: end" in stream
    detail = request(app, "GET", f"/api/runs/{run['id']}")[1]
    assert detail["status"] == "done" and detail["result"] == "최종 답변입니다."
    assert request(app, "GET", "/api/runs")[1][0]["id"] == run["id"]
    assert calls()[0][calls()[0].index("-p") + 1].startswith("/dougle:dougle-ask 회송 흐름\n\n")


def test_run_request_validation(server):
    app, calls = server
    assert request(app, "POST", "/api/runs", body={"kind": "rm", "input": "x"})[1] == {"error": "invalid_kind"}
    assert request(app, "POST", "/api/runs", body={"kind": "ask", "input": "x", "session": "; rm -rf"})[1] == {
        "error": "invalid_session"}
    status, data, _ = request(app, "POST", "/api/runs", body=None, headers={"Content-Type": "text/plain"})
    assert status == 415
    assert request(app, "POST", "/api/runs/abcdefabcdef/confirm", body={})[0] == 404
    assert calls() == []


def test_default_mode_needs_no_token(open_server):
    app, _ = open_server
    assert url(app) == f"http://127.0.0.1:{app.port}/"
    assert request(app, "GET", "/api/overview", token=None)[0] == 200
    status, run, _ = request(app, "POST", "/api/runs", token=None, body={"kind": "ask", "input": "질문"})
    assert status == 201


def test_default_mode_still_blocks_cross_site_requests(open_server):
    app, calls = open_server
    assert request(app, "GET", "/api/overview", token=None, host="evil.example")[0] == 403
    status, _, response = request(app, "GET", "/api/overview", token=None, headers={"Origin": "http://evil.example"})
    assert response.getheader("Access-Control-Allow-Origin") is None
    assert request(app, "POST", "/api/runs", token=None, body={"kind": "ask", "input": "x"},
                   headers={"Origin": "http://evil.example"})[0] == 403
    # A cross-site form can only send simple content types; every POST requires JSON.
    for path in ("/api/runs", "/api/runs/abcdefabcdef/cancel", "/api/runs/abcdefabcdef/confirm"):
        assert request(app, "POST", path, token=None, headers={"Content-Type": "text/plain"})[0] == 415
    assert request(app, "OPTIONS", "/api/runs", token=None)[0] == 501
    assert calls() == []


def test_runs_accept_an_automation_source(server):
    app, _ = server
    status, run, _ = request(app, "POST", "/api/runs", body={"kind": "ask", "input": "질문", "source": "3qna 자동화"})
    assert status == 201 and run["source"] == "3qna 자동화"
    for _ in range(100):
        if request(app, "GET", f"/api/runs/{run['id']}")[1]["status"] != "running":
            break
        time.sleep(0.05)
    assert request(app, "GET", f"/api/runs/{run['id']}")[1]["source"] == "3qna 자동화"
    assert next(r for r in request(app, "GET", "/api/runs")[1] if r["id"] == run["id"])["source"] == "3qna 자동화"
    assert request(app, "POST", "/api/runs", body={"kind": "ask", "input": "x", "source": 3})[:2] == (
        400, {"error": "invalid_source"})


def test_removal_preview_and_start(server):
    app, calls = server
    status, preview, _ = request(app, "GET", "/api/removal?sources=S001,S002&packages=example")
    assert status == 200 and preview["claims_only"] == 3 and preview["packages"][0]["id"] == "example"
    assert request(app, "GET", "/api/removal")[1] == {"error": "empty_selection"}
    assert request(app, "GET", "/api/removal?sources=S999")[:2] == (400, {"error": "unknown_source"})
    assert request(app, "GET", "/api/removal?sources=..%2Fx")[1] == {"error": "invalid_selection"}
    status, run, _ = request(app, "POST", "/api/removal",
                             body={"sources": ["S001"], "packages": ["example"]})
    assert status == 201 and run["kind"] == "remove" and run["title"] == "삭제: 소스 S001 · 패키지 receiving"
    for _ in range(200):
        if request(app, "GET", f"/api/runs/{run['id']}")[1]["status"] != "running":
            break
        time.sleep(0.05)
    prompt = calls()[0][calls()[0].index("-p") + 1]
    assert prompt.startswith("/dougle:dougle-remove ") and "작업: 삭제." in prompt
    assert "S001 (S001 — Receiving service)" in prompt and "example = github.com/example/knowledge" in prompt


def test_removal_start_validation(server):
    app, calls = server
    assert request(app, "POST", "/api/removal", body={"action": "delete"})[1] == {"error": "empty_selection"}
    assert request(app, "POST", "/api/removal", body={"action": "wipe", "sources": ["S001"]})[1] == {
        "error": "invalid_action"}
    assert request(app, "POST", "/api/removal", body={"action": "disconnect", "sources": ["S001"]})[1] == {
        "error": "invalid_action"}
    assert request(app, "POST", "/api/removal", body={"action": "delete", "packages": ["nope"]})[1] == {
        "error": "unknown_package"}
    assert request(app, "POST", "/api/removal", body={"action": "delete", "sources": "S001"})[1] == {
        "error": "invalid_selection"}
    assert request(app, "POST", "/api/removal", body={"action": "delete", "sources": ["S001"]},
                   headers={"Origin": "http://evil.example"})[0] == 403
    assert calls() == []


def test_follow_up_over_http_continues_a_connect_run(server):
    app, calls = server
    status, run, _ = request(app, "POST", "/api/runs", body={"kind": "connect", "input": "FAIL ~/repo"})
    for _ in range(200):
        detail = request(app, "GET", f"/api/runs/{run['id']}")[1]
        if detail["status"] != "running":
            break
        time.sleep(0.05)
    status, follow, _ = request(app, "POST", "/api/runs",
                                body={"kind": "connect", "input": "범위를 줄여 다시 시도해 주세요", "session": detail["session"]})
    assert status == 201 and follow["parent"] == run["id"] and follow["root"] == run["id"]


def test_publish_plan_and_picked_confirm_over_http(server, tmp_path, monkeypatch):
    import json
    app, calls = server
    app.runner.plan_dir = tmp_path / "plans"
    status, run, _ = request(app, "POST", "/api/runs", body={"kind": "publish", "input": "https://github.com/org/k"})
    deadline = time.time() + 10
    while app.runner.runs[run["id"]].status == "running" and time.time() < deadline:
        time.sleep(0.05)
    assert request(app, "GET", f"/api/runs/{run['id']}/plan")[0] == 404
    (tmp_path / "plans" / f"{run['id']}.json").write_text(json.dumps({
        "format": "dougle-publish-plan/v1", "remote_commit": "abc", "add": [{"id": "S001/C01", "statement": "x"}],
        "remove": [], "kept": [], "remote_new": 0}), encoding="utf-8")
    status, plan, _ = request(app, "GET", f"/api/runs/{run['id']}/plan")
    assert status == 200 and plan["add"][0]["id"] == "S001/C01"
    status, data, _ = request(app, "POST", f"/api/runs/{run['id']}/confirm", body={"selection": {"revision": plan["revision"], "add": ["nope"]}})
    assert status == 400 and data["error"] == "invalid_selection"
    assert plan["add"][0]["structural"] and "사본" in plan["add"][0]["hold"]
    status, data, _ = request(app, "POST", f"/api/runs/{run['id']}/confirm",
                              body={"selection": {"revision": plan["revision"], "add": ["S001/C01"]}})
    assert status == 400 and data["error"] == "invalid_selection"
    monkeypatch.setattr("dougle_gui.agents.publication.preflight", lambda *args: None)
    status, confirm, _ = request(app, "POST", f"/api/runs/{run['id']}/confirm", body={"selection": {"revision": plan["revision"], "add": ["S001/C01"]}})
    assert status == 201 and confirm["phase"] == "confirm"


def test_held_item_fix_proposal_and_apply_over_http(server, tmp_path):
    import json
    app, _ = server
    app.runner.plan_dir = tmp_path / "plans"

    def finish(run_id):
        deadline = time.time() + 10
        while app.runner.runs[run_id].status == "running" and time.time() < deadline:
            time.sleep(0.05)

    _, run, _ = request(app, "POST", "/api/runs", body={"kind": "publish", "input": "https://github.com/org/k"})
    finish(run["id"])
    (tmp_path / "plans" / f"{run['id']}.json").write_text(json.dumps({
        "format": "dougle-publish-plan/v1", "add": [{"id": "S001/C01", "statement": "[보류: 직원 이름] 이력"}],
        "remove": [], "kept": []}), encoding="utf-8")
    status, plan, _ = request(app, "GET", f"/api/runs/{run['id']}/plan")
    assert status == 200 and plan["add"][0]["hold"] == "직원 이름" and plan["add"][0]["statement"] == "이력"
    status, data, _ = request(app, "POST", f"/api/runs/{run['id']}/fix", body={"items": ["nope"]})
    assert status == 400 and data["error"] == "fix_selection_invalid"
    status, fix, _ = request(app, "POST", f"/api/runs/{run['id']}/fix", body={"items": ["S001/C01"]})
    assert status == 201 and fix["phase"] == "fix" and fix["root"] == run["id"]
    finish(fix["id"])
    assert request(app, "GET", f"/api/runs/{fix['id']}/fix")[0] == 404
    (tmp_path / "plans" / f"{fix['id']}.fix.json").write_text(json.dumps({"format": "dougle-publish-fix/v1", "items": [
        {"id": "S001/C01", "action": "edit", "original": "김 담당 보고", "proposed": "담당자 보고"}]}), encoding="utf-8")
    status, proposals, _ = request(app, "GET", f"/api/runs/{fix['id']}/fix")
    assert status == 200 and proposals["items"][0]["proposed"] == "담당자 보고" and proposals["parent"] == run["id"]
    status, apply, _ = request(app, "POST", f"/api/runs/{run['id']}/fix/apply", body={"picks": [{"run": fix["id"], "id": "S001/C01"}]})
    assert status == 201 and apply["phase"] == "prepare" and apply["parent"] == run["id"]



def test_tailscale_serve_names_are_accepted_only_when_given(server):
    app, _ = server
    phone = "pc.tail1234.ts.net"
    assert request(app, "GET", "/api/overview", host=phone)[0] == 403
    app.remote_hosts = ("pc.tail1234.ts.net", "100.101.1.2")
    assert request(app, "GET", "/api/overview", host=phone)[0] == 200
    assert request(app, "GET", "/api/overview", host="100.101.1.2")[0] == 200
    assert request(app, "GET", "/api/overview", host=f"{phone}:{app.port}")[0] == 403
    status, data, _ = request(app, "POST", "/api/runs", host=phone, body={"kind": "nope"},
                              headers={"Origin": f"http://{phone}"})
    assert data != {"error": "invalid_origin"} and status != 403
    status, data, _ = request(app, "POST", "/api/runs", host=phone, body={"kind": "nope"},
                              headers={"Origin": f"https://{phone}"})
    assert data != {"error": "invalid_origin"} and status != 403
    assert request(app, "POST", "/api/runs", host=phone, body={"kind": "ask", "input": "x"},
                   headers={"Origin": "http://evil.example"})[0] == 403
    assert request(app, "POST", "/api/runs", body={"kind": "ask", "input": "x"},
                   headers={"Origin": f"https://127.0.0.1:{app.port}"})[0] == 403
    app.remote_path = "/dougle"
    assert url(app, phone) == f"http://{phone}/dougle/#token={TOKEN}"
    assert url(app, phone, "https") == f"https://{phone}/dougle/#token={TOKEN}"
    # Serve strips /dougle, so the page itself tells the browser where its files and API are.
    assert b'<base href="/dougle/">' in request(app, "GET", "/", host=phone, token=None)[1]
    assert b'<base href="/">' in request(app, "GET", "/", token=None)[1]


def test_plain_http_from_the_tailnet_is_sent_to_https(open_server):
    app, _ = open_server
    app.remote_hosts, app.remote_path = ("pc.tail1234.ts.net", "pc"), "/dougle"
    assert request(app, "GET", "/", host="pc", token=None)[0] == 200
    app.remote_https = "pc.tail1234.ts.net"
    status, _, response = request(app, "GET", "/app.js?v=1", host="pc", token=None)
    assert status == 308 and response.getheader("Location") == "https://pc.tail1234.ts.net/dougle/app.js?v=1"
    assert request(app, "GET", "/", host="pc.tail1234.ts.net", token=None,
                   headers={"X-Forwarded-Proto": "https"})[0] == 200
    assert request(app, "GET", "/", token=None)[0] == 200


def test_tailscale_serve_names_work_without_a_token_but_not_for_internal_calls(open_server):
    app, _ = open_server
    app.remote_hosts = ("pc.tail1234.ts.net",)
    assert request(app, "GET", "/api/overview", host="pc.tail1234.ts.net", token=None)[0] == 200
    assert request(app, "GET", "/api/overview", host="evil.example", token=None)[0] == 403
    # Serve connects from 127.0.0.1 as well; the internal approval call answers only to the local name.
    assert request(app, "POST", "/api/internal/approvals", host="pc.tail1234.ts.net", token=None,
                   body={"run": "x", "secret": "y", "tool": "z"})[0] == 404
    assert request(app, "POST", "/api/internal/approvals", token=None,
                   body={"run": "x", "secret": "y", "tool": "z"})[0] != 404


def test_local_recovery_uses_pinned_record_and_checks_backup_bytes(server, store_root):
    import subprocess
    from pathlib import Path

    app, calls = server
    folder = store_root / "recovery/op-7"
    saved = folder / "before/knowledge/입고.md"
    saved.parent.mkdir(parents=True)
    saved.write_text("private backup text")
    helper = Path(__file__).resolve().parents[2] / "dougle-remove/assets/recovery.pl"
    files = json.loads(subprocess.check_output(["/usr/bin/perl", str(helper), "inventory", "op-7"],
                                               env={"DOUGLE_RECOVERY_STORE": str(store_root)}))
    assert list(files) == ["knowledge/입고.md"]
    record = dict(format="dougle-recovery/v1", kind="source", title="입고", deleted_at="2026-12-22T00:00:00Z",
                  targets=["S001"], files=files, state="ready")
    path = folder / "record.json"
    url = "/api/recoveries"
    for invalid in ({"state": "pending"}, {"state": "restored"}, {"files": {"../outside": "a"*64}}):
        path.write_text(json.dumps({**record, **invalid}))
        assert request(app, "GET", url)[:2] == (200, [])
    path.write_text(json.dumps(record))
    status, rows, _ = request(app, "GET", url)
    assert status == 200 and rows[0]["title"] == "입고" and "private" not in str(rows) and "S001" not in str(rows)
    choice = {"ref": rows[0]["ref"]}
    path.write_text(json.dumps({**record, "title": "다른 항목"}))
    assert request(app, "POST", url, body=choice)[0] == 400
    path.write_text(json.dumps(record))
    saved.write_text("changed")
    assert request(app, "POST", url, body=choice)[0] == 400
    saved.unlink()
    saved.symlink_to(store_root / "index.md")
    assert request(app, "GET", url)[:2] == (200, [])
    saved.unlink()
    saved.write_text("private backup text")
    assert not calls()
    status, run, _ = request(app, "POST", url, body=choice)
    assert status == 201 and run["kind"] == "remove"
    command = app.runner.runs[run["id"]].argv
    prompt = command[command.index("-p") + 1]
    assert "복구 ID op-7" in prompt and choice["ref"] in prompt and "private backup text" not in prompt
