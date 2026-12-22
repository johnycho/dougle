"""Codex dynamic tools. Only the GUI process can invoke gh, under the GUI approval policy."""

import json
import re
import subprocess
from pathlib import Path

GITHUB = {
    "name": "dougle_github",
    "description": "GitHub repository API via gh. GET for reads. Only during confirmed publication, use Git Data API "
                   "POST blobs/trees/commits/refs and non-force PATCH refs/heads. GUI permission settings apply to each call.",
    "inputSchema": {"type": "object", "properties": {
        "method": {"type": "string", "enum": ["GET", "POST", "PATCH"]},
        "path": {"type": "string", "description": "repos/OWNER/REPO/... without initial slash"},
        "body": {"type": "object", "description": "JSON request body for writes only"},
    }, "required": ["method", "path"], "additionalProperties": False},
}
REPORT = {
    "name": "dougle_report",
    "description": "Save the current publication comparison or fix proposal. Pass the JSON object as report.",
    "inputSchema": {"type": "object", "properties": {"report": {"type": "object"}}, "required": ["report"]},
}


def reply(text: str, ok=False) -> dict:
    return {"success": ok, "contentItems": [{"type": "inputText", "text": text}]}


def invoke(name: str, args: dict, interaction: dict, approve) -> dict:
    if not isinstance(args, dict) or name not in {tool["name"] for tool in interaction["tools"]}:
        return reply("현재 작업에서 허용되지 않은 도구입니다.")
    if name == REPORT["name"]:
        report = args.get("report")
        spec = interaction.get("report")
        if not spec or not isinstance(report, dict) or report.get("format") != spec["format"]:
            return reply("현재 단계의 보고서 형식을 확인해 주세요.")
        data = json.dumps(report, ensure_ascii=False).encode()
        if len(data) > spec["limit"]:
            return reply("보고서 크기 제한을 넘었습니다.")
        try:
            with Path(spec["path"]).open("xb") as output:
                output.write(data)
        except OSError:
            return reply("비교 결과를 저장하지 못했습니다.")
        return reply("저장했습니다.", True)

    method, path, body = args.get("method"), args.get("path"), args.get("body")
    match = isinstance(path, str) and re.fullmatch(
        r"repos/([A-Za-z0-9-]+/[A-Za-z0-9_.-]+)(?:/([A-Za-z0-9_./-]+))?(?:\?[A-Za-z0-9_./&=-]+)?", path)
    if not match or any(part in ("", ".", "..") for part in path.split("/")):
        return reply("GitHub 저장소 API 경로를 확인해 주세요.")
    repo, route = match.groups()
    payload = None
    if method != "GET":
        if not interaction.get("confirm") or "?" in path or not isinstance(body, dict):
            return reply("GUI에서 게시를 확인한 뒤에만 쓸 수 있습니다.")
        if method == "POST" and route in ("git/blobs", "git/trees", "git/commits"):
            pass
        elif method == "POST" and route == "git/refs" and str(body.get("ref")).startswith("refs/heads/"):
            pass
        elif method == "PATCH" and (route or "").startswith("git/refs/heads/") and body.get("force", False) is False:
            pass
        else:
            return reply("Git 데이터 생성과 강제 변경 없는 브랜치 갱신만 허용합니다.")
        if repo != interaction.get("repository") or (
            route.startswith("git/refs") and (body.get("ref") if method == "POST" else route[4:])
                != "refs/heads/" + interaction.get("branch", "")
        ):
            return reply("확인한 저장소 및 브랜치와 일치하지 않습니다.")
        if route.startswith("git/refs") and (
            not isinstance(body.get("sha"), str) or not re.fullmatch(r"[0-9a-f]{40}", body["sha"])
            or interaction.get("ref_attempted")
        ):
            return reply("커밋 SHA 또는 이미 요청한 브랜치 변경을 확인해 주세요.")
        payload = json.dumps(body, ensure_ascii=False).encode()
    elif body is not None:
        return reply("조회에는 본문을 사용할 수 없습니다.")
    if not approve("GitHub API", args):
        return reply("사용자가 요청을 승인하지 않았습니다.")
    command = ["gh", "api", "--hostname", "github.com", "--method", method, path]
    if payload is not None:
        command.extend(["--input", "-"])
        if route.startswith("git/refs"):
            # A missing response does not make it safe to repeat a write.
            interaction["ref_attempted"] = True
    try:
        result = subprocess.run(command, input=payload, stdin=subprocess.DEVNULL if payload is None else None,
                                capture_output=True, timeout=90)
    except (OSError, subprocess.TimeoutExpired):
        return reply("gh 설치와 gh auth status를 확인해 주세요. 쓰기 결과가 불확실하면 재시도하지 마세요.")
    if result.returncode:
        return reply("GitHub 요청에 실패했습니다. gh 로그인, 저장소 권한과 경로를 확인해 주세요.")
    if payload is not None and route.startswith("git/refs"):
        try:
            receipt = json.loads(result.stdout)
            interaction["published"] = (receipt["ref"] == "refs/heads/" + interaction["branch"]
                                        and receipt["object"]["sha"] == body["sha"])
        except (KeyError, ValueError, TypeError):
            return reply("브랜치 변경 결과를 확인할 수 없습니다. 자동으로 재시도하지 마세요.")
        if not interaction["published"]:
            return reply("응답이 승인한 브랜치나 커밋과 일치하지 않습니다.")
    return reply(result.stdout.decode("utf-8", "replace"), True)
