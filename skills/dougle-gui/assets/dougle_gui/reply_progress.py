"""Public terminal descriptions. Only explicitly public investigation sentences may leave the provider stream."""

import hashlib
import json
import re
import shlex

# Progress lines shown on the page leave out names, identifiers and code-like text.
PRIVATE = re.compile(
    r"@|<[^>]+>|\b[A-Z]+-\d+\b|\b(?-i:[A-Z][A-Z0-9]{7,})\b|\d{2,3}[- ]?\d{3,4}[- ]?\d{4}|"
    r"\b[A-Za-z][\w-]*[._][A-Za-z][\w.-]*|[가-힣]{2,4}\s*님|(?:계정|담당자|이름|연락처|사번|아이디|비밀번호|토큰값)\s*[:：]|"
    r"내부\s*(?:용|문서|근거|자료)|(?:담당자|이름|성명|사번|연락처|전화번호)(?:는|은|가|이)?\s+[가-힣]{2,4}(?:입니다|씨|님)|비공개|개인정보|기밀|[A-Za-z]+/[\w./-]+|\b(?:SQL|SELECT|FROM|WHERE|secret|password)\b", re.I)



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
MASK = "[보호]"
# Tool input is untrusted. Keep technical syntax, never arbitrary free-form payloads.
SECRET = re.compile(
    r"private|hidden[-_]|secret|password|passwd|bearer|token|api[-_]?key|credential|authorization|cookie|"
    r"session[-_]?id|access[-_]?key|keychain|\.env\b|\.ssh\b|\.aws\b|\.pem\b|\.p12\b|"
    r"xox[a-z]-|gh[pousr]_|github_pat_|\bsk-|AKIA[A-Z0-9]+|(?:^|/)\.(?:codex|claude)/projects|"
    r"비밀|개인정보|토큰|비밀번호|연락처|사번|님\b|@|(?:\d[ .-]?){7}|[A-Za-z0-9_+-]{36,}|"
    r"\b(?-i:[UCDGW][A-Z0-9]{7,})\b|\b[A-Z]+-\d{3,}\b", re.I)
PAYLOAD = re.compile(r"message|text|prompt|body|content|payload|draft|answer|result|output|"
                     r"headers?|user|channel|thread|email|phone|(?:^|_)id$|(?:^|_)ts$|args|input|data$", re.I)
FILE = re.compile(r"(?:\.{1,2}/|~/)?[A-Za-z0-9_.*?/{}$,-]+")
REF = re.compile(r"[a-fA-F0-9]{40}(?:[a-fA-F0-9]{24})?")
HOME = re.compile(r"^/(?:Users|home)/[^/\s]+(?=/|$)")
SHELL = re.compile(r"""(?P<shell>(?:/(?:usr/)?bin/)?(?:bash|sh|zsh)\s+-l?c\s+)(?P<quote>['"])(.*)(?P=quote)""", re.S)
LEX = re.compile(r"""(?:'[^']*'|"[^"]*"|[^\s'"|;&<>])+|[|;&<>]+""")
CONTROL = {"&&", "||", "|", ";", "&"}
SEARCH = {"rg", "grep", "egrep", "fgrep", "ag", "ack"}
SAFE_ROOT = re.compile(r"^(?:~/(?:\.local/share/dougle|IdeaProjects|projects|repos|code|workspace|\.dougle)|"
                       r"/(?:usr/(?:local/)?bin|bin|opt/homebrew/bin|dev/null))(?:/|$)", re.I)


def clean_path(value):
    value = HOME.sub("~", value)
    if any(piece in value for piece in ("/Users/", "/home/", "/etc/", "/.ssh/", "/.aws/", "/.gnupg/")):
        return MASK
    if value.rsplit("/", 1)[-1] in ("SKILL.md", "README.md", "AGENTS.md") and SECRET.search(value):
        return value.rsplit("/", 1)[-1]
    if SECRET.search(value) or not FILE.fullmatch(value):
        return MASK
    if value.startswith(("/", "~")) and not SAFE_ROOT.match(value):
        # Keep the repository suffix of an otherwise private absolute location.
        match = re.search(r"/((?:src|tests?|skills|references|docs)/.+)$", value)
        return match[1] if match else MASK
    return value


def symbol(value):
    return (value if not SECRET.search(value) and len(value) <= 180
            and re.fullmatch(r"[\w.*^$?|(){}:/+-]+", value, re.ASCII) else MASK)


