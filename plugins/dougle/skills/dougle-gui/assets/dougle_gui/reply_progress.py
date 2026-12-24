"""Public terminal descriptions. Only explicitly public investigation sentences may leave the provider stream."""

import hashlib
import json
import re
import shlex

from .reply import PRIVATE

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
    "execute_sql_readonly": "BigQuery 읽기 전용 조회",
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
    summary = _command(command)
    if not isinstance(command, str):
        return summary
    targets = re.findall(r"(?<![\w.-])(?:SKILL|README|AGENTS)\.md\b", command)
    if "/.dougle/" in command:
        targets.append("로컬 지식")
    for ext in re.findall(r"\.(kt|java|tsx?|py|go|js|sql|md|json|yaml|yml|rs|sh)\b", command):
        if ext != "md" or not targets:
            targets.append(ext + " 파일")
    return " · ".join([summary, *dict.fromkeys(targets)])


def _command(command):
    try:
        args = shlex.split(command)
        if len(args) == 3 and args[0].split("/")[-1] in {"zsh", "sh", "bash"} and args[1] in {"-c", "-lc"}:
            args = shlex.split(args[2])
    except ValueError:
        return "셸 명령 실행"
    if not args:
        return "셸 명령 실행"
    prefix = ""
    if len(args) >= 5 and args[0] == "cd" and args[2:4] == ["&&", "git"]:
        prefix = "cd && "
        args = args[3:]
    if len(args) >= 4 and args[:2] == ["git", "-C"]:
        args = ["git", *args[3:]]
        prefix = "경로 지정 · "
    cmd = args[0].split("/")[-1]
    if cmd not in COMMANDS:
        return "셸 명령 실행"
    if len(args) > 1 and (cmd, args[1]) in {
        ("git", "cat-file"), ("git", "ls-tree"), ("git", "rev-parse"), ("git", "show"), ("git", "log"), ("git", "status"), ("git", "diff"), ("git", "grep"),
        ("gh", "api"), ("gh", "pr"), ("gh", "issue"),
    }:
        # Only known subcommands leave this function.
        purpose = {"cat-file": "Git 객체 확인", "show": "저장소 원문 확인",
                   "ls-tree": "파일 목록 확인", "rev-parse": "참조 확인"}.get(args[1], COMMANDS[cmd])
        return f"{prefix}{cmd} {args[1]} · {purpose}"
    return f"{cmd} · {COMMANDS[cmd]}"


def describe(name, fields):
    fields = fields if isinstance(fields, dict) else {}
    if name in ("Bash", "Codex Bash"):
        command = fields.get("command")
        return name, command_summary(command if isinstance(command, str) else "")
    tool = name.split("__")[-1].removeprefix("local_")
    if tool in TOOLS:
        detail = TOOLS[tool]
        if tool == "execute_sql" and "bigquery" in name.lower():
            detail = "BigQuery Toolbox 쿼리 실행"
        if tool == "Skill" and fields.get("skill") in (
                "dougle-ask", "plain-language", "i-have-adhd", "dougle-humanize-korean"):
            detail += " · " + fields["skill"]
        if tool in {"Glob", "Grep"}:
            pattern = fields.get("glob") or fields.get("pattern")
            if isinstance(pattern, str) and (ext := re.search(r"\.(kt|java|ts|tsx|py|go|js|sql|md)$", pattern)):
                detail += f" · {ext[1]} 파일"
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


# The agent can select a public investigation step, never supply display text.
STEPS = {
    "thread": "원문과 답글에서 질문의 조건을 확인하고 있습니다.",
    "history": "이전 문의와 이번 문의의 조건을 비교하고 있습니다.",
    "code": "소스 코드에서 해당 동작이 발생하는 조건을 확인하고 있습니다.",
    "data": "읽기 전용 조회로 현재 상태를 확인하고 있습니다.",
    "compare": "조회 결과와 코드의 처리 조건을 대조하고 있습니다.",
    "retry": "실패한 조회의 경로와 범위를 다시 확인하고 있습니다.",
}
NOTE = ("\n조사 중 접근 방식이 바뀔 때만 별도 중간 메시지 한 줄에 [공개 진행]을 붙여 "
        "확인할 업무 조건을 한글로 설명하세요. 형식은 ‘[공개 진행] 조사 대상을 확인하고 있습니다.’입니다. "
        "원문, 초안, 결론, 개인·업체·지역명, 식별자, 내부 명칭, 조회 값과 인용은 제외하세요. "
        "공개하기 어렵다면 [progress:단계]로 표시하세요. "
        "단계는 원문 thread, 유사 문의 history, 코드 code, DB data, 대조 compare, 재조회 retry 중 하나입니다. "
        "최종 JSON에는 진행 표시를 넣지 마세요.")

