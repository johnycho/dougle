"""Slack MCP transport for Codex. The isolated process never starts a model turn."""

import json
import os
import re
import signal
import subprocess
import threading
from urllib.parse import parse_qs

from ..slack_signature import BODY_FIELDS

SETUP = "Codex에서 Slack 커넥터 또는 slack MCP를 연결하고 요청한 도구의 권한을 확인해 주세요."
READ = "slack_read_thread"
SEND = "slack_send_message"
LINK = re.compile(r"(?<![\w/=?%])https://[a-z0-9-]+\.slack\.com/archives/([CGD][A-Z0-9]{6,30})/p"
                  r"([0-9]{10})([0-9]{6})(?:\?([a-zA-Z0-9_.=&%-]+))?(?=$|[\s>\])},.!?가-힣])")


class Unavailable(ValueError):
    pass


QNA_INSTRUCTION = (
    "아래 Slack 문의 글에 답할 내용을 조사한 뒤, 원문 글 작성자에게 Slack에서 답할 답변을 만들어 Slack DM으로 나에게 보내 주세요."
)


def qna_origin(text):
    """Only the complete instruction with one space or newline authorizes automatic delivery."""
    match = re.fullmatch(re.escape(QNA_INSTRUCTION) + r"[ \n]- 원문: (\S+) \(channel_id ([CGD][A-Z0-9]{6,30}), "
                         r"ts ([0-9]{10}\.[0-9]{6})\)\.", text)
    if not match:
        return None
    url, channel, ts = match.groups()
    link = LINK.fullmatch(url)
    if not link or link[1] != channel or f"{link[2]}.{link[3]}" != ts:
        return None
    try:
        if (channel, ts) in threads(url):
            return channel, ts
    except Unavailable:
        pass
    return None


def threads(text):
    found = {}
    for match in LINK.finditer(text):
        channel, seconds, micros, query = match.groups()
        params = parse_qs(query or "", keep_blank_values=True)
        values = params.get("thread_ts", [f"{seconds}.{micros}"])
        if (len(values) != 1 or not re.fullmatch(r"[0-9]{10}\.[0-9]{6}", values[0])
                or params.get("cid", [channel]) != [channel]):
            raise Unavailable
        found[channel, values[0]] = match.group().split("/archives/")[0] + "/archives/" + channel + "/p" + values[0].replace(".", "")
    return found


def arguments(schema, channel, thread_ts, *, url=None, text=None):
    fields = schema.get("properties")
    if schema.get("type", "object") != "object" or not isinstance(fields, dict):
        raise Unavailable
    args = {}

    def put(names, value):
        for key in sorted(names, key=lambda k: k not in schema.get("required", [])):
            if key in fields:
                spec = fields[key]
                kind = "boolean" if isinstance(value, bool) else "string"
                types = spec.get("type", kind)
                if kind not in (types if isinstance(types, list) else [types]):
                    raise Unavailable
                args[key] = value
                return
        raise Unavailable

    if url and not ({"channel_id", "channel"} & fields.keys() and {"thread_ts", "ts", "message_ts"} & fields.keys()):
        put(("thread_url", "url", "permalink", "message_url"), url)
    else:
        put(("channel_id", "channel"), channel)
        if thread_ts:
            put(("thread_ts",) if text else ("thread_ts", "ts", "message_ts"), thread_ts)
    structured = fields.get("include_structured_content", {}).get("type")
    if structured == "boolean" or isinstance(structured, list) and "boolean" in structured:
        args["include_structured_content"] = True
    if text is not None:
        put(BODY_FIELDS, text)
        for key in ("unfurl_app_links", "unfurl_links", "unfurl_media", "reply_broadcast"):
            if key in fields:
                put((key,), False)
    if not set(schema.get("required", [])) <= args.keys():
        raise Unavailable
    return args