def endpoint(value):
    path, _, query = value.partition("?")
    # A git object id is public only in a ref/object slot, not in arbitrary URL components.
    base, sep, oid = path.rpartition("/")
    obj = REF.fullmatch(oid) and re.search(r"/(?:trees|blobs|commits|compare|tags)$", base)
    if obj:
        path = base
    if path.startswith(("https://", "http://")):
        if not re.fullmatch(r"https?://[\w.-]+(?:/[\w./-]*)?", path) or SECRET.search(path) or ".slack.com/" in path:
            return MASK
    else:
        path = clean_path(path)
    if obj and path != MASK:
        path += sep + oid
    if query:
        params = []
        for pair in query.split("&"):
            key, _, arg = pair.partition("=")
            if key in {"ref", "sha", "base", "head"} and (REF.fullmatch(arg) or symbol(arg) != MASK):
                params.append(pair)
            elif key in {"recursive", "page", "per_page", "limit", "offset", "depth"} and re.fullmatch(r"\d{1,5}|true|false", arg):
                params.append(pair)
            else:
                params.append(MASK)
        path += "?" + "&".join(params)
    return path


# Classify the option before its value: even a URL or a valid path can be a message body.
PAYLOAD_OPTIONS = {"--body", "--body-file", "--message", "--title", "--description", "--text",
                   "--data", "--data-raw", "--data-binary", "--data-urlencode", "--json", "--user",
                   "--header", "--form", "--field", "--raw-field", "--input", "--subject", "--password"}


def _argument(value, cmd, previous, position):
    short = {"curl": "HduFb", "gh": "HbtfF", "git": "mF"}.get(cmd, "")
    if (previous in PAYLOAD_OPTIONS or previous.startswith("-") and SECRET.search(previous)
            or short and (previous in {"-" + opt for opt in short}
                          or re.match(f"^-[{short}].+", value))):
        return MASK
    if re.fullmatch(r"\$(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\})(?:/.*)?", value):
        return clean_path(value)
    if value.startswith(("http://", "https://", "repos/")):
        return endpoint(value)
    if cmd == "git" and REF.fullmatch(value.partition(":")[0]):
        ref, sep, path = value.partition(":")
        return ref + sep + (clean_path(path) if path else "")
    if SECRET.search(value):
        if cmd in {"cat", "head", "tail", "sed"}:
            return clean_path(value)
        return MASK
    if re.fullmatch(r"-{1,2}[\w-]{0,26}", value, re.ASCII):
        return value
    if value.startswith("--") and "=" in value:
        key, _, arg = value.partition("=")
        if re.fullmatch(r"--[a-z][a-z-]*", key):
            return key + "=" + (symbol(arg) if key in {"--type", "--glob", "--sort", "--format"} else MASK)
    if cmd == "sed" and re.fullmatch(r"\d{1,6}(?:,(?:\d{1,6}|\$))?p", value):
        return value
    if cmd == "aws" and value in ("s3", "ls", "describe", "list"):
        return value
    if cmd in SEARCH or cmd == "git" and previous == "grep":
        return clean_path(value) if "/" in value else symbol(value)
    if cmd == "git" and ":" in value:
        ref, _, path = value.partition(":")
        return symbol(ref) + ":" + clean_path(path)
    if cmd in {"cat", "head", "tail", "cd", "sed", "ls", "git", "gh", "wc", "find", "tree", "diff",
               "sort", "uniq", "stat", "file", "du", "cut", "nl", "less", "fd"}:
        return clean_path(value)
    if "/" in value or re.search(r"\.[a-z]{1,6}$", value):
        return clean_path(value)
    if position == 1 and cmd in {"npm", "pnpm", "yarn", "cargo", "go", "docker", "kubectl", "aws", "make"}:
        return symbol(value)
    return MASK


