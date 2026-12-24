"""Public terminal descriptions. Never echo model text, tool arguments, IDs or results."""

import re
import shlex

TOOLS = {
    "Read": "파일 읽기", "Grep": "파일 내용 검색", "Glob": "파일 목록 검색",
    "Write": "파일 작성", "Edit": "파일 편집", "Skill": "스킬 확인", "ToolSearch": "도구 검색",
    "WebFetch": "웹 문서 조회", "WebSearch": "웹 검색", "Agent": "하위 작업 실행",
    "slack_read_thread": "Slack 원문 및 답글 조회", "slack_read_channel": "Slack 채널 조회",
    "slack_read_file": "Slack 파일 조회", "slack_search_public_and_private": "Slack 메시지 검색",
    "slack_search": "Slack 검색", "search_mentions": "Slack 멘션 검색",
    "slack_send_message": "Slack 전송 요청", "dougle_github": "GitHub 자료 조회",
    "GitHub API": "GitHub API 요청", "get_file_contents": "저장소 파일 조회",
    "search_code": "코드 검색", "get_issue": "이슈 조회", "getJiraIssue": "Jira 이슈 조회",
    "getConfluencePage": "Confluence 문서 조회", "execute_sql": "DB 쿼리 실행",
    "query": "DB 조회", "run_query": "DB 조회", "list_tables": "DB 테이블 목록 조회",
    "describe_table": "DB 테이블 구조 조회", "get_table_info": "DB 테이블 정보 조회",
}
COMMANDS = {
    "rg": "파일 검색", "grep": "내용 검색", "find": "경로 검색", "ls": "목록 조회",
    "cat": "파일 읽기", "sed": "텍스트 처리", "head": "파일 앞부분 확인", "tail": "파일 끝부분 확인",
    "git": "저장소 작업", "gh": "GitHub 작업", "python3": "스크립트 실행", "jq": "JSON 처리",
    "wc": "개수 확인", "pwd": "작업 위치 확인", "curl": "네트워크 요청",
}


def command_summary(command):
    try:
        args = shlex.split(command)
        if len(args) == 3 and args[0].split("/")[-1] in {"zsh", "sh", "bash"} and args[1] in {"-c", "-lc"}:
            args = shlex.split(args[2])
    except ValueError:
        return "셸 명령 실행"
    if not args:
        return "셸 명령 실행"
    cmd = args[0].split("/")[-1]
    if cmd not in COMMANDS:
        return "셸 명령 실행"
    if len(args) > 1 and (cmd, args[1]) in {
        ("git", "show"), ("git", "log"), ("git", "status"), ("git", "diff"), ("git", "grep"),
        ("gh", "api"), ("gh", "pr"), ("gh", "issue"),
    }:
        return f"{cmd} {args[1]} · {COMMANDS[cmd]}"
    return f"{cmd} · {COMMANDS[cmd]}"


def describe(name, fields):
    fields = fields if isinstance(fields, dict) else {}
    if name in ("Bash", "Codex Bash"):
        command = fields.get("command")
        return name, command_summary(command if isinstance(command, str) else "")
    tool = name.split("__")[-1].removeprefix("local_")
    if tool in TOOLS:
        detail = TOOLS[tool]
        path = fields.get("file_path") or fields.get("path")
        if tool in {"Read", "Glob", "Grep"} and isinstance(path, str):
            if path.split("/")[-1] in {"SKILL.md", "README.md", "AGENTS.md"}:
                detail += " · " + path.split("/")[-1]
            elif "/.dougle/" in path:
                detail += " · 로컬 지식"
            elif re.search(r"\.(py|java|kt|ts|tsx|js|go)$", path):
                detail += " · 소스 코드"
        if tool in {"GitHub API", "dougle_github"} and fields.get("method") == "GET":
            detail += " · GET"
        return tool, detail
    if re.search("sql|bigquery|database", name, re.I):
        return "DB", "데이터베이스 도구 실행"
    if "slack" in name.lower():
        return "Slack", "Slack 도구 실행"
    return "MCP" if name.startswith("mcp__") else "기타 도구", "도구 실행"


class Progress:
    def __init__(self, run):
        self.run = run
        self.pending = {}
        self.number = 0

    def start(self, key, name, fields):
        tool, detail = describe(str(name), fields)
        self.number += 1
        label = f"{tool} #{self.number}"
        if isinstance(key, str) and key:
            self.pending[key] = label, detail
        self.run.progress(label, f"{detail} 시작")

    def finish(self, key, ok):
        label, detail = self.pending.pop(key, ("도구", "실행")) if isinstance(key, str) else ("도구", "실행")
        self.run.progress(label, f"{detail} {'성공' if ok else '실패'}", failed=not ok)