# The activity must be a separate public event, not a sentence found inside a draft.
# Constrain grammar and sources rather than maintaining a list of business objects.
PROGRESS_SENTENCE = re.compile(
    r"(?P<topic>[가-힣]+(?: [가-힣]+){1,10}(?:을|를|인지|는지|한지|할지|된지)) "
    r"(?:(?:코드|문서|이력|데이터|답글|원문)(?:와|과) )?"
    r"(?:(?:현재 |관련 )?(?:코드|문서|이력|데이터|답글|원문)(?:에서|로|으로) )?"
    r"(?:확인|대조|비교|조사|검토|조회)(?:하고 있습니다|하겠습니다|합니다)\.?"
)
SENSITIVE = re.compile(
    r"개인|비밀|비공개|보안|민감|내부|사내|외부|담당|고객|직원|사용자|관리자|작성자|수신|신청자|요청자|업체|"
    r"이메일|메일|전화|연락|주소|번호|정보|성명|이름|아이디|계정|사번|인증|암호|비번|비밀번호|토큰|키값|"
    r"센터명|거래처|업체명|지점명|회사명|원문|초안|답변|결과값|문의자|인용|서명|안녕하세요|님|씨 |입니다|했습니다"
)


def public_step(text, *, codex=False):
    if not isinstance(text, str) or len(text) > 140:
        return None
    text = text.strip()
    marker = re.fullmatch(r"\[progress:([a-z]+)\]", text)
    if marker:
        return STEPS.get(marker[1])
    if text.startswith("[공개 진행] "):
        text = text.removeprefix("[공개 진행] ")
    elif text.startswith("진행 상황을 말씀드리면, "):
        text = text.removeprefix("진행 상황을 말씀드리면, ")
        if text.startswith("스레드 원문을 "):
            text = re.sub(r"^스레드 원문을 [가-힣 ]{1,24} 지금(?:은)? ", "", text)
    elif not codex:
        return None
    match = PROGRESS_SENTENCE.fullmatch(text)
    if not match or PRIVATE.search(text) or SENSITIVE.search(text.replace(" ", "")):
        return None
    if len(match["topic"]) > 40 or any(len(word) > 12 for word in match["topic"].split()):
        return None
    return text


ACCESS_DENIED = "조회 대상에 접근할 권한이 없습니다."


def reason(error):
    # Never interpolate stderr, tool results, command arguments or provider messages.
    text = str(error)[:4096].lower()
    for pattern, explanation in (
        (r"missing receipt", "조회 완료 결과를 확인하지 못했습니다."),
        (r"timed out|timeout|시간 초과", "조회 제한 시간을 초과했습니다."),
        (r"no such file|path does not exist|not a directory|enoent", "지정한 파일이나 경로가 없습니다."),
        (r"permission denied|not allowed|거부|허용하지|requires approval", "실행 권한이 거부되었습니다."),
        (r"unauthenticated|invalid_grant|expired.token|로그인", "인증이 필요하거나 만료되었습니다."),
        (r"access denied|forbidden|permission_denied", ACCESS_DENIED),
        (r"unknown revision|bad object|invalid object|not a valid object", "지정한 Git 참조나 객체를 찾지 못했습니다."),
        (r"not a git repository", "지정한 경로가 Git 저장소가 아닙니다."),
        (r"rate.limit|quota exceeded", "호출 한도를 초과했습니다."),
        (r"syntax error|invalidquery", "쿼리 또는 명령 구문을 확인해 주세요."),
        (r"not found|does not exist", "조회 대상을 찾지 못했습니다."),
    ):
        if re.search(pattern, text):
            return explanation
    return "도구가 오류를 반환했습니다."


# Only a single catalog name lookup is eligible. Unknown SQL stays mandatory.
CATALOG = re.compile(
    r"\s*select\s+(?:distinct\s+)?(?P<field>schema_name|table_name|column_name)\s+from\s+"
    r"`(?:[\w-]+\.){1,2}information_schema\.(?P<view>schemata|tables|columns)`"
    r"(?:\s+where\s+(?:regexp_contains\s*\(\s*(?P=field)\s*,\s*r?'[\w.|^$%* -]+'\s*\)"
    r"|(?P=field)\s+(?:like|=)\s+'[\w.% -]+'))?"
    r"(?:\s+order\s+by\s+(?P=field))?(?:\s+limit\s+\d+)?\s*;?\s*", re.I)