def command_summary(command):
    if isinstance(command, list) and all(isinstance(arg, str) for arg in command):
        if len(command) == 3 and command[1] in ("-lc", "-c"):
            quote = '"' if "'" in command[2] else "'"
            command = f"{command[0]} {command[1]} {quote}{command[2]}{quote}"
        else:
            command = shlex.join(command)
    if not isinstance(command, str) or not command.strip():
        return "셸 명령 실행"
    wrapper = SHELL.fullmatch(command)
    source = wrapper[3] if wrapper else command
    source = source.replace("$HOME/", "~/").replace("${HOME}/", "~/")
    if "<<" in source:
        source = source.partition("<<")[0] + " " + MASK
    if len(source) > 12000:
        source = source[:12000].rpartition(" ")[0] + " " + MASK
    if not source.replace("\n", "").replace("\t", "").isprintable():
        return "셸 명령 실행 · " + MASK
    result, previous, cmd, pos, end = [], "", "", 0, 0
    for match in LEX.finditer(source):
        gap = source[end:match.start()]
        if gap.strip():
            return "셸 명령 실행 · " + MASK
        if "\n" in gap:
            previous, cmd, pos = "", "", 0
        result.append(gap)
        end = match.end()
        word = match[0]
        if word in CONTROL:
            result.append(word)
            previous, cmd, pos = "", "", 0
            continue
        quote = word[0] if word[0] in "'\"" and word[0] == word[-1] else ""
        value = word[1:-1] if quote else word
        if not pos and re.fullmatch(r"[A-Za-z_]\w*=.+", word):
            key, _, arg = word.partition("=")
            quote = arg[0] if arg[0] in "'\"" and arg[-1] == arg[0] else ""
            value = arg[1:-1] if quote else arg
            safe = clean_path(value) if "/" in value and not SECRET.search(key) else MASK
            result.append(f"{key}={quote}{safe}{quote}")
            continue
        if not pos:
            safe = clean_path(value)
            cmd = safe.rsplit("/", 1)[-1]
        else:
            safe = _argument(value, cmd, previous, pos)
        result.append(quote + safe + quote)
        previous, pos = value, pos + 1
    if source[end:].strip():
        return "셸 명령 실행 · " + MASK
    rendered = "".join(result) + source[end:]
    if wrapper:
        rendered = wrapper[1] + wrapper[2] + rendered + wrapper[2]
    return rendered[:3000] + ("…" if len(rendered) > 3000 else "")


def sql_summary(sql):
    if not isinstance(sql, str):
        return "DB 조회"
    # Remove literal and comment tokens before extracting identifiers. Never echo predicates or rows.
    sql = re.sub(r"""--[^\n]*|#[^\n]*|/\*.*?\*/|'(?:''|\\.|[^'\\])*'|"(?:""|\\.|[^"\\])*" """.strip(),
                 " ", sql[:30000], flags=re.S)
    if not re.match(r"\s*(?:select|with)\b", sql, re.I) or re.search(r"""['"]""", sql):
        return "DB 조회"
    ops = list(dict.fromkeys(op.upper() for op in re.findall(
        r"\b(WITH|SELECT|DISTINCT|COUNT|SUM|MAX|MIN|AVG|JOIN|WHERE|GROUP BY|ORDER BY|LIMIT)\b", sql, re.I)))
    targets = []
    for path in re.findall(r"\b(?:from|join)\s+\x60?([\w.-]+)", sql, re.I | re.ASCII):
        parts = path.split(".")
        target = ".".join(parts[-2:] if "INFORMATION_SCHEMA" in path.upper() else parts[-1:])
        targets.append(symbol(target))
    return "/".join(ops) + ("(" + ", ".join(dict.fromkeys(targets[:8])) + ")" if targets else "")


def safe_value(key, value):
    if SECRET.search(key) or PAYLOAD.search(key):
        return MASK
    if key == "command":
        return command_summary(value)
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int) and key in {"limit", "offset", "line", "page", "max_results", "depth"} and 0 <= value <= 100000:
        return value
    if not isinstance(value, str) or not value or not value.isprintable():
        return MASK
    if key in {"url", "path"}:
        return endpoint(value)
    if key in {"file_path", "directory", "cwd", "file", "filename", "root", "folder"}:
        return clean_path(value)
    if key in {"ref", "sha", "commit"} and REF.fullmatch(value):
        return value
    if key in ("query", "pattern", "description") and (" " in value or key == "description"):
        if not SECRET.search(value) and not SENSITIVE.search(value) and re.fullmatch(r"[A-Za-z가-힣 ._-]{1,96}", value):
            return value
        return MASK
    if key in {"pattern", "glob", "skill", "query", "type", "method", "ref", "branch", "language",
               "table", "dataset", "schema", "repo", "owner", "output_mode", "mode", "format", "operation"}:
        return symbol(value)
    return MASK


