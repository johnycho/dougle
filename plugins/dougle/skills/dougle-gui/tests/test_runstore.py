import json
import time

from dougle_gui import runs as runs_module
from dougle_gui.runs import Runner
from dougle_gui.runstore import RunStore

from .test_runs import wait


def saved(root, run_id, timeout=10):
    """The run's record once it is written with a finished status (the exit event goes out just before)."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        path = root / f"{run_id}.json"
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            if data["status"] != "running":
                return data
        time.sleep(0.05)
    raise AssertionError("record not written")


def test_runs_survive_a_restart(fake_claude, tmp_path):
    binary, _ = fake_claude
    root = tmp_path / "runs"
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, store=RunStore(root), plan_dir=tmp_path / "plans")
    ask = wait(runner.start("ask", "질문", source="3qna 자동화"))
    prepare = wait(runner.start("publish", "https://github.com/org/knowledge"))
    record = saved(root, ask.id)
    assert record["source"] == "3qna 자동화" and record["result"] == "최종 답변입니다."
    assert "argv" not in record and "secret" not in record
    from .test_agents import make_reviewed_copy, publish_context
    folder = tmp_path / f".dougle-preflight-{prepare.id}"
    spec = make_reviewed_copy(folder)
    folder.chmod(0o700)
    items = publish_context(tmp_path, spec)["add_items"]
    runner.plan_path(prepare.id).write_text(json.dumps(dict(
        format="dougle-publish-plan/v1", repository="demo/test", branch="main", package="knowledge/demo",
        remote_commit=spec["parent"], add=items, preflight=spec)))
    saved(root, prepare.id)
    assert not list(root.glob("*.tmp"))
    again = Runner(claude_bin=str(binary), workdir=tmp_path, store=RunStore(root), plan_dir=tmp_path / "plans")
    loaded = again.runs[ask.id]
    assert loaded.summary() | {"events": 0} == ask.summary() | {"events": 0}
    assert loaded.events == ask.events and loaded.closed
    # A finished preparation can still be confirmed after the restart: it resumes the same session.
    assert not any(item["hold"] for item in again.plan(prepare.id)["add"])
    folder.rename(tmp_path / "unavailable")
    assert all(item["structural"] for item in again.plan(prepare.id)["add"])
    (tmp_path / "unavailable").rename(folder)
    confirm = wait(again.confirm_publish(prepare.id, {"add": ["S001/C01", "S001"]}))
    assert confirm.summary()["root"] == prepare.id and saved(root, confirm.id)["parent"] == prepare.id


def test_a_run_cut_off_by_the_restart_is_interrupted(tmp_path):
    store = RunStore(tmp_path / "runs")
    store.write({"id": "a" * 12, "kind": "connect", "title": "x", "phase": "run", "status": "running",
                 "created": 1.0, "last_activity": 5.0, "events": [
                     {"kind": "session", "session": "s"}, {"kind": "approval", "id": "ab12cd34", "tool": "Bash"}]})
    (tmp_path / "runs" / "broken.json").write_text("{", encoding="utf-8")
    run = Runner(store=store).runs["a" * 12]
    assert run.status == "interrupted" and run.finished == 5.0 and run.closed
    assert run.summary()["pending_approvals"] == 0 and run.summary()["root"] == "a" * 12
    assert [e["kind"] for e in run.events][-2:] == ["approval_done", "exit"]
    assert run.events[-2]["reason"] == "run_ended" and run.events[-1]["status"] == "interrupted"


def test_trim_removes_the_oldest_records_too(fake_claude, tmp_path, monkeypatch):
    binary, _ = fake_claude
    root = tmp_path / "runs"
    monkeypatch.setattr(runs_module, "KEEP_STORED_RUNS", 2)
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, store=RunStore(root))
    ids = []
    for n in range(3):
        run = wait(runner.start("ask", f"질문 {n}"))
        saved(root, run.id)
        ids.append(run.id)
    assert set(runner.runs) == set(ids[1:])
    assert sorted(p.stem for p in root.glob("*.json")) == sorted(ids[1:])
