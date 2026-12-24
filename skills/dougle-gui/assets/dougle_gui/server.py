"""Local-only HTTP server for the Dougle GUI.

Binds 127.0.0.1 only. When the user opens the GUI from their own phone,
Tailscale Serve forwards the tailnet name to it. The Host header must name the
local address or that tailnet name (DNS rebinding), a POST must carry a
matching or no Origin and a JSON body (which a
cross-site form cannot send without a CORS preflight this server never
approves), and no CORS headers are returned, so another web page in the
browser cannot read knowledge or start a run. An optional access token adds
protection against other local programs and the user's other tailnet devices.
"""

from __future__ import annotations

import hmac
import json
import re
import subprocess
import threading
import time
from dataclasses import asdict
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib import resources
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from . import __version__, account, agent_settings, qna, slack_image
from .account import AccountError
from .agents import slack as codex_slack
from .destinations import DestinationError, Destinations
from .magazine import ISSUE_CSP, MAX_QUERY, Magazine, MagazineError
from .plugin import Plugin, PluginError
from .remote import Remote, RemoteError, team_updates
from .runs import DEFAULT_ALLOWED_TOOLS, RunError, Runner, build_removal, run_snippet, search_runs
from .selfupdate import GuiUpdateError, GuiUpdates
from .store import Store, StoreError

STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/app.css": ("app.css", "text/css; charset=utf-8"),
    "/theme.js": ("theme.js", "text/javascript; charset=utf-8"),
    "/favicon.png": ("favicon.png", "image/png"),
}
SSE_IDLE_SECONDS = 15
# A Slack message link: the channel, the message time and, for a reply, the thread it belongs to.
_THREAD_LINK = re.compile(r"https://[a-z0-9-]+\.slack\.com/archives/([CGD][A-Z0-9]{6,})/p(\d{10})(\d{6})(?:\?(\S*))?")
_CLI_VERSION = re.compile(r"v?(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)(?:\s|$)")
def thread_target(link) -> tuple[str, str]:
    """The channel and parent message of the thread a Slack link points into (a reply link names its thread)."""
    match = _THREAD_LINK.fullmatch(str(link or "").strip())
    if not match:
        raise DestinationError("invalid_thread_link")
    channel, seconds, micros, query = match.groups()
    parent = (parse_qs(query or "").get("thread_ts") or [""])[0]
    if parent and not re.fullmatch(r"\d{10}\.\d{6}", parent):
        raise DestinationError("invalid_thread_link")
    return channel, parent or f"{seconds}.{micros}"

MAX_BODY = 64_000
_KEY = r"([A-Za-z0-9._~-]{1,260})"


def _ids(value, *, query: bool = False) -> list[str]:
    """A list of record IDs from a JSON list, or from a comma-separated query value; anything else is rejected."""
    if query and isinstance(value, str):
        value = [v for v in value.split(",") if v]
    if not isinstance(value, list) or not all(isinstance(v, str) and re.fullmatch(_KEY, v) for v in value):
        raise RunError("invalid_selection")
    return value


