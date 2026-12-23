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


def checked_stage(spec, context):
    return invoke("--check", request(spec, context), context)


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