def rpc(process, number, method, params):
    def write(payload):
        process.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
        process.stdin.flush()

    write({"id": number, "method": method, "params": params})
    for line in process.stdout:
        event = json.loads(line)
        if "id" not in event:
            continue
        if "method" in event:
            write({"id": event["id"], "error": {"code": -32601, "message": "Unsupported request"}})
            continue
        result = event.get("result")
        if (event["id"] != number or "error" in event or not isinstance(result, dict)
                or result.get("isError", False) is not False):
            raise Unavailable
        return result
    raise Unavailable


def inventory(process, params, config):
    seen = set()
    while True:
        result = rpc(process, 11, "mcpServerStatus/list", params)
        for server in result["data"]:
            if config is not None and server["name"] == "codex_apps":
                for name, tool in server["tools"].items():
                    if not name.startswith(("slack.", "slack_")):
                        continue
                    meta = tool.get("_meta") or {}
                    connector = meta.get("connector_id") or meta.get("connectorId")
                    if isinstance(connector, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", connector) and connector != "_default":
                        config[f"apps.{connector}.enabled"] = False
            yield server
        cursor = result.get("nextCursor")
        if not cursor:
            break
        if cursor in seen:
            raise Unavailable
        seen.add(cursor)
        params["cursor"] = cursor


def connection_status(servers):
    status = "missing"
    for server in servers:
        name = server["name"]
        if name not in ("codex_apps", "slack"):
            continue
        runtime = server.get("runtimeStatus")
        if runtime in ("disconnected", "disabled", "stopped") or server.get("authStatus") == "notLoggedIn":
            continue
        if server.get("toolsError") or runtime not in (None, "connected"):
            status = "unknown"
            continue
        tools = server["tools"]
        if not isinstance(tools, dict):
            raise Unavailable
        if any(isinstance(tools.get(prefix + tool), dict) for prefix in ("", "slack.") for tool in (READ, SEND)):
            return "ok"
    return status


def probe(binary, cwd, timeout=8):
    """Inspect global MCP tools without creating a thread or calling a Slack tool."""
    try:
        with subprocess.Popen([binary, "app-server", "--listen", "stdio://"], cwd=cwd,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              text=True, start_new_session=True) as process:
            def stop():
                if process.poll() is None:
                    try:
                        os.killpg(process.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass

            timer = threading.Timer(timeout, stop)
            timer.start()
            try:
                rpc(process, 1, "initialize", {"clientInfo": {"name": "dougle_gui", "version": "1"},
                                               "capabilities": {"experimentalApi": True}})
                process.stdin.write(json.dumps({"method": "initialized"}) + "\n")
                return connection_status(inventory(process, {}, None))
            finally:
                timer.cancel()
                stop()
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        return "unknown"


def isolated_thread(process, cwd):
    setup = rpc(process, 10, "thread/start", {"ephemeral": True, "cwd": cwd, "sandbox": "read-only",
                "approvalPolicy": "never", "approvalsReviewer": "user"})
    thread = setup["thread"]["id"]
    if (not thread or setup["approvalPolicy"] != "never" or setup["approvalsReviewer"] != "user"
            or setup["sandbox"]["type"] != "readOnly" or setup["sandbox"].get("networkAccess") is not False):
        raise Unavailable
    return thread


def connect(process, cwd, tool, config=None):
    thread = isolated_thread(process, cwd)
    candidates = []
    for server in inventory(process, {"threadId": thread}, config):
        name = server["name"]
        if name not in ("codex_apps", "slack") or server.get("toolsError") or server.get("runtimeStatus") not in (None, "connected"):
            continue
        keys = [key for key in (tool, "slack." + tool) if key in server["tools"]]
        if not keys:
            continue
        if len(keys) != 1:
            raise Unavailable
        key = keys[0]
        definition = server["tools"][key]
        if not definition or definition.get("name", key) not in (key, tool):
            continue
        call = {"threadId": thread, "server": name, "tool": key}
        if server.get("environmentId") is not None:
            call["environmentId"] = server["environmentId"]
        candidates.append((call, definition["inputSchema"]))
    if len(candidates) != 1:
        raise Unavailable
    return candidates[0]


def invoke(process, call, args):
    result = rpc(process, 12, "mcpServer/tool/call", {**call, "arguments": args})
    data = result.get("structuredContent")
    if data is None:
        data = "\n".join(item["text"] for item in result["content"] if item.get("type") == "text")
        try:
            data = json.loads(data)
        except ValueError:
            pass
    if isinstance(data, dict) and "slack_data" in data:
        data = data["slack_data"]
        if not isinstance(data, dict) or data.get("ok") is not True:
            raise Unavailable
        if call["tool"] in (READ, "slack." + READ) and (
                "channel_id" not in data or "message_ts" not in data or not isinstance(data.get("messages"), list)):
            raise Unavailable
    if (not isinstance(data, (str, list, dict)) or not data
            or isinstance(data, str) and (not data.strip() or re.match(r"(?i)\s*(?:error|failed|unauthorized)\b", data))
            or isinstance(data, dict) and (data.get("error") or data.get("ok", True) is not True
                                         or data.get("success", True) is not True)):
        raise Unavailable
    return data


def _formatted_thread(messages, channel, ts):
    """Validate reader headers outside quoted Slack content."""
    header, marker, body = messages.strip().partition("=== THREAD PARENT MESSAGE ===")
    if not marker or not re.fullmatch(rf"Channel: [^\n]+ \({re.escape(channel)}\)", header.strip()):
        return False
    if re.search(r"(?i)\btruncated\b|\[잘림\]|^(?:error|failed|오류):", body, re.M):
        return False
    parts = re.split(r"(?m)^=== THREAD REPLIES \((\d+) of (\d+) repl(?:y|ies)\) ===$", body)
    if len(parts) not in (1, 4):
        return False
    parent = re.findall(r"(?m)^Message TS: (\S+)$", parts[0])
    if parent != [ts] or not re.search(r"(?m)^>[ \t]*\S", parts[0].partition("Message TS: " + ts)[2]):
        return False
    if len(parts) == 4:
        _, count, total, replies = parts
        chunks = re.split(r"(?m)^Message TS: \d{10}\.\d{6}$", replies)[1:]
        if count != total or str(len(chunks)) != total or not all(re.search(r"(?m)^>[ \t]*\S", c) for c in chunks):
            return False
    return not re.search(r"^=== THREAD REPLIES", parts[-1], re.M)


def valid_read(data, channel, ts, *, paged=False):
    """Reject empty/error MCP payloads even when the transport reported success."""
    if isinstance(data, str):
        try:
            decoded = json.loads(data)
        except ValueError:
            return bool(data.strip() and not data.lstrip().startswith(("{", "[", "Channel:")) and not re.match(
                r"(?i)\s*(?:error|failed|unauthorized|denied|permission denied|no messages|tool error|오류|권한 없음"
                r"|channel_not_found|thread_not_found|not_in_channel|invalid_auth|missing_scope|access denied)", data)
                and not re.search(r'(?i)"(?:has_more|truncated)"\s*:\s*true|"next_cursor"\s*:\s*"[^"]+', data))
        return isinstance(decoded, (dict, list)) and valid_read(decoded, channel, ts)
    if isinstance(data, list):
        return bool(data) and all(valid_read(item, channel, ts) for item in data)
    if (not isinstance(data, dict) or data.get("error") or data.get("ok", True) is not True
            or data.get("success", True) is not True or data.get("isError") or data.get("is_error") or data.get("truncated")):
        return False
    metadata = data.get("response_metadata") or {}
    if not isinstance(metadata, dict) or (not paged and (
            data.get("has_more") or data.get("next_cursor") or metadata.get("next_cursor"))):
        return False
    if data.get("channel_id", channel) != channel or data.get("message_ts", ts) != ts:
        return False
    if data.get("channel", channel) != channel or any(
            data[k] != ts for k in ("thread_ts", "ts") if k in data):
        return False
    if "pagination_info" in data and str(data["pagination_info"]).strip() != "There are no more messages in this thread.":
        return False
    if isinstance(data.get("messages"), str):
        return ("pagination_info" in data and not data.get("has_more") and not data.get("next_cursor")
                and not metadata.get("next_cursor") and _formatted_thread(data["messages"], channel, ts))
    if "slack_data" in data:
        return valid_read(data["slack_data"], channel, ts)
    if "messages" in data:
        messages = data["messages"]
        return isinstance(messages, list) and bool(messages) and all(
            isinstance(item, str) and bool(item.strip()) or isinstance(item, dict)
            and isinstance(item.get("text"), str) and bool(item["text"].strip()) for item in messages)
    return valid_read(data.get("text"), channel, ts)


READER = "dougle_slack"
# Read-only lookups exposed even when a connector omits readOnlyHint. A tool that declares itself not read-only,
# and any write tool, stays out of the reader.
READ_TOOLS = (
    READ, "slack_read_file", "slack_read_channel", "slack_search_public", "slack_search_public_and_private",
    "slack_read_user_profile", "slack_read_canvas", "slack_list_channel_members", "slack_get_reactions",
    "slack_search_users", "slack_search_channels")
WRITE_TOOLS = (SEND, "slack_send_message_draft", "slack_schedule_message", "slack_create_canvas",
               "slack_update_canvas", "slack_add_reaction", "slack_create_conversation")
READ_ERRORS = (OSError, ValueError, TypeError, AttributeError, KeyError, RecursionError)


def catalog(thread, servers):
    """Bind each public tool to its original server, environment and schema."""
    entries = {}
    for server in servers:
        name = server.get("name")
        if (name not in ("codex_apps", "slack") or server.get("toolsError")
                or server.get("runtimeStatus") not in (None, "connected") or server.get("authStatus") == "notLoggedIn"):
            continue
        for key, tool in (server.get("tools") or {}).items():
            if name == "codex_apps" and not key.startswith(("slack.", "slack_")):
                continue
            local = key.removeprefix("slack.")
            if not isinstance(tool, dict) or tool.get("name", key) not in (key, local):
                continue
            annotations = tool.get("annotations") or {}
            hint = annotations.get("readOnlyHint")
            # Older standalone thread readers did not declare annotations.
            if hint is not True and not (hint is None and local in READ_TOOLS):
                continue
            schema = tool.get("inputSchema")
            if not isinstance(schema, dict) or local in WRITE_TOOLS:
                continue
            public = local if name == "codex_apps" else "local_" + local
            spec = {"name": public, "description": tool.get("description") or local, "inputSchema": schema,
                    "annotations": {"readOnlyHint": True}}
            call = {"threadId": thread, "server": name, "tool": key}
            if server.get("environmentId") is not None:
                call["environmentId"] = server["environmentId"]
            if public in entries:
                raise Unavailable
            entries[public] = (spec, call)
    return entries


def read_pages(process, call, schema, args, origin):
    """Pass through the requested read. Only an unfiltered first-page read can certify a thread."""
    args = args.copy()
    if "include_structured_content" in schema.get("properties", {}):
        args["include_structured_content"] = True
    seen = set()
    records = []
    complete = bool(origin) and not args.get("cursor") and not any(
        args.get(k) for k in ("oldest", "latest", "before", "after", "page", "offset"))
    while True:
        data = invoke(process, call, args)
        if origin and isinstance(data, dict) and (data.get("channel_id", origin[0]) != origin[0]
                                                 or data.get("message_ts", origin[1]) != origin[1]):
            raise Unavailable
        if complete and not valid_read(data, *origin, paged=True):
            complete = False
        records.append(data)
        if not isinstance(data, dict):
            break
        cursor = data.get("next_cursor") or (data.get("response_metadata") or {}).get("next_cursor")
        if not cursor and not data.get("has_more"):
            break
        if not isinstance(cursor, str) or not cursor or cursor in seen or "cursor" not in schema["properties"]:
            raise Unavailable
        seen.add(cursor)
        args["cursor"] = cursor
    return records, complete


def read_origin(args):
    ids = [args[k] for k in ("channel", "channel_id") if k in args]
    times = [args[k] for k in ("thread_ts", "message_ts", "ts") if k in args]
    urls = [args[k] for k in ("thread_url", "message_url", "permalink", "url") if k in args]
    if len(ids) == len(times) == 1 and not urls and isinstance(ids[0], str) and isinstance(times[0], str):
        return ids[0], times[0]
    if len(urls) == 1 and not ids and not times and isinstance(urls[0], str) and LINK.fullmatch(urls[0]):
        return next(iter(threads(urls[0])), None)


def catalog_topic(content):
    # Keep only an intent bit for the requested thread, never its body.
    text = json.dumps(content, ensure_ascii=False)
    return bool(re.search(r"information[._ -]*schema|schemata|\b(?:datasets?|schemas?|tables?|columns?|metadata)\b|"
                          r"스키마|메타\s*데이터|데이터\s*셋|데이터\s*세트|테이블|컬럼|열\s*이름|접근\s*권한", text, re.I))


class Reader:
    """One question's live catalog. Only the GUI has access to the unrestricted MCP transport."""

    def __init__(self):
        self.process = None
        self.entries = {}
        self.completed = set()
        self.catalog_topics = set()
        self.lock = threading.Lock()
        self.cancelled = threading.Event()

    def open(self, argv, env, cwd, config):
        if self.cancelled.is_set():
            raise Unavailable
        self.process = subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.DEVNULL, text=True, start_new_session=True)
        if self.cancelled.is_set():
            raise Unavailable
        rpc(self.process, 1, "initialize", {"clientInfo": {"name": "dougle_gui", "version": "1"},
                                            "capabilities": {"experimentalApi": True}})
        self.process.stdin.write(json.dumps({"method": "initialized"}) + "\n")
        thread = isolated_thread(self.process, cwd)
        self.entries = catalog(thread, inventory(self.process, {"threadId": thread}, config))

    def stop(self):
        self.cancelled.set()
        if self.process and self.process.poll() is None:
            try:
                os.killpg(self.process.pid, signal.SIGKILL)
            except (ProcessLookupError, PermissionError):
                pass

    def close(self):
        self.stop()
        if self.process:
            self.process.wait()
            self.process.stdin.close()
            self.process.stdout.close()
        self.entries.clear()

    def request(self, method, params):
        with self.lock:
            if method == "tools/list":
                return {"tools": [entry[0] for entry in self.entries.values()]}
            name = params.get("name")
            args = params.get("arguments", {})
            try:
                if (self.cancelled.is_set() or method != "tools/call" or not isinstance(name, str)
                        or name not in self.entries or not isinstance(args, dict)):
                    raise Unavailable
                spec, call = self.entries[name]
                if call["tool"].removeprefix("slack.") == READ:
                    origin = read_origin(args)
                    pages, complete = read_pages(self.process, call, spec["inputSchema"], args, origin)
                    if complete:
                        self.completed.add(origin)
                        if catalog_topic(pages):
                            self.catalog_topics.add(origin)
                    return {"content": [{"type": "text", "text": json.dumps(page, ensure_ascii=False)}
                                        for page in pages]}
                result = rpc(self.process, 12, "mcpServer/tool/call", {**call, "arguments": args})
                if not result.get("content") and result.get("structuredContent") is not None:
                    result["content"] = [{"type": "text", "text": json.dumps(result["structuredContent"], ensure_ascii=False)}]
                return result
            except READ_ERRORS:
                return {"isError": True, "content": [{"type": "text", "text": "Slack 조회에 실패했습니다. " + SETUP}]}
