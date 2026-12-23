"""Codex dynamic tools. Only the GUI process can invoke gh, under the GUI approval policy."""

import json
import re
import subprocess
from pathlib import Path

from .publication import publish

GITHUB = {
    "name": "dougle_github",
    "description": "GitHub repository API via gh. GET for reads. Only during confirmed publication, use Git Data API "
                   "PUBLISH with the local reviewed snapshot. Direct writes are disabled.",
    "inputSchema": {"type": "object", "properties": {
        "method": {"type": "string", "enum": ["GET", "PUBLISH"]},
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
    if method != "GET":
        if (method != "PUBLISH" or not interaction.get("confirm") or not isinstance(body, dict)
                or repo != interaction.get("repository") or "?" in path
                or route != "git/refs/heads/" + interaction.get("branch", "")):
            return reply("확인한 공유처에 검사를 마친 자료만 게시할 수 있습니다.")
        try:
            commit = publish(body, interaction, approve)
        except (OSError, ValueError, TypeError, KeyError, AttributeError, subprocess.SubprocessError):
            if interaction.get("ref_attempted"):
                return reply("브랜치 변경 결과를 확인하지 못했습니다. 원격을 확인하기 전에는 다시 시도하지 마세요.")
            return reply("게시 범위와 검사 결과, 저장소 권한을 확인하고 다시 준비해 주세요.")
        if not commit:
            return reply(f"팀 지식이 {interaction['recompared']}로 바뀌었습니다. 한 번만 다시 비교하고 "
                         "승인 범위가 그대로일 때만 재검사 후 게시하세요.")
        return reply(json.dumps(interaction["receipt"]), True)
    if body is not None:
        return reply("조회에는 본문을 사용할 수 없습니다.")
    if not approve("GitHub API", args):
        return reply("사용자가 요청을 승인하지 않았습니다.")
    command = ["gh", "api", "--hostname", "github.com", "--method", method, path]
    try:
        result = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, timeout=90, check=True)
    except (OSError, subprocess.SubprocessError):
        return reply("gh 로그인, 저장소 권한과 경로를 확인해 주세요.")
    return reply(result.stdout.decode("utf-8", "replace"), True)