def describe(name, fields, *, approval=False):
    fields = fields if isinstance(fields, dict) else {}
    tool = name.split("__")[-1].removeprefix("local_")
    if tool not in TOOLS and tool not in ("Bash", "Codex Bash", "Codex 파일 변경"):
        tool = tool if re.fullmatch(r"[a-zA-Z][\w.-]{0,63}", tool, re.ASCII) and not SECRET.search(tool) else "MCP"
    sql = fields.get("sql", fields.get("query"))
    if ("sql" in fields or tool in ("execute_sql", "execute_sql_readonly")
            or isinstance(sql, str) and re.match(r"\s*(?:select|with)\b", sql, re.I)):
        return tool, sql_summary(sql)
    public = {key: safe_value(key, value) for key, value in fields.items()
              if isinstance(key, str) and re.fullmatch(r"[A-Za-z_][\w-]{0,35}", key, re.ASCII) and not SECRET.search(key)}
    if tool in ("Bash", "Codex Bash") and "command" in public:
        return tool, public["command"]
    if tool.lower().startswith(("slack_", "search_mentions")):
        public = {key: MASK if key in {"query", "pattern", "url", "description"} else value for key, value in public.items()}
    if not approval and len(public) == 1:
        value = next(iter(public.values()))
        if isinstance(value, str) and value != MASK:
            return tool, value[:3000]
    return tool, json.dumps(public, ensure_ascii=False)[:3000] if public else TOOLS.get(tool, "도구 실행")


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


def simple_search(command):
    try:
        wrapper = SHELL.fullmatch(command)
        source = wrapper[3] if wrapper else command
        parts = shlex.split(source)
        return bool(parts and parts[0].split("/")[-1] in SEARCH and "\n" not in source
                    and not any(m[0] in CONTROL for m in LEX.finditer(source)))
    except ValueError:
        return False


class Progress:
    def __init__(self, run):
        self.run = run
        self.pending = {}
        self.search = set()
        self.step = None
        self.before_tool = None
        self.queries = {}
        self.failed_queries = {}
        self.business_reads = set()
        self.seen = set()
        self.ambiguous = False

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
        valid = isinstance(key, str) and bool(key)
        if valid and key in self.seen:
            if key in self.queries or tool in QUERY_TOOLS:
                self.ambiguous = True
            return
        with self.run.cond:
            self.run.tool_seq += 1
            seq = self.run.tool_seq
        if valid and tool in ("Bash", "Codex Bash") and simple_search(detail):
            self.search.add(key)
        if tool in QUERY_TOOLS:
            if not valid:
                self.ambiguous = True
            else:
                args = dict(fields) if isinstance(fields, dict) else {}
                sql = args.pop("sql", None) if "sql" in args else args.pop("query", None)
                shape = classify(sql)
                scope = digest([name, server, args])
                bigquery = "bigquery" in str(server or name).lower()
                if bigquery:
                    detail = "BigQuery · " + detail
                self.queries[key] = (digest([server, name, fields]), scope, shape, bigquery and scope in self.business_reads)
        if valid:
            self.seen.add(key)
            self.pending[key] = seq, tool, detail
        self._emit(seq, tool, detail, "running")
        if not valid:
            self._emit(seq, tool, detail, "error", "호출 번호가 없어 결과를 연결하지 못했습니다.")

    def _emit(self, seq, tool, detail, status, explanation=""):
        event = {"kind": "tool", "name": tool, "detail": detail, "tool_seq": seq, "tool_status": status}
        if explanation:
            event["detail"] += " · " + explanation
        if status == "error":
            event.update(kind="stderr" if self.run.structured_reply else "tool_error",
                         text=f"{tool} · {event['detail']}")
        self.run.emit(event)

    def close(self):
        for seq, tool, detail in self.pending.values():
            self._emit(seq, tool, detail, "error", "도구 완료 기록이 없습니다.")
        self.pending.clear()

    def finish(self, key, ok, error=None, *, receipt=True, name=None, exit_code=None):
        valid = isinstance(key, str) and bool(key)
        if valid and key in self.seen and key not in self.pending:
            return
        pair = self.pending.pop(key, None) if valid else None
        if pair:
            seq, label, detail = pair
        else:
            with self.run.cond:
                self.run.tool_seq += 1
                seq = self.run.tool_seq
            label, detail = describe(str(name), {}) if name else ("도구", "실행")
            if valid:
                self.seen.add(key)
        if valid and key in self.search and exit_code == 1 and not ok and not error:
            self._emit(seq, label, detail, "empty")
            return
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
        self._emit(seq, label, detail, "success" if ok else "error", "" if ok else reason(error))
