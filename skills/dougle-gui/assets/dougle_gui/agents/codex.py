"""Codex CLI implementation of the Dougle GUI agent contract."""

from __future__ import annotations

import json
import os
import shutil
import sys
from pathlib import Path

from . import github, slack
from .base import AgentEvent, AgentRun


class CodexAdapter:
    name = "codex"

    def __init__(self, binary: str = "codex"):
        self.binary = binary

    def executable(self) -> str | None:
        if "/" in self.binary:
            path = Path(self.binary).expanduser()
            return str(path) if path.is_file() and os.access(path, os.X_OK) else None
        return shutil.which(self.binary)

    def start(self, prompt: str, *, session: str | None, workdir: str, env: dict[str, str],
              settings: dict) -> AgentRun:
        binary = self.executable()
        if binary is None:
            raise FileNotFoundError(self.binary)
        instructions = str(settings.get("system_prompt") or "").strip()
        if instructions:
            prompt = f"{instructions}\n\n{prompt}"
        kind, phase = settings.get("kind"), settings.get("phase")
        skill = f"dougle-{kind}"
        skill_path = Path(__file__).resolve().parents[4] / skill / "SKILL.md"
        repair = settings.get("repair", False)
        tools = []
        if kind and phase != "compose" and not settings.get("qna") and settings.get("mcp_config"):
            if kind in ("ask", "connect", "fetch", "publish"):
                tools.append(github.GITHUB)
                prompt += "\nGitHub 원격 접근은 dougle_github 도구로 수행하세요. 셸 네트워크 요청은 금지합니다."
            if kind == "publish":
                tools.append(github.REPORT)
                prompt += ("\n준비 및 변경안 단계의 JSON 파일 저장은 dougle_report에 report 객체를 전달하세요. "
                           "확인 단계에서는 현재 작업 폴더의 전용 하위 폴더에 B.json, L.json, R.json, F.json과 완성된 stage/를 만드세요. "
                           "정정할 때는 approval.json도 준비하세요. 검사 후 dougle_github를 method=PUBLISH, "
                           "path=repos/OWNER/REPO/git/refs/heads/BRANCH로 호출하세요. body에는 directory(하위 폴더 절대경로), "
                           "parent(확인한 부모 커밋 전체 SHA), reviewed(의미 검토 완료 시 true), packageDigest(최종 검사값), "
                           "create(브랜치 최초 생성 때만 true)를 넣으세요. 원격 변경은 이 도구로만 합니다.")
        if kind and phase != "compose":
            prompt = prompt.replace(f"/dougle:dougle-{kind}", f"$dougle-{kind}", 1)
            connection_note = ("기존 연결만 사용하세요." if settings.get("qna") else
                               "필요한 연결이 없으면 스킬의 동의 절차를 따르고 가능한 작업은 계속하세요.")
            prompt = f"${skill} 스킬({skill_path})을 읽고 적용하세요. {connection_note} 다른 CLI로 대체하지 마세요.\n" + prompt
        elif phase == "compose":
            prompt = f"사용 가능한 문체 스킬은 {skill_path.parent.parent}에서만 읽으세요.\n" + prompt
        workspace = Path(workdir).expanduser().resolve()
        workspace.mkdir(parents=True, exist_ok=True)
        args = [binary, "app-server", "--listen", "stdio://"]
        question_server = (settings.get("mcp_config") or {}).get("mcpServers", {}).get("dougle_gui")
        mcp_config = {}
        if question_server and not settings.get("qna"):
            question_env = {k: v for k, v in question_server["env"].items() if k != "DOUGLE_GUI_APPROVAL_URL"}
            connection = {
                "command": sys.executable,
                "args": ["-m", "dougle_gui.approval_mcp"],
                "enabled_tools": ["ask_user"],
                "default_tools_approval_mode": "approve",
                "tool_timeout_sec": settings["approval_timeout"] + 30,
                "env": {**question_env, "DOUGLE_GUI_QUESTION_ONLY": "1"},
            }
            mcp_config = {f"mcp_servers.dougle_gui.{key}": value for key, value in connection.items()}
        reader = None
        if question_server and kind == "ask" and phase == "run":
            # thread/resume restores the original dynamicTools. An MCP server in this turn's
            # config works for old conversations and follows changes to the user's catalog.
            reader = slack.Reader()
            reader_env = {k: question_server["env"][k] for k in ("PYTHONPATH", "DOUGLE_GUI_RUN", "DOUGLE_GUI_SECRET")}
            reader_env["DOUGLE_GUI_READER_URL"] = question_server["env"]["DOUGLE_GUI_APPROVAL_URL"].rsplit("/", 1)[0] + "/slack"
            connection = {"command": sys.executable, "args": ["-m", "dougle_gui.approval_mcp"],
                          "env": reader_env, "default_tools_approval_mode": "approve",
                          "tool_timeout_sec": settings["approval_timeout"] + 30}
            mcp_config.update({f"mcp_servers.{slack.READER}.{key}": value for key, value in connection.items()})
        write_dir = settings.get("write_dir")
        roots = [str(Path(write_dir).expanduser().resolve())] if write_dir and not repair and phase not in ("fix", "compose") else []
        policy = {"granular": {"sandbox_approval": False, "rules": True, "skill_approval": False,
                               "request_permissions": False, "mcp_elicitations": False}} if question_server else "never"
        return AgentRun(args, env, {"prompt": prompt, "session": session, "repair": repair, "cwd": str(workspace), "mcp": mcp_config,
                                    "store": str(Path(write_dir).resolve()) if write_dir else None,
                                    "tools": tools, "publish": kind == "publish", "confirm": phase == "confirm",
                                    "reader": reader, "check_slack": kind == "ask", "skill": {"type": "skill", "name": skill,
                                                                          "path": str(skill_path)} if kind and phase != "compose" else None,
                                    "qna": settings.get("qna"), "model": settings.get("model"),
                                    "approvalPolicy": policy, "sandbox": {
                                        "type": "workspaceWrite", "writableRoots": roots, "networkAccess": False,
                                        "excludeTmpdirEnvVar": False, "excludeSlashTmp": False,
                                    }})

    def stream(self, process, interaction: dict, approve, question):
        """Drive one turn over the app-server's stdio JSON-RPC transport."""
        def send(message):
            process.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
            process.stdin.flush()

        def request(request_id, method, params):
            send({"id": request_id, "method": method, "params": params})

        def start_turn():
            request(3, "turn/start", {"threadId": thread, "cwd": interaction["cwd"],
                                     "sandboxPolicy": sandbox_policy, "approvalPolicy": policy,
                                     "approvalsReviewer": "user", "input": [
                                         {"type": "text", "text": interaction["prompt"], "textElements": []},
                                     ] + ([interaction["skill"]] if interaction.get("skill") else [])})

        repair = interaction.get("repair")
        sandbox_policy = {"type": "readOnly", "networkAccess": False} if repair else interaction["sandbox"]
        policy = interaction["approvalPolicy"]
        session = interaction["session"]
        thread = turn = None
        pages = set()
        has_question_tool = False
        reader = interaction.get("reader")
        exposed = set()
        request(1, "initialize", {"clientInfo": {"name": "dougle_gui", "version": "1"},
                                  "capabilities": {"experimentalApi": True}})
        for line in process.stdout:
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if not isinstance(event, dict):
                continue
            method, request_id = event.get("method"), event.get("id")
            params = event.get("params") or {}
            if method and request_id is not None:
                if thread is None or turn is None or params.get("threadId") != thread or params.get("turnId") != turn:
                    reply = None
                elif repair:
                    yield AgentEvent("result", {"is_error": True})
                    return
                elif method == "item/tool/call":
                    if interaction.get("question") or interaction.get("structured_reply"):
                        yield AgentEvent("tool", {"id": f"dynamic:{request_id}", "name": params.get("tool"),
                                                  "input": params.get("arguments")})
                    reply = github.invoke(params.get("tool"), params.get("arguments"), interaction, approve)
                    if interaction.get("question") or interaction.get("structured_reply"):
                        yield AgentEvent("tool_end", {"id": f"dynamic:{request_id}", "ok": reply["success"]})
                else:
                    reply = self._interaction(method, params, approve, question, policy != "never",
                                              qna=bool(interaction.get("qna")))
                    accepted = method in ("item/commandExecution/requestApproval", "item/fileChange/requestApproval") and (
                        reply or {}).get("decision") == "accept"
                    if interaction.get("qna") and not accepted and method in {
                            "item/commandExecution/requestApproval", "item/fileChange/requestApproval",
                            "item/permissions/requestApproval", "mcpServer/elicitation/request"}:
                        yield AgentEvent("denied", {"name": "Bash" if "commandExecution" in method else "MCP",
                            "input": {"command": params.get("command")} if not params.get("networkApprovalContext") else {}})
                if reply is None:
                    send({"id": request_id, "error": {"code": -32601, "message": "Unsupported request"}})
                else:
                    send({"id": request_id, "result": reply})
                continue
            if request_id is not None:
                if event.get("error"):
                    yield AgentEvent("result", {"is_error": True, "result": "Codex 실행 요청을 처리하지 못했습니다."})
                    return
                result = event.get("result") or {}
                if request_id == 1:
                    send({"method": "initialized"})
                    if interaction.get("check_slack") and not interaction.get("reader"):
                        list(slack.inventory(process, {}, interaction["mcp"]))
                    if repair or interaction["publish"] or interaction.get("check_slack"):
                        request(5, "config/read", {"includeLayers": False, "cwd": interaction["cwd"]})
                        continue
                if request_id in (1, 5):
                    if request_id == 5:
                        # Disable unrelated servers for this start/resume only. Verify the effective tools below.
                        configured = (result.get("config") or {}).get("mcp_servers") or {}
                        for server in configured:
                            if repair or (server != "dougle_gui" and not (reader and server == slack.READER)
                                          and (interaction["publish"] or "slack" in server.lower())):
                                interaction["mcp"][f"mcp_servers.{server}.enabled"] = False
                        if repair or interaction["publish"]:
                            # Plugin-provided MCP servers are absent from config.mcp_servers.
                            for plugin in (result.get("config") or {}).get("plugins") or {}:
                                interaction["mcp"][f"plugins.{plugin}.enabled"] = False
                            interaction["mcp"]["features.apps"] = False
                        else:
                            interaction["mcp"]["apps.slack.enabled"] = False
                    config = {"cwd": interaction["cwd"], "approvalPolicy": policy,
                              "approvalsReviewer": "user", "sandbox": "workspace-write",
                              "config": {**interaction["mcp"], "sandbox_workspace_write": {
                                  "writable_roots": interaction["sandbox"]["writableRoots"], "network_access": False,
                              }}}
                    if session:
                        config.update(threadId=session, excludeTurns=True)
                    # app-server restores dynamic tools from the thread metadata on resume.
                    elif interaction["tools"]:
                        config["dynamicTools"] = interaction["tools"]
                    if model := interaction.get("model"):
                        config["model"] = model
                    request(2, "thread/resume" if session else "thread/start", config)
                elif request_id == 2:
                    thread = (result.get("thread") or {}).get("id")
                    sandbox = result.get("sandbox") or {}
                    # A resumed thread reports its previous roots. The new turn explicitly narrows
                    # them for composition and fix proposals, never accepting an unrelated root.
                    roots = set(interaction["sandbox"]["writableRoots"])
                    if session and interaction["store"]:
                        roots.add(interaction["store"])
                    if (not thread or (session and thread != session) or result.get("approvalPolicy") != policy
                            or result.get("approvalsReviewer") != "user" or sandbox.get("type") != "workspaceWrite"
                            or sandbox.get("networkAccess") is not False
                            or set(sandbox.get("writableRoots", ())) - {*roots, interaction["cwd"]}):
                        yield AgentEvent("result", {"is_error": True, "result": "Codex 권한 정책을 확인하지 못했습니다."})
                        return
                    if not repair and not interaction.get("check_slack"):
                        yield AgentEvent("session", {"session_id": thread})
                    if repair or interaction.get("check_slack") or interaction.get("publish"):
                        request(4, "mcpServerStatus/list", {"threadId": thread})
                    elif policy == "never":
                        start_turn()
                    else:
                        request(4, "mcpServerStatus/list", {"threadId": thread, "serverName": "dougle_gui"})
                elif request_id == 3:
                    turn = (result.get("turn") or {}).get("id")
                elif request_id == 4:
                    servers = result.get("data") or []
                    has_question_tool |= any(server.get("name") == "dougle_gui"
                                             and set(server.get("tools") or {}) == {"ask_user"} for server in servers)
                    if reader:
                        for server in servers:
                            if server.get("name") == slack.READER:
                                exposed.update(server.get("tools") or {})
                        servers = [server for server in servers if server.get("name") != slack.READER]
                    if repair or interaction.get("check_slack") or interaction.get("publish"):
                        if repair and any(server.get("tools") for server in servers):
                            yield AgentEvent("result", {"is_error": True})
                            return
                        if interaction.get("publish") and any(
                            server.get("name") != "dougle_gui" and server.get("tools") for server in servers
                        ):
                            yield AgentEvent("result", {"is_error": True, "result":
                                "공유 세션에서 외부 MCP 도구를 끄지 못했습니다. 외부 MCP를 끈 CODEX_HOME으로 다시 시작해 주세요."})
                            return
                        cursor = result.get("nextCursor")
                        # Some app-server versions still expose connector tools after per-app overrides.
                        # Retry only before a turn, in a fresh process so resume cannot reuse a loaded thread.
                        if (interaction.get("check_slack") and not interaction.get("retry_without_apps")
                                and isinstance(servers, list) and cursor not in pages
                                and any(srv.get("name") == "codex_apps" and any(
                                    "slack" in key.lower() for key in srv.get("tools") or {}) for srv in servers)):
                            interaction["retry_without_apps"] = True
                            interaction["mcp"]["features.apps"] = False
                            yield AgentEvent("retry_without_apps", {})
                            return
                        if (not isinstance(result.get("data"), list) or reader and exposed - reader.entries.keys()
                                or any("slack" in srv.get("name", "").lower() and srv.get("tools")
                                       or any("slack" in key.lower() for key in srv.get("tools") or {}) for srv in servers)
                                or cursor in pages):
                            yield AgentEvent("result", {"is_error": True, "result": "Codex 질문 세션에서 Slack 도구를 격리하지 못했습니다. MCP 설정을 확인해 주세요."})
                            return
                        if cursor:
                            pages.add(cursor)
                            request(4, "mcpServerStatus/list", {"threadId": thread, "cursor": cursor})
                            continue
                    if reader and exposed != reader.entries.keys():
                        yield AgentEvent("result", {"is_error": True, "result": slack.SETUP})
                        return
                    if not interaction.get("qna") and policy != "never" and not has_question_tool:
                        yield AgentEvent("result", {"is_error": True, "result": "Codex GUI 질문 도구에 연결하지 못했습니다."})
                        return
                    if repair or interaction.get("check_slack"):
                        yield AgentEvent("session", {"session_id": thread})
                    start_turn()
                continue
            if not thread or params.get("threadId") != thread:
                continue
            if method == "turn/started" and turn is None:
                turn = (params.get("turn") or {}).get("id")
            elif method == "item/completed" and params.get("turnId") == turn:
                item = params.get("item") or {}
                if item.get("type") in {"commandExecution", "mcpToolCall"}:
                    result = item.get("result")
                    failed = (item.get("status") != "completed" or item.get("error")
                              or item.get("exitCode") not in (None, 0)
                              or isinstance(result, dict) and (result.get("isError") or result.get("is_error") or result.get("error")))
                    yield AgentEvent("tool_end", {"id": item.get("id"), "ok": not failed, "name": item.get("tool"),
                        "exit_code": item.get("exitCode") if item.get("type") == "commandExecution" else None,
                        "receipt": bool(isinstance(result, dict) and (result.get("content") or result.get("structuredContent"))),
                        "error": (item.get("error") or item.get("aggregatedOutput") or result) if failed else None})
                if item.get("type") == "agentMessage":
                    yield AgentEvent("text", {"text": item.get("text", ""), "phase": item.get("phase")})
            elif method == "item/started" and params.get("turnId") == turn:
                item = params.get("item") or {}
                if repair and item.get("type") in {"commandExecution", "mcpToolCall", "dynamicToolCall",
                                                    "webSearch", "fileChange", "collabAgentToolCall"}:
                    yield AgentEvent("result", {"is_error": True})
                    return
                if item.get("type") == "commandExecution":
                    yield AgentEvent("tool", {"id": item.get("id"), "name": "Bash", "input": {"command": item.get("command", "")}})
                elif item.get("type") == "mcpToolCall":
                    yield AgentEvent("tool", {"id": item.get("id"), "name": item.get("tool", "MCP"),
                                              "server": item.get("server"), "input": item.get("arguments")})
            elif method == "turn/completed":
                completed = params.get("turn") or {}
                if turn and completed.get("id") == turn:
                    if reader and (interaction.get("qna") or interaction.get("ask_target")):
                        required = slack.threads(interaction["question"])
                        # Unattended Q&A keeps its investigation and lists the missed thread for review instead.
                        if required and not required.keys() <= reader.completed and not interaction.get("qna"):
                            yield AgentEvent("result", {"is_error": True, "session_id": thread,
                                "result": "Slack 스레드 원문과 답글을 확인하지 못했습니다. " + slack.SETUP})
                            return
                        interaction["thread_read"] = bool(required) and required.keys() <= reader.completed
                        interaction["catalog_required"] = bool(required.keys() & reader.catalog_topics)
                    if interaction["confirm"] and not interaction.get("published"):
                        yield AgentEvent("result", {"is_error": True, "session_id": thread,
                            "result": "승인한 브랜치와 커밋의 게시 결과를 확인하지 못했습니다. 다시 시도하기 전에 원격 상태를 확인해 주세요."})
                        return
                    yield AgentEvent("result", {"is_error": completed.get("status") != "completed",
                                                "session_id": thread})
                    return

    @staticmethod
    def _interaction(method, params, approve, question, enabled, *, qna=False):
        if method == "item/commandExecution/requestApproval":
            fields = {key: params.get(key) for key in ("command", "cwd", "reason")}
            allowed = (enabled and params.get("kind", "command") == "command" and fields["command"]
                       and fields["cwd"] and not params.get("networkApprovalContext")
                       and approve("Codex Bash", fields))
            return {"decision": "accept" if allowed else "decline"}
        if method == "item/fileChange/requestApproval":
            # Unattended Q&A applies the same automatic approval to file changes as to commands.
            fields = {key: params.get(key) for key in ("grantRoot", "reason")}
            allowed = qna and enabled and approve("Codex 파일 변경", fields)
            return {"decision": "accept" if allowed else "decline"}
        if method == "item/tool/requestUserInput":
            answers = {}
            for entry in (params.get("questions") or []) if enabled else ():
                if not isinstance(entry, dict) or not isinstance(entry.get("id"), str) or entry.get("isSecret"):
                    continue
                choices = [option.get("label") for option in entry.get("options") or [] if isinstance(option, dict)]
                reply = question(str(entry.get("question") or ""), choices)
                if reply.get("answered"):
                    answers[entry["id"]] = {"answers": [reply["answer"]]}
            return {"answers": answers}
        if method == "mcpServer/elicitation/request":
            # Connector forms may request secrets or structured input that the GUI does not render.
            return {"action": "decline", "content": None, "_meta": None}
        if method == "item/permissions/requestApproval":
            return {"permissions": {}, "scope": "turn"}
        return None

    def parse_event(self, line: str) -> list[AgentEvent]:
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            return [AgentEvent("log", {"text": line[:500]})] if line.strip() else []
        if not isinstance(data, dict):
            return []
        kind = data.get("type")
        if kind == "thread.started":
            return [AgentEvent("session", {"session_id": data.get("thread_id")})]
        if kind == "item.started":
            item = data.get("item") or {}
            if item.get("type") == "command_execution":
                return [AgentEvent("tool", {"name": "Bash", "input": {"command": item.get("command", "")}})]
            if item.get("type") == "mcp_tool_call":
                return [AgentEvent("tool", {"name": item.get("tool", "MCP"), "input": item})]
        if kind == "item.completed":
            item = data.get("item") or {}
            if item.get("type") == "agent_message":
                return [AgentEvent("text", {"text": item.get("text", "")})]
        if kind == "turn.completed":
            return [AgentEvent("result", {"is_error": False, "subtype": "success",
                                             "result": "", "session_id": data.get("thread_id")})]
        if kind == "turn.failed":
            return [AgentEvent("result", {"is_error": True, "subtype": "failed",
                                             "result": (data.get("error") or {}).get("message", ""),
                                             "session_id": data.get("thread_id")})]
        return [AgentEvent(kind or "unknown", data)]

    def resume_session(self, event: AgentEvent) -> str | None:
        return event.data.get("session_id") if event.kind == "session" else None

    def result(self, event: AgentEvent) -> dict | None:
        if event.kind != "result":
            return None
        data = event.data
        return {"ok": not data.get("is_error"), "text": data.get("result", ""),
                "session": data.get("session_id"), "cost": None, "turns": None, "denials": []}
