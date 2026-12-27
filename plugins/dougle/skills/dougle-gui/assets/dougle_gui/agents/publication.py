"""Send only the reviewed Markdown snapshot through the GUI's GitHub writer."""

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[4] / "dougle-publish/scripts"


def require(ok):
    if not ok:
        raise ValueError("publication rejected")


def sha(value):
    require(isinstance(value, str) and re.fullmatch("[0-9a-f]{40}", value))
    return value


def pending_removals(plan, store):
    """Check the model's deletion candidates against this binding again at confirmation."""
    try:
        result = subprocess.run(
            ["/usr/bin/perl", str(SCRIPTS / "check-publication.pl"), "--check-removals"],
            input=json.dumps(plan).encode(), env={"PATH": os.defpath, "HOME": str(store.parent)},
            capture_output=True, timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def request(spec, context):
    """The model supplies the copy, never the GUI user's selected scope."""
    folder = Path(spec["directory"])
    root = Path(context["cwd"]).resolve()
    require(folder.is_absolute() and folder.resolve().is_relative_to(root) and folder.resolve() != root)
    require(not folder.is_symlink() and spec["reviewed"] is True)
    parent = sha(spec["parent"])
    require(parent == (context.get("recompared") or context["remote_commit"]))
    items = context.get("add_items", [])
    require({item["id"] for item in items} == context["add"])
    removed = context.get("removal_items", [])
    require({item["id"] for item in removed} == context["remove"])
    transport = context.get("transport") or ("gh" if shutil.which("gh") else "git")
    scope = dict(repository=context.get("repository"), branch=context.get("branch"),
                 package=context["package"].removesuffix("/"), remote_commit=parent,
                 create=context.get("create", False), retry=bool(context.get("recompared")),
                 questions=context.get("history_refs"), transport=transport, add=items, remove=removed)
    return {"scope": scope, "spec": spec}


def invoke(mode, payload, context):
    result = subprocess.run(
        ["/usr/bin/perl", str(SCRIPTS / "publish.pl"), mode], input=json.dumps(payload).encode(),
        env={**os.environ, "DOUGLE_CHECK_HOME": str(Path(context["store"]).parent)},
        check=True, capture_output=True, timeout=300,
    )
    return json.loads(result.stdout)


def context_for(comparison, selection, workdir, store, history_refs):
    repo = comparison["repository"].removeprefix("https://").removeprefix("github.com/")
    selected = set(selection.get("add") or [])
    removed = set(selection.get("remove") or [])
    return dict(
        repository=repo.removesuffix(".git"), branch=comparison["branch"], package=comparison["package"],
        remote_commit=comparison["remote_commit"], history_refs=history_refs, create=comparison["create"],
        cwd=str(workdir), store=str(store), add=selected, remove=removed,
        add_items=[{k: i[k] for k in ("id", "kind", "sha256", "change", "requires")}
                   for i in comparison["add"] if i["id"] in selected],
        removal_items=[{"id": i["id"], "kind": i["kind"]} for i in comparison["remove"] if i["id"] in removed],
    )


def checked_stage(spec, context, *, preflight=False):
    payload = request(spec, context)
    if preflight:
        payload["scope"]["preflight"] = True
    return invoke("--check", payload, context)


def publish(spec, context, approve):
    require(not context.get("ref_attempted"))
    payload = request(spec, context)
    scope = payload["scope"]
    require(scope["repository"] and scope["branch"])
    receipt = invoke("--check", payload, context)
    require(receipt["status"] == "checked")
    require(approve("GitHub API", {"method": "PUBLISH", "path":
                    f"repos/{scope['repository']}/git/refs/heads/{scope['branch']}",
                    "package": scope["package"], "files": len(receipt["paths"]), "parent": spec["parent"]}))
    # A lost subprocess response is ambiguous too. Only a verified stale base
    # before a write allows another attempt in the current confirmation.
    context["ref_attempted"] = True
    try:
        receipt = invoke("--send", payload, context)
    except subprocess.CalledProcessError as exc:
        # Only the writer's explicit pre-write rejections are safe to retry.
        # A timeout, signal, or unconfirmed receipt must keep the latch set.
        if re.search(rb"^publication: [a-z_]+$", exc.stderr or b"", re.MULTILINE):
            context["ref_attempted"] = False
        raise
    if receipt["status"] == "recompare" and not scope["retry"]:
        context["recompared"] = sha(receipt["head"])
        context["ref_attempted"] = False
        return None
    require(receipt["status"] in ("published", "unchanged"))
    commit = sha(receipt["commit"])
    context["published"] = True
    context["receipt"] = receipt
    return commit


def _reason(stderr):
    match = re.search(rb"^publication: ([a-z_]+)$", stderr or b"", re.MULTILINE)
    code = match[1].decode() if match else ""
    if code.startswith("remote_"):
        return "비교한 원격 사본이 없거나 기록과 일치하지 않습니다."
    if code == "duplicate_section":
        return "같은 토픽에 같은 번호의 문단이 여러 개 있습니다."
    if code in {"ambiguous_topic", "unmapped_old_claim", "unmapped_new_claim"}:
        return "토픽과 문단 ID가 일대일로 대응하지 않습니다."
    if code in {"unrelated_topic", "retained_section_lost"}:
        return "선택 밖의 기존 문단이 그대로 보존되지 않았습니다."
    if code == "legacy_statement":
        return "기록과 문단 본문 전체가 일치하지 않습니다. 목록과 들여쓰기를 확인해 주세요."
    if code == "legacy_evidence":
        return "문단에 연결된 출처가 불명확하거나 근거 기록과 다릅니다."
    if code == "legacy_format":
        return "기존 문단 형식을 지원하지 않거나 사본에서 형식이 바뀌었습니다."
    return "공유 사본의 구조·근거와 민감정보 검사를 통과하지 못했습니다."


def preflight(plan, spec, workdir, store, history_refs, run_id):
    """Only an intact candidate package can be checked. Never remove sections from the model's stage here."""
    dependents = {}
    blocked = []
    for item in plan["add"]:
        if item["hold"]:
            blocked.append(item["id"])
        else:
            for dependency in item["requires"]:
                dependents.setdefault(dependency, []).append(item)
    while blocked:
        for item in dependents.pop(blocked.pop(), []):
            if not item["hold"]:
                item.update(hold="필수 근거가 보류되어 함께 공유할 수 없습니다.", structural=True)
                blocked.append(item["id"])
    candidates = {g: [i["id"] for i in plan[g] if not i["hold"]] for g in ("add", "remove")}
    if not any(candidates.values()):
        return
    reason = "검증할 비교 사본이 없습니다."
    culprit = None
    if isinstance(spec, dict):
        try:
            context = context_for(plan, candidates, workdir, store, history_refs)
            folder = Path(spec["directory"])
            require(folder == Path(workdir).resolve() / f".dougle-preflight-{run_id}")
            require(not folder.is_symlink() and folder.is_dir())
            info = folder.stat()
            require(info.st_uid == os.getuid() and info.st_mode & 0o777 == 0o700)
            receipt = checked_stage(spec, context, preflight=True)
            require(receipt["status"] == "checked")
            return
        except subprocess.CalledProcessError as exc:
            reason = _reason(exc.stderr)
            match = re.search(rb"^publication_item: ([A-Za-z0-9._/-]+)$", exc.stderr or b"", re.MULTILINE)
            if match:
                culprit = match[1].decode()
        except (OSError, RuntimeError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
            reason = "비교 커밋과 사본을 검증할 수 없습니다."
    for group in candidates:
        for item in plan[group]:
            if not item["hold"]:
                message = reason if not culprit or item["id"] == culprit else "남은 후보만으로 사본 검사가 필요합니다."
                item.update(hold=message + " 다시 비교해 주세요.", structural=True)
