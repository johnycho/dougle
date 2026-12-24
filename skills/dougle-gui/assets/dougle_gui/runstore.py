"""Keep run records on disk so the run list survives a GUI restart (a self-update included).

One JSON file per run. The argv and the approval secret are not written, nor the approval bookkeeping; a run
that was still going when the GUI stopped is loaded as `interrupted`, since its agent process is gone.
"""

from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path

FIELDS = ("id", "kind", "title", "phase", "root", "parent", "history_refs", "publish_picks", "source", "status", "session", "result", "cost", "turns",
          "denials", "events", "created", "finished", "last_activity", "quotes_answer", "structured_reply",
          "coverage_checked", "review_required", "automation_result", "qna_key", "engine", "model")
RUN_ID = re.compile(r"[0-9a-f]{12}")


class RunStore:
    def __init__(self, root: Path | None):
        self.root = Path(root) if root else None
        self.lock = threading.Lock()

    def _path(self, run_id: str) -> Path | None:
        if self.root is None or not RUN_ID.fullmatch(run_id):
            return None
        return self.root / f"{run_id}.json"

    def write(self, data: dict, *, required: bool = False) -> None:
        """Write one record through a temporary file, so a crash never leaves half a record."""
        path = self._path(str(data.get("id", "")))
        if path is None:
            return
        with self.lock:
            try:
                self.root.mkdir(parents=True, exist_ok=True)
                os.chmod(self.root, 0o700)
                tmp = path.with_suffix(".tmp")
                tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
                os.chmod(tmp, 0o600)
                tmp.replace(path)
            except OSError:
                if required:
                    raise

    def save(self, run, *, required: bool = False) -> None:
        with run.cond:
            data = {name: getattr(run, name) for name in FIELDS}
            data["events"] = list(run.events)
        self.write(data, required=required)

    def load(self) -> list[dict]:
        if self.root is None or not self.root.is_dir():
            return []
        records = []
        for path in self.root.glob("*.json"):
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(data, dict) and RUN_ID.fullmatch(str(data.get("id", ""))) and path.stem == data["id"]:
                records.append(data)
        return records

    def delete(self, run_id: str) -> None:
        path = self._path(run_id)
        if path is not None:
            with self.lock:
                path.unlink(missing_ok=True)
