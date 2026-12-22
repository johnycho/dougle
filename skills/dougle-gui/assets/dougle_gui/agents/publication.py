"""Send only the reviewed Markdown snapshot through the GUI's GitHub writer."""

import base64
import json
import os
import re
import subprocess
import tempfile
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


def checked_stage(spec, context):
    """Snapshot once, run both installed gates, and construct the upload from those same bytes."""
    folder = Path(spec["directory"])
    require(folder.is_absolute() and folder.resolve().is_relative_to(Path(context["cwd"]).resolve()))
    require(not folder.is_symlink())
    require(spec["reviewed"] is True and re.fullmatch(r"knowledge/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*", context["package"]))
    parent = sha(spec["parent"])
    require(not (context["resolutions"] or context["remove"]) or parent == context["remote_commit"])
    stage = folder / "stage"
    require(stage.is_dir() and not stage.is_symlink())
    env = {"PATH": os.defpath, "HOME": str(Path(context["store"]).parent)}
    with tempfile.TemporaryDirectory(prefix="dougle-reviewed-") as tmp:
        root = Path(tmp)
        frozen = root / "stage"
        frozen.mkdir()
        command = ["/usr/bin/perl", str(SCRIPTS / "check-publication.pl")]
        for name in ("B.json", "L.json", "R.json", "F.json"):
            source = folder / name
            require(source.is_file() and not source.is_symlink())
            (root / name).write_bytes(source.read_bytes())
            command.append(str(root / name))
        command.append(str(frozen))
        if context["resolutions"]:
            approval = folder / "approval.json"
            require(approval.is_file() and not approval.is_symlink())
            data = approval.read_bytes()
            require({e["id"] for e in json.loads(data)["approved"]} == context["resolutions"])
            (root / "approval.json").write_bytes(data)
            command += ["--resolve", str(root / "approval.json")]
        if context["remove"]:
            items = context["removal_items"]
            require({item["id"] for item in items} == context["remove"])
            selection = {key: context[key] for key in ("repository", "branch", "package")}
            selection.update(remove=items, only=not context["add"])
            (root / "removals.json").write_text(json.dumps(selection))
            command += ["--removals", str(root / "removals.json")]
        if context.get("history_refs"):
            command += ["--questions", *context["history_refs"]]
        entries = []
        for source in sorted(stage.rglob("*")):
            require(not source.is_symlink())
            if source.is_dir():
                continue
            require(source.is_file() and source.suffix == ".md")
            path = source.relative_to(stage)
            data = source.read_bytes()
            (frozen / path).parent.mkdir(parents=True, exist_ok=True)
            (frozen / path).write_bytes(data)
            entries.append({"path": path.as_posix(), "mode": "100644", "type": "blob", "content": data.decode("utf-8")})
        require((frozen / "manifest.md").is_file())
        result = subprocess.run(command, env=env, capture_output=True, check=True, timeout=120)
        require(result.stdout == (frozen / "publication-ledger.md").read_bytes())
        local = json.loads((root / "L.json").read_bytes())
        final = json.loads((root / "F.json").read_bytes())
        remote = json.loads((root / "R.json").read_bytes())
        require(final["project"] == context["package"].split("/")[1])
        require(all(c["id"] in context["add"] for c in local["claims"]))
        require(all(r in remote.get("removed", []) or r["id"] in context["remove"] for r in final.get("removed", [])))
        # An intervening publish may add unrelated material. Newly disputed conclusions require another review.
        prior = {c["id"]: c for c in remote["claims"]}
        for claim in final["claims"]:
            if claim["status"] == "unresolved" and claim != prior.get(claim["id"]):
                require(claim["id"] in context["conflicts"] and parent == context["remote_commit"])
        scan = subprocess.run(["/bin/sh", str(SCRIPTS / "check-sensitive.sh"), str(frozen)],
                              env=env, capture_output=True, check=True, timeout=120)
        receipt = json.loads(scan.stdout)
        require(receipt["status"] == "PASS" and receipt["filesChecked"] == len(entries) > 0
                and receipt["packageDigest"] == spec["packageDigest"])
    return parent, entries, remote