class App:
    def __init__(
        self,
        store: Store,
        runner: Runner,
        *,
        token: str | None = None,
        remote: Remote | None = None,
        approvals: bool = True,
        plugin: Plugin | None = None,
        gui: GuiUpdates | None = None,
        home=None,
        remote_hosts: tuple[str, ...] = (),
        remote_path: str = "",
        remote_https: str | None = None,
        magazine: Magazine | None = None,
    ):
        self.store = store
        self.runner = runner
        # The magazine is read from Confluence with the settings in the GUI home.
        self.magazine = magazine or Magazine(home)
        self.token = token
        self.file_token = ""
        self.remote = remote or Remote()
        self.approvals = approvals
        self.plugin = plugin or Plugin(runner.claude_bin)
        self.gui = gui or GuiUpdates(self.plugin)
        self.port = 0
        # Names Tailscale Serve forwards from the tailnet (port 80, so without a port), and the path it serves the GUI
        # under (such as /dougle), which it strips before forwarding.
        self.remote_hosts = remote_hosts
        self.remote_path = remote_path
        # The tailnet name Serve also answers over HTTPS, where plain-HTTP tailnet requests are sent.
        self.remote_https = remote_https
        self._cli_versions: dict[str, tuple[str, str, float]] = {}
        self._slack_status: dict[str, tuple[str | None, str, float]] = {}
        self._slack_locks = {name: threading.Lock() for name in runner.adapters}
        self.destinations = Destinations(home)
        self.runner.self_dm = lambda: qna.owner(self.destinations)
        self.home = Path(home) if home else None

    def hosts(self) -> set[str]:
        return {f"127.0.0.1:{self.port}", f"localhost:{self.port}", *self.remote_hosts}

    def origins(self) -> set[str]:
        # Serve answers the tailnet names over HTTPS as well as HTTP.
        return {f"http://{host}" for host in self.hosts()} | {f"https://{host}" for host in self.remote_hosts}

    def send_to_slack(self, run_id: str, data: dict) -> dict:
        """Send reviewed text from an ask run to saved destinations and, optionally, a thread, through the person's
        Slack connector in a separate run. Each target's outcome is recorded on the ask run when the run
        ends: a sent message with its link, or an uncertain one that is never retried by itself."""
        run = self.runner.runs.get(run_id)
        if run is None:
            raise RunError("run_not_found", 404)
        if run.kind != "ask" or run.phase in ("compose", "send") or run.status != "done" or not run.result:
            raise DestinationError("send_not_available", 409)
        text = data.get("text")
        if not isinstance(text, str) or not text.strip():
            raise DestinationError("empty_message")
        ids = data.get("destinations") or []
        if not isinstance(ids, list) or len(ids) > 50 or not all(isinstance(i, str) for i in ids):
            raise DestinationError("invalid_destination")
        targets = []
        for dest_id in dict.fromkeys(ids):
            d = self.destinations.get(dest_id)
            targets.append({"destination": d, "channel": d["target"],
                            "thread_ts": None, "text": text})
        if data.get("thread_link"):
            channel, thread_ts = thread_target(data.get("thread_link"))
            thread_text = data.get("thread_text") if isinstance(data.get("thread_text"), str) else text
            targets.append({"destination": {"id": f"thread-{channel}-{thread_ts}", "name": "스레드 답글",
                                            "type": "thread", "target": channel},
                            "channel": channel, "thread_ts": thread_ts, "text": thread_text.strip() or text})
        if not targets:
            raise DestinationError("send_target_required")
        for i, target in enumerate(targets):
            target["key"] = f"t{i + 1}"
        raw = data.get("mode") == "raw"
        if "image" in data:
            if not self.token or not self.file_token or len(targets) != 1:
                raise RunError("image_unavailable", 409)
            target = targets[0]
            if (not re.fullmatch(r"[CGD][A-Z0-9]+", target["channel"])
                    or target["channel"] != data.get("approved_channel") or data.get("approved_image") is not True
                    or not any(e["kind"] == "view" for e in run.events) or run.unattended):
                raise RunError("image_unavailable", 409)
            try:
                png = slack_image.reviewed_png(data["image"])
            except ValueError as exc:
                raise RunError("invalid_image") from exc
            return self.runner.send_summary_image(run, target, self.file_token, png, data.get("resend") is True,
                                                  raw=raw).summary()
        resend = data.get("resend") is True
        return self.runner.send_slack(run_id, targets, resend=resend, raw=raw).summary()

    def sender_status(self, agent: str) -> str:
        # The sidebar and settings dialog can refresh simultaneously in multiple tabs.
        with self._slack_locks[agent]:
            path = self.runner.adapters[agent].executable()
            cached = self._slack_status.get(agent)
            if cached and cached[0] == path and time.monotonic() < cached[2]:
                return cached[1]
            if not path:
                return "unknown"
            if agent == "claude":
                status = account.slack_connector(path)
            else:
                workspace = self.runner.workdirs[agent]
                status = codex_slack.probe(path, workspace if workspace.is_dir() else Path.home())
            self._slack_status[agent] = (path, status, time.monotonic() + 60)
            return status

    def whoami(self) -> dict:
        name = self.runner.agent_selection()[0]
        return account.whoami(lambda: self.sender_status(name)) | {"agent": name}

    def cli_status(self, name: str) -> dict:
        path = self.runner.adapters[name].executable()
        cached = self._cli_versions.get(name)
        version = None
        if path and cached and cached[0] == path and time.monotonic() < cached[2]:
            version = cached[1]
        elif path:
            try:
                done = subprocess.run([path, "--version"], stdin=subprocess.DEVNULL, capture_output=True,
                                      text=True, errors="replace", timeout=5)
                output = done.stdout.strip()
                if name == "codex":
                    output = output.removeprefix("codex-cli ").lstrip()
                if done.returncode == 0 and (match := _CLI_VERSION.match(output)):
                    version = match[1]
                    self._cli_versions[name] = (path, version, time.monotonic() + 15)
            except (OSError, subprocess.TimeoutExpired):
                pass
        return {"path": path, "version": version}

    def agent_status(self, name: str, model: str | None) -> dict:
        return self.cli_status(name) | {"model": model, "model_label": agent_settings.model_label(name, model)}

    def agent_settings(self, preferences: dict) -> dict:
        name = preferences["agent"]
        slack = self.sender_status(name)
        return preferences | {"slack": slack, "agent_status": self.agent_status(name, preferences["models"].get(name))}