def classify(sql):
    if not isinstance(sql, str) or re.search(r"--|/\*|#|;\s*\S", sql):
        return None
    if match := CATALOG.fullmatch(sql):
        view = match["view"].upper()
        if match["field"].lower() == {"SCHEMATA": "schema_name", "TABLES": "table_name", "COLUMNS": "column_name"}[view]:
            return view
    if re.search(r"information_schema|__tables__|\.sys\.", sql, re.I):
        return None
    if re.match(r"\s*select\s+[^'\";`]+?\s+from\s+`[\w-]+(?:\.[\w-]+){1,2}`", sql, re.I):
        return "data"
    return None


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).digest()


QUERY_TOOLS = ("execute_sql_readonly", "execute_sql", "query", "run_query")


class Progress:
    def __init__(self, run):
        self.run = run
        self.pending = {}
        self.number = 0
        self.step = None
        self.before_tool = None
        self.queries = {}
        self.failed_queries = {}
        self.business_reads = set()
        self.seen = set()
        self.ambiguous = False

    def auxiliary_only(self):
        return (not self.ambiguous and not self.queries and bool(self.failed_queries)
                and all(self.failed_queries.values()))

    @property
    def query_incomplete(self):
        return bool(self.ambiguous or self.queries or self.failed_queries)

    def commentary(self, text, *, codex=False):
        description = public_step(text, codex=codex)
        if description and self.step != description:
            self.step = description
            self.run.progress("조사", description)

    def start(self, key, name, fields, server=None):
        if self.before_tool:
            self.commentary(self.before_tool)
            self.before_tool = None
        tool, detail = describe(str(name), fields)
        self.number += 1
        label = f"{tool} #{self.number}"
        valid = isinstance(key, str) and bool(key)
        if tool in QUERY_TOOLS:
            if not valid or key in self.seen:
                self.ambiguous = True
            else:
                args = dict(fields) if isinstance(fields, dict) else {}
                sql = args.pop("sql", None) if "sql" in args else args.pop("query", None)
                shape = classify(sql)
                scope = digest([name, server, args])
                bigquery = "bigquery" in str(server or name).lower()
                if bigquery:
                    detail = {"SCHEMATA": "BigQuery 데이터 세트 목록 탐색 (SCHEMATA)",
                              "TABLES": "BigQuery 테이블 목록 탐색 (TABLES)",
                              "COLUMNS": "BigQuery 열 목록 탐색 (COLUMNS)",
                              "data": "BigQuery 업무 데이터 조회"}.get(shape, detail)
                self.queries[key] = (digest([server, name, fields]), scope, shape, bigquery and scope in self.business_reads)
        if valid:
            if key in self.queries and key in self.seen:
                self.ambiguous = True
            self.seen.add(key)
            self.pending[key] = label, detail
        self.run.progress(label, f"{detail} 시작")

    def finish(self, key, ok, error=None, *, receipt=True, name=None):
        label, detail = self.pending.pop(key, ("도구", "실행")) if isinstance(key, str) else ("도구", "실행")
        if name and describe(str(name), {})[0] in QUERY_TOOLS and (not isinstance(key, str) or key not in self.queries):
            self.ambiguous = True
            label, detail = describe(str(name), {})
            ok, error = False, "missing receipt"
        if isinstance(key, str) and key in self.queries:
            query, scope, shape, backed = self.queries.pop(key)
            if ok and not receipt:
                ok, error = False, "missing receipt"
            if ok:
                if self.failed_queries.pop(query, None) is not None:
                    detail += " · 동일 조회 재시도"
                if shape == "data":
                    self.business_reads.add(scope)
            else:
                optional = (backed and shape in ("SCHEMATA", "TABLES", "COLUMNS")
                            and reason(error) == ACCESS_DENIED)
                self.failed_queries[query] = self.failed_queries.get(query, True) and optional
        if ok:
            self.run.progress(label, f"{detail} 성공")
        else:
            message = f"{detail} 실패 · {reason(error)}"
            if self.run.structured_reply:
                self.run.progress(label, message, failed=True)
            else:
                self.run.emit({"kind": "tool_error", "text": f"{label} · {message}"})