def check_remote(api, base, package, remote, entries, removals):
    """Do not replace a newer package with a stale projection."""
    current = base
    for part in package.split("/"):
        listing = api("GET", "trees/" + current)
        require(listing.get("truncated") is False)
        item = next((i for i in listing["tree"] if i["path"] == part), None)
        if item is None:
            require(not remote["claims"] and not remote.get("removed") and not remote["files"])
            return
        require(item["type"] == "tree")
        current = sha(item["sha"])
    listing = api("GET", "trees/" + current + "?recursive=1")
    require(listing.get("truncated") is False)
    files = {i["path"]: i for i in listing["tree"] if i["type"] != "tree"}
    require(all(i["type"] == "blob" and i["mode"] == "100644" for i in files.values()))
    missing = files.keys() - {i["path"] for i in entries}
    for path in missing:
        if path.startswith("sources/"):
            require(path.endswith(".md") and path[8:-3] in removals)
        elif path == "removed.md":
            require(remote.get("removed") and not any(i["path"] == "removed.md" for i in entries))
        else:
            require(removals and path.startswith("topics/"))
    if "publication.md" in files:
        blob = api("GET", "blobs/" + sha(files["publication.md"]["sha"]))
        require(blob["encoding"] == "base64")
        body = base64.b64decode(blob["content"]).decode()
        prefix, suffix = "# Dougle publication\n\n```json\n", "\n```\n"
        require(body.startswith(prefix) and body.endswith(suffix))
        require(json.loads(body[len(prefix):-len(suffix)]) == remote)
    else:
        require(set(remote["files"]) == set(files))


def publish(spec, context, approve):
    require(not context.get("ref_attempted"))
    parent, entries, remote = checked_stage(spec, context)
    repo, branch = context["repository"], context["branch"]
    require(re.fullmatch(r"[A-Za-z0-9._/-]+", branch) and ".." not in branch and not branch.startswith("/"))
    create = spec.get("create", False)
    require(isinstance(create, bool))
    require(approve("GitHub API", {"method": "PUBLISH", "path": f"repos/{repo}/git/refs/heads/{branch}",
                                   "package": context["package"], "files": len(entries), "parent": parent}))

    def api(method, route, body=None):
        args = ["gh", "api", "--hostname", "github.com", "--method", method, f"repos/{repo}/git/{route}"]
        payload = None
        if body is not None:
            args += ["--input", "-"]
            payload = json.dumps(body, ensure_ascii=False).encode()
        result = subprocess.run(args, input=payload, capture_output=True, check=True, timeout=90)
        return json.loads(result.stdout)

    if create:
        require(not context["remote_commit"] or context["remote_commit"] == parent)
    else:
        head = sha(api("GET", f"ref/heads/{branch}")["object"]["sha"])
        if head != parent:
            require(not context.get("recompared") and context["remote_commit"] == parent)
            context["recompared"] = head
            return None
        if context.get("recompared"):
            require(context["recompared"] == parent)
    base = sha(api("GET", "commits/" + parent)["tree"]["sha"])
    check_remote(api, base, context["package"], remote, entries, context["remove"])
    package = sha(api("POST", "trees", {"tree": entries})["sha"])
    root = sha(api("POST", "trees", {"base_tree": base, "tree": [
        {"path": context["package"], "mode": "040000", "type": "tree", "sha": package}]})["sha"])
    require(root != base)
    commit = sha(api("POST", "commits", {"message": "Update Dougle knowledge", "tree": root, "parents": [parent]})["sha"])
    context["ref_attempted"] = True
    receipt = (api("POST", "refs", {"ref": f"refs/heads/{branch}", "sha": commit}) if create else
               api("PATCH", f"refs/heads/{branch}", {"sha": commit, "force": False}))
    require(receipt["ref"] == f"refs/heads/{branch}" and receipt["object"]["sha"] == commit)
    context["published"] = True
    return commit