def _topic_json(topic, full: bool) -> dict:
    data = {
        "key": topic.key,
        "title": topic.title,
        "about": topic.about,
        "collection": topic.collection,
        "imported": topic.imported,
        "claims": len(topic.claims),
        "freshness": {},
        "conflicts": sum(c.conflict for c in topic.claims),
    }
    for claim in topic.claims:
        data["freshness"][claim.freshness] = data["freshness"].get(claim.freshness, 0) + 1
    if full:
        data["header"] = topic.header
        data["claims"] = [asdict(claim) for claim in topic.claims]
    return data


def make_handler(app: App):
    class Handler(BaseHTTPRequestHandler):
        server_version = f"dougle-gui/{__version__}"
        protocol_version = "HTTP/1.1"

        def log_message(self, format, *args):  # noqa: A002 - stdlib signature
            return

        # ---- helpers -------------------------------------------------
        def _host_ok(self) -> bool:
            return (self.headers.get("Host") or "").lower() in app.hosts()

        def _send(self, status: int, body: bytes, ctype: str, extra: dict | None = None):
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            for key, value in (extra or {}).items():
                self.send_header(key, value)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def _json(self, status: int, data) -> None:
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self._send(status, body, "application/json; charset=utf-8")

        def _error(self, status: int, code: str) -> None:
            self._json(status, {"error": code})

        def _authorized(self, query: dict) -> bool:
            if app.token is None:
                return True
            given = self.headers.get("X-Dougle-Token") or ""
            if not given and self.command == "GET":
                given = (query.get("token") or [""])[0]
            return hmac.compare_digest(given.encode(), app.token.encode())

        def _body(self, limit: int = MAX_BODY) -> dict:
            lengths = self.headers.get_all("Content-Length") or ["0"]
            if len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,12}", lengths[0]) or "Transfer-Encoding" in self.headers:
                raise RunError("invalid_length")
            length = int(lengths[0])
            if length > limit:
                raise RunError("body_too_large", 413)
            if (self.headers.get("Content-Type") or "").split(";")[0] != "application/json":
                raise RunError("json_required", 415)
            try:
                data = json.loads(self.rfile.read(length) or b"{}")
            except (ValueError, RecursionError) as exc:
                raise RunError("invalid_json") from exc
            if not isinstance(data, dict):
                raise RunError("invalid_json")
            return data

        # ---- routing -------------------------------------------------
        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            if not self._host_ok():
                return self._error(HTTPStatus.FORBIDDEN, "invalid_host")
            host = (self.headers.get("Host") or "").lower()
            if app.remote_https and host in app.remote_hosts and self.headers.get("X-Forwarded-Proto") != "https":
                # Serve marks what it received over HTTPS; anything else from the tailnet came over plain HTTP.
                location = f"https://{app.remote_https}{app.remote_path}{self.path}"
                return self._send(HTTPStatus.PERMANENT_REDIRECT, b"", "text/plain; charset=utf-8", {"Location": location})
            url = urlparse(self.path)
            if url.path in STATIC:
                name, ctype = STATIC[url.path]
                body = resources.files("dougle_gui").joinpath("static", name).read_bytes()
                if url.path == "/" and (self.headers.get("Host") or "").lower() in app.remote_hosts:
                    body = body.replace(b'<base href="/">', f'<base href="{app.remote_path}/">'.encode())
                csp = ("default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
                       "script-src 'self'; connect-src 'self'; frame-ancestors 'none'")
                return self._send(HTTPStatus.OK, body, ctype, {"Content-Security-Policy": csp})
            if not url.path.startswith("/api/"):
                return self._error(HTTPStatus.NOT_FOUND, "not_found")
            query = parse_qs(url.query)
            if not self._authorized(query):
                return self._error(HTTPStatus.UNAUTHORIZED, "invalid_token")
            try:
                self._get(url.path, query)
            except StoreError as exc:
                self._error(HTTPStatus.NOT_FOUND if str(exc) == "not_found" else HTTPStatus.BAD_REQUEST, str(exc))
            except (RunError, RemoteError, AccountError, PluginError, MagazineError) as exc:
                self._error(exc.status, exc.code)
            except DestinationError as exc:
                self._json(exc.status, {"error": exc.code})

        def _get(self, path: str, query: dict):
            store = app.store
            if path == "/api/config":
                agent, model = app.runner.agent_selection()
                return self._json(200, {
                    "version": __version__,
                    "store": str(store.root),
                    "agent": agent,
                    "agent_status": app.agent_status(agent, model),
                    "allowed_tools": list(app.runner.allowed_tools) if agent == "claude" else [],
                    "default_tools": agent == "claude" and app.runner.allowed_tools == DEFAULT_ALLOWED_TOOLS,
                    "approvals": app.approvals,
                    "auto_approve": app.runner.auto_approve,
                })
            if path == "/api/whoami":
                return self._json(200, app.whoami())
            if path == "/api/agent-settings":
                return self._json(200, app.agent_settings(app.runner.agent_preferences()))
            if path == "/api/aws/login":
                return self._json(200, account.login_state)
            if path == "/api/slack/connect":
                return self._json(200, account.slack_state if app.runner.agent_selection()[0] == "claude" else {"connect": None})
            if path == "/api/gui/instance":
                return self._json(200, {"instance": app.gui.instance, "qna_single_ask": True})
            if path == "/api/plugin":
                return self._json(200, app.gui.status(fresh=(query.get("fresh") or [""])[0] == "1"))
            if path == "/api/overview":
                return self._json(200, store.overview())
            if path == "/api/index":
                return self._json(200, {"text": store.index_text()})
            if path == "/api/topics":
                return self._json(200, [_topic_json(t, False) for t in store.topics()])
            if match := re.fullmatch(r"/api/topics/" + _KEY, path):
                topic = store.topic(unquote(match.group(1)))
                return self._json(200, _topic_json(topic, True) | {"text": topic.text})
            if path == "/api/question-history":
                fields = ("ref", "question", "answer", "scope", "case", "updated")
                return self._json(200, [{k: row[k] for k in fields} for row in store.question_history()])
            if path == "/api/sources":
                return self._json(200, store.sources())
            if match := re.fullmatch(r"/api/sources/" + _KEY, path):
                key = unquote(match.group(1))
                return self._json(200, store.source(key) | {"units": store.material_units(key)})
            if match := re.fullmatch(r"/api/sources/" + _KEY + r"/(U[0-9]{6,12})", path):
                return self._json(200, {"text": store.material_text(*match.groups())})
            if path == "/api/search":
                return self._json(200, store.search((query.get("q") or [""])[0][:200]))
            if path == "/api/recoveries":
                return self._json(200, store.recoveries())
            if path == "/api/removal":
                sources = _ids((query.get("sources") or [""])[0], query=True)
                packages = _ids((query.get("packages") or [""])[0], query=True)
                if not sources and not packages:
                    raise RunError("empty_selection")
                return self._json(200, store.removal_preview(sources, packages))
            if path == "/api/team-updates":
                return self._json(200, team_updates(store.root))
            if match := re.fullmatch(r"/api/team-updates/([a-f0-9]{64})/([a-f0-9]{40})", path):
                return self._json(200, team_updates(store.root, *match.groups()))
            if path == "/api/remote/packages":
                return self._json(200, app.remote.packages((query.get("repo") or [""])[0][:300], app.store.bindings()))
            if path == "/api/slack/destinations":
                config = app.destinations.list()
                if app.token and app.file_token:
                    config["image_upload"] = True
                return self._json(200, config)
            if path == "/api/magazine":
                # ?q= narrows the list to the issues whose title or text holds every word of it.
                q = (query.get("q") or [""])[0].strip()[:MAX_QUERY]
                if q:
                    return self._json(200, app.magazine.search(q, force=(query.get("refresh") or [""])[0] == "1"))
                return self._json(200, app.magazine.overview(force=(query.get("refresh") or [""])[0] == "1"))
            if match := re.fullmatch(r"/api/magazine/(\d{1,20})", path):
                # Only a page of the list (under the configured parent) is served.
                body = app.magazine.html(match.group(1))
                return self._send(HTTPStatus.OK, body, "text/html; charset=utf-8", {"Content-Security-Policy": ISSUE_CSP})
            if match := re.fullmatch(r"/api/magazine/(\d{1,20})/figure/(\d{1,4})", path):
                # One picture of an issue, opened in a new tab by a tap on it; the same policy as the issue page.
                body = app.magazine.figure(match.group(1), int(match.group(2)))
                return self._send(HTTPStatus.OK, body, "text/html; charset=utf-8", {"Content-Security-Policy": ISSUE_CSP})
            if path == "/api/runs":
                runs = sorted(app.runner.runs.values(), key=lambda r: -r.created)
                # ?q= keeps the jobs any run of which holds every word of it (its request, result, steps); a run found by
                # words its title lacks carries `snippet`, the line where they are.
                q = (query.get("q") or [""])[0].strip()[:MAX_QUERY]
                if not q:
                    return self._json(200, [r.summary() for r in runs])
                return self._json(200, [r.summary() | {"snippet": run_snippet(r, q)} for r in search_runs(runs, q)])
            if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})", path):
                run = app.runner.runs.get(match.group(1))
                if run is None:
                    raise RunError("run_not_found", 404)
                return self._json(200, run.summary() | {"log": run.events})
            if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/plan", path):
                return self._json(200, app.runner.plan(match.group(1)))
            if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/fix", path):
                return self._json(200, app.runner.fix(match.group(1)))
            if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/events", path):
                return self._events(match.group(1), int((query.get("after") or ["0"])[0] or 0),
                                    query.get("view") == ["1"])
            raise RunError("not_found", 404)

        def _events(self, run_id: str, after: int, show_view: bool = False):
            run = app.runner.runs.get(run_id)
            if run is None:
                raise RunError("run_not_found", 404)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            index = max(0, after)
            try:
                while True:
                    with run.cond:
                        if index >= len(run.events) and (not run.closed or run.automation_pending):
                            run.cond.wait(SSE_IDLE_SECONDS)
                        pending = run.events[index:]
                        finished = run.closed and not run.automation_pending
                        snapshot = run.view if show_view else None
                    for event in pending:
                        index += 1
                        if event["kind"] == "view":
                            if not snapshot:
                                continue
                            event = event | {"scene": snapshot}
                            snapshot = None
                        if run.structured_reply:
                            event = event | {"structured_reply": True}
                        if run.kind == "ask":
                            # Only a live permission card needs the exact command. Never persist it in the log.
                            if event["kind"] == "approval":
                                with run.cond:
                                    card = run.approvals.get(event["id"])
                                    if card and card["status"] == "pending":
                                        event = event | {"tool": card["tool"], "detail": card["detail"]}
                        payload = json.dumps(event | {"seq": index}, ensure_ascii=False)
                        self.wfile.write(f"id: {index}\ndata: {payload}\n\n".encode())
                    if not pending:
                        self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
                    if finished and index >= len(run.events):
                        if show_view:
                            run.view = None
                        self.wfile.write(b"event: end\ndata: {}\n\n")
                        self.wfile.flush()
                        return
            except (BrokenPipeError, ConnectionResetError):
                return

        def do_POST(self):
            url = urlparse(self.path)
            if url.path in ("/api/qna", "/api/qna/receipt", "/api/qna/resend"):
                # A rejected automation request can still have an unread JSON body.
                self.close_connection = True
            if not self._host_ok():
                return self._error(HTTPStatus.FORBIDDEN, "invalid_host")
            origin = self.headers.get("Origin")
            if origin and origin.lower() not in app.origins():
                return self._error(HTTPStatus.FORBIDDEN, "invalid_origin")
            # Tailscale Serve connects from 127.0.0.1 too, so the internal calls are told apart by the name they use.
            if url.path.startswith("/api/internal/") and self.headers.get("Host") != f"127.0.0.1:{app.port}":
                return self._error(HTTPStatus.NOT_FOUND, "not_found")
            if url.path == "/api/internal/slack":
                try:
                    data = self._body()
                    run = app.runner.runs.get(str(data.get("run", "")))
                    if (not run or not run.reader or run.cancel_requested or run.status != "running"
                            or not hmac.compare_digest(run.secret.encode(), str(data.get("secret", "")).encode())
                            or not isinstance(data.get("params"), dict)):
                        return self._error(403, "invalid_slack_request")
                    return self._json(200, run.reader.request(data.get("method"), data["params"]))
                except RunError as exc:
                    return self._error(exc.status, exc.code)
            if url.path == "/api/internal/approvals":
                # Called by the approval MCP server, which proves itself with the per-run secret.
                try:
                    data = self._body()
                    decision = app.runner.request_approval(
                        str(data.get("run", "")), str(data.get("secret", "")), str(data.get("tool", "")),
                        data.get("input") if isinstance(data.get("input"), dict) else {},
                    )
                    return self._json(200, decision)
                except RunError as exc:
                    return self._error(exc.status, exc.code)
            if url.path == "/api/internal/questions":
                # The ask_user tool of the same MCP server, with the same per-run secret.
                try:
                    data = self._body()
                    choices = data.get("choices") if isinstance(data.get("choices"), list) else []
                    reply = app.runner.request_answer(
                        str(data.get("run", "")), str(data.get("secret", "")), str(data.get("question", "")), choices,
                    )
                    return self._json(200, reply)
                except RunError as exc:
                    return self._error(exc.status, exc.code)
            if not self._authorized({}):
                return self._error(HTTPStatus.UNAUTHORIZED, "invalid_token")
            try:
                if url.path in ("/api/qna", "/api/qna/receipt", "/api/qna/resend"):
                    # Serve also connects over loopback. Only a direct local client may trigger automatic delivery.
                    if (self.client_address[0] != "127.0.0.1"
                            or self.headers.get_all("Host") != [f"127.0.0.1:{app.port}"]
                            or any(k.lower().startswith(("x-forwarded-", "tailscale-", "sec-fetch-"))
                                   or k.lower() in ("origin", "referer", "forwarded", "via", "x-real-ip")
                                   for k in self.headers)):
                        raise RunError("local_only", 403)
                    if url.path == "/api/qna/resend":
                        return self._json(200, qna.resend(app.runner, app.destinations, self._body()))
                    if url.path == "/api/qna/receipt":
                        return self._json(200, qna.recover(app.runner, app.destinations, self._body()))
                    return self._json(200, qna.execute(app.runner, app.destinations, self._body()))
                data = self._body(160_000 if app.file_token and url.path.endswith("/slack-send") else MAX_BODY)
                if url.path == "/api/agent-settings":
                    preferences = app.runner.set_agent_preferences(data.get("agent"), data.get("model"))
                    return self._json(200, app.agent_settings(preferences))
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/approvals/([0-9a-f]{8})", url.path):
                    return self._json(200, app.runner.decide(match.group(1), match.group(2), str(data.get("decision", ""))))
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/questions/([0-9a-f]{8})", url.path):
                    answer = data.get("answer")
                    return self._json(200, app.runner.answer(match.group(1), match.group(2),
                                                             answer if isinstance(answer, str) else ""))
                if url.path == "/api/runs":
                    session = data.get("session")
                    if session is not None and not (isinstance(session, str) and re.fullmatch(r"[0-9a-f-]{8,64}", session)):
                        raise RunError("invalid_session")
                    source = data.get("source")
                    if source is not None and not isinstance(source, str):
                        raise RunError("invalid_source")
                    text = str(data.get("input", ""))
                    if data.get("kind") == "ask" and codex_slack.qna_origin(text):
                        run = qna.start_gui(app.runner, app.destinations, text)
                    else:
                        kwargs = {}
                        if "history_refs" in data:
                            if not isinstance(data["history_refs"], list):
                                raise RunError("invalid_selection")
                            kwargs["history_refs"] = data["history_refs"]
                        run = app.runner.start(str(data.get("kind", "")), text, session, source, **kwargs)
                    return self._json(201, run.summary())
                if url.path == "/api/recoveries":
                    row = app.store.recoveries(data.get("ref") or "")
                    text = (f"GUI에서 사용자가 로컬 복구를 확인했습니다. 복구 ID {row['id']}, 확인값 {row['ref']}. "
                            "복구 절차에 따라 해당 항목만 복구하세요. 삭제, 원격 쓰기, 다른 항목 덮어쓰기는 금지합니다.")
                    return self._json(201, app.runner.start("remove", text, title="삭제한 자료 복구").summary())
                if url.path == "/api/removal":
                    # The GUI only names the picked records; dougle-remove makes every change to the store.
                    sources, packages = app.store.removal_targets(_ids(data.get("sources", [])),
                                                                  _ids(data.get("packages", [])))
                    text, title = build_removal(str(data.get("action", "delete")), sources, packages)
                    return self._json(201, app.runner.start("remove", text, title=title).summary())
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/cancel", url.path):
                    return self._json(200, app.runner.cancel(match.group(1)).summary())
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/confirm", url.path):
                    selection = data.get("selection")
                    if isinstance(selection, dict) and "revision" not in selection:
                        raise RunError("preparation_stale", 409)
                    return self._json(201, app.runner.confirm_publish(match.group(1), selection).summary())
                # Held items of a preparation: a proposal run (changes nothing), then applying the approved ones.
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/fix", url.path):
                    run = app.runner.propose_fix(match.group(1), data.get("items"), data.get("again") is True)
                    return self._json(201, run.summary())
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/fix/apply", url.path):
                    return self._json(201, app.runner.apply_fix(match.group(1), data.get("picks")).summary())
                if url.path == "/api/slack/destinations":
                    return self._json(200, app.destinations.change(str(data.get("action", "")), data))
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/slack-compose", url.path):
                    return self._json(201, app.runner.compose_slack(match.group(1)).summary())
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/slack-send", url.path):
                    return self._json(201, app.send_to_slack(match.group(1), data))
                if url.path == "/api/approvals/auto":
                    return self._json(200, app.runner.set_auto_approve(data.get("on") is True))
                if url.path == "/api/gh/switch":
                    # A running skill keeps the account it started with; switching under it would mix two.
                    if app.runner.active() is not None:
                        raise RunError("gh_switch_runs_active", 409)
                    account.switch_gh(str(data.get("login", "")))
                    return self._json(200, app.whoami())
                if url.path == "/api/aws/login":
                    # A login already open (this screen or another) is brought to the front, not opened again.
                    command, already = account.open_aws_login()
                    return self._json(200, {"command": command, "already": already} | account.login_state)
                if url.path == "/api/slack/connect":
                    with app.runner.lock:
                        if app.runner.agent.name != "claude":
                            raise RunError("slack_sender_setup", 409)
                        already = account.open_slack_connect(app.runner.claude_path(), bool(data.get("connected")))
                    return self._json(200, {"already": already} | account.slack_state)
                if url.path == "/api/plugin/update":
                    return self._json(200, app.gui.apply(app.runner, app.port, data, app.file_token))
                raise RunError("not_found", 404)
            except (RunError, AccountError) as exc:
                self._error(exc.status, exc.code)
            except DestinationError as exc:
                self._json(exc.status, {"error": exc.code})
            except StoreError as exc:
                self._error(HTTPStatus.BAD_REQUEST, str(exc))
            except (PluginError, GuiUpdateError) as exc:
                self._json(exc.status, {"error": exc.code, "detail": exc.detail})

    return Handler


def serve(app: App, port: int = 0) -> ThreadingHTTPServer:
    httpd = ThreadingHTTPServer(("127.0.0.1", port), make_handler(app))
    httpd.daemon_threads = True
    app.port = httpd.server_address[1]
    if app.approvals:
        app.runner.approval_url = f"http://127.0.0.1:{app.port}/api/internal/approvals"
    return httpd


def url(app: App, host: str | None = None, scheme: str = "http") -> str:
    base = f"{scheme}://{host}{app.remote_path}/" if host else f"http://127.0.0.1:{app.port}/"
    return f"{base}#token={app.token}" if app.token else base


def wait_forever(httpd: ThreadingHTTPServer) -> None:
    try:
        httpd.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
