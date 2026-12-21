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
from urllib.parse import parse_qs, unquote, urlparse

from . import __version__, account, bot, qna, slack_image
from .account import AccountError
from .bot import BotError, bot_status
from .destinations import Destinations
from .magazine import ISSUE_CSP, MAX_QUERY, Magazine, MagazineError
from .plugin import Plugin, PluginError
from .remote import Remote, RemoteError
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
        raise BotError("invalid_thread_link")
    channel, seconds, micros, query = match.groups()
    parent = (parse_qs(query or "").get("thread_ts") or [""])[0]
    if parent and not re.fullmatch(r"\d{10}\.\d{6}", parent):
        raise BotError("invalid_thread_link")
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
        bot_bin: str = "dougle-bot",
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
        self.bot_bin = bot_bin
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
        self.destinations = Destinations(home)
        # One bot action at a time (a double-clicked start must not start twice), one send per run.
        self.bot_lock = threading.Lock()
        self.last_doctor: dict | None = None

    def hosts(self) -> set[str]:
        return {f"127.0.0.1:{self.port}", f"localhost:{self.port}", *self.remote_hosts}

    def origins(self) -> set[str]:
        # Serve answers the tailnet names over HTTPS as well as HTTP.
        return {f"http://{host}" for host in self.hosts()} | {f"https://{host}" for host in self.remote_hosts}

    # ---- Slack bot actions, each one `dougle-bot` subcommand -------------------
    def bot_call(self, args: list[str], timeout: float, stdin: str | None = None) -> dict:
        return bot.run(self.bot_bin, args, timeout=timeout, stdin=stdin)

    def bot_action(self, name: str, data: dict) -> dict:
        if not self.bot_lock.acquire(blocking=False):
            raise BotError("bot_busy", 409)
        try:
            return self._bot_action(name, data)
        finally:
            self.bot_lock.release()

    def _running(self) -> bool:
        return bool(self.bot_call(["status"], bot.STATUS_TIMEOUT).get("running"))

    def _stop(self) -> dict:
        result = self.bot_call(["stop"], bot.TIMEOUTS["stop"])
        if result.get("state") != "stopped":
            raise BotError("bot_still_stopping", 409)
        return result

    def _bot_action(self, name: str, data: dict) -> dict:
        if name == "start":
            args = ["start"] + (["--allow-unverified-readers"] if data.get("allow_unverified") is True else [])
            return {"result": self.bot_call(args, bot.TIMEOUTS["start"])}
        if name == "stop":
            return {"result": self._stop()}
        if name == "doctor":
            online = data.get("online") is True
            checks = bot.doctor_checks(self.bot_call(["doctor"] + (["--online"] if online else []),
                                                     bot.TIMEOUTS["doctor_online" if online else "doctor"]))
            self.last_doctor = {"checks": checks, "online": online, "at": time.time()}
            return self.last_doctor
        if name == "setup":
            return {"result": self.bot_call(bot.setup_args(data.get("approver"), data.get("channels"),
                                                           data.get("claude")), bot.TIMEOUTS["setup"])}
        if name in ("channel", "reply-mode"):
            if name == "channel":
                args = ["channel-add", bot.channel_id(data.get("channel"))]
            else:
                if data.get("mode") not in ("automatic", "review"):
                    raise BotError("invalid_reply_mode")
                args = ["reply-mode", data["mode"]]
            stopped = False
            if self._running():
                # The bot reads its channels and reply mode when it starts; the person decides whether to stop it.
                if data.get("stop_first") is not True:
                    raise BotError("stop_before_channel_change" if name == "channel" else "stop_before_config_change",
                                   409)
                self._stop()
                stopped = True
            result = self.bot_call(args, bot.TIMEOUTS["channel-add" if name == "channel" else "reply-mode"])
            return {"result": result, "stopped": stopped}
        raise BotError("not_found", 404)

    def send_to_slack(self, run_id: str, data: dict) -> dict:
        """Send reviewed text from an ask run to saved destinations and, optionally, a thread, through the person's
        Slack connector in a separate run. Each target's outcome is recorded on the ask run when the run
        ends: a sent message with its link, or an uncertain one that is never retried by itself."""
        run = self.runner.runs.get(run_id)
        if run is None:
            raise RunError("run_not_found", 404)
        if run.kind != "ask" or run.phase in ("compose", "send") or run.status != "done" or not run.result:
            raise BotError("send_not_available", 409)
        text = data.get("text")
        if not isinstance(text, str) or not text.strip():
            raise BotError("empty_message")
        ids = data.get("destinations") or []
        if not isinstance(ids, list) or len(ids) > 50 or not all(isinstance(i, str) for i in ids):
            raise BotError("invalid_destination")
        targets = []
        for dest_id in dict.fromkeys(ids):
            d = self.destinations.get(dest_id)
            targets.append({"destination": {k: d[k] for k in ("id", "name", "type", "target")}, "channel": d["target"],
                            "thread_ts": None, "text": text})
        if data.get("thread_link"):
            channel, thread_ts = thread_target(data.get("thread_link"))
            thread_text = data.get("thread_text") if isinstance(data.get("thread_text"), str) else text
            targets.append({"destination": {"id": f"thread-{channel}-{thread_ts}", "name": "스레드 답글",
                                            "type": "thread", "target": channel},
                            "channel": channel, "thread_ts": thread_ts, "text": thread_text.strip() or text})
        if not targets:
            raise BotError("send_target_required")
        for i, target in enumerate(targets):
            target["key"] = f"t{i + 1}"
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
            return self.runner.send_summary_image(run, target, self.file_token, png, data.get("resend") is True).summary()
        return self.runner.send_slack(run_id, targets, resend=data.get("resend") is True).summary()

    def claude(self) -> dict:
        return self.cli_status("claude")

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
        return self.cli_status(name) | {"model": model}

    def agent_settings(self, preferences: dict) -> dict:
        name = preferences["agent"]
        return preferences | {"agent_status": self.agent_status(name, preferences["models"].get(name))}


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
            except BotError as exc:
                self._json(exc.status, {"error": exc.code, **exc.extra})

        def _get(self, path: str, query: dict):
            store = app.store
            if path == "/api/config":
                agent, model = app.runner.agent_selection()
                return self._json(200, {
                    "version": __version__,
                    "store": str(store.root),
                    "agent": agent,
                    "agent_status": app.agent_status(agent, model),
                    "claude": app.runner.claude_path(),
                    "allowed_tools": list(app.runner.allowed_tools),
                    "default_tools": app.runner.allowed_tools == DEFAULT_ALLOWED_TOOLS,
                    "approvals": app.approvals,
                    "auto_approve": app.runner.auto_approve,
                })
            if path == "/api/whoami":
                return self._json(200, account.whoami(app.runner.claude_path()) | {"claude": app.claude()})
            if path == "/api/agent-settings":
                return self._json(200, app.agent_settings(app.runner.agent_preferences()))
            if path == "/api/aws/login":
                return self._json(200, account.login_state)
            if path == "/api/slack/connect":
                return self._json(200, account.slack_state)
            if path == "/api/plugin":
                return self._json(200, app.plugin.state(fresh=(query.get("fresh") or [""])[0] == "1")
                                  | app.gui.state())
            if path == "/api/overview":
                return self._json(200, store.overview())
            if path == "/api/index":
                return self._json(200, {"text": store.index_text()})
            if path == "/api/topics":
                return self._json(200, [_topic_json(t, False) for t in store.topics()])
            if match := re.fullmatch(r"/api/topics/" + _KEY, path):
                topic = store.topic(unquote(match.group(1)))
                return self._json(200, _topic_json(topic, True) | {"text": topic.text})
            if path == "/api/sources":
                return self._json(200, store.sources())
            if match := re.fullmatch(r"/api/sources/" + _KEY, path):
                return self._json(200, store.source(unquote(match.group(1))))
            if path == "/api/search":
                return self._json(200, store.search((query.get("q") or [""])[0][:200]))
            if path == "/api/removal":
                sources = _ids((query.get("sources") or [""])[0], query=True)
                packages = _ids((query.get("packages") or [""])[0], query=True)
                if not sources and not packages:
                    raise RunError("empty_selection")
                return self._json(200, store.removal_preview(sources, packages))
            if path == "/api/remote/packages":
                return self._json(200, app.remote.packages((query.get("repo") or [""])[0][:300], app.store.bindings()))
            if path == "/api/bot":
                return self._json(200, {"bot": bot_status(app.bot_bin), "schedules": store.schedules(),
                                        "doctor": app.last_doctor})
            if path == "/api/slack/connector":
                return self._json(200, {"state": bot.slack_connector(app.runner.claude_path())})
            if path == "/api/bot/secrets-guide":
                return self._json(200, bot.secrets_guide(app.bot_bin))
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
                        if index >= len(run.events) and not run.closed:
                            run.cond.wait(SSE_IDLE_SECONDS)
                        pending = run.events[index:]
                        finished = run.closed
                        snapshot = run.view if show_view else None
                    for event in pending:
                        index += 1
                        if event["kind"] == "view":
                            if not snapshot:
                                continue
                            event = event | {"scene": snapshot}
                            snapshot = None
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
            if not self._host_ok():
                return self._error(HTTPStatus.FORBIDDEN, "invalid_host")
            origin = self.headers.get("Origin")
            if origin and origin.lower() not in app.origins():
                return self._error(HTTPStatus.FORBIDDEN, "invalid_origin")
            url = urlparse(self.path)
            # Tailscale Serve connects from 127.0.0.1 too, so the internal calls are told apart by the name they use.
            if url.path.startswith("/api/internal/") and self.headers.get("Host") != f"127.0.0.1:{app.port}":
                return self._error(HTTPStatus.NOT_FOUND, "not_found")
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
                if url.path == "/api/qna":
                    # Serve also connects over loopback. Only a direct local client may trigger automatic delivery.
                    if (self.client_address[0] != "127.0.0.1"
                            or self.headers.get_all("Host") != [f"127.0.0.1:{app.port}"]
                            or any(k.lower().startswith(("x-forwarded-", "tailscale-", "sec-fetch-"))
                                   or k.lower() in ("origin", "referer", "forwarded", "via", "x-real-ip")
                                   for k in self.headers)):
                        raise RunError("local_only", 403)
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
                    run = app.runner.start(str(data.get("kind", "")), str(data.get("input", "")), session, source)
                    return self._json(201, run.summary())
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
                    return self._json(201, app.runner.confirm_publish(match.group(1), selection).summary())
                # Held items of a preparation: a proposal run (changes nothing), then applying the approved ones.
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/fix", url.path):
                    run = app.runner.propose_fix(match.group(1), data.get("items"), data.get("again") is True)
                    return self._json(201, run.summary())
                if match := re.fullmatch(r"/api/runs/([0-9a-f]{12})/fix/apply", url.path):
                    return self._json(201, app.runner.apply_fix(match.group(1), data.get("picks")).summary())
                if match := re.fullmatch(r"/api/bot/(start|stop|doctor|setup|channel|reply-mode)", url.path):
                    return self._json(200, app.bot_action(match.group(1), data))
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
                    return self._json(200, account.whoami(app.runner.claude_path()) | {"claude": app.claude()})
                if url.path == "/api/aws/login":
                    # A login already open (this screen or another) is brought to the front, not opened again.
                    command, already = account.open_aws_login()
                    return self._json(200, {"command": command, "already": already} | account.login_state)
                if url.path == "/api/slack/connect":
                    already = account.open_slack_connect(app.runner.claude_path(), bool(data.get("connected")))
                    return self._json(200, {"already": already} | account.slack_state)
                if url.path == "/api/plugin/update":
                    if app.runner.active() is not None:
                        raise RunError("plugin_update_runs_active", 409)
                    output = app.plugin.update()
                    state = app.plugin.state(fresh=True) | app.gui.state() | {"output": output}
                    # The GUI runs from the install folder, so it restarts onto the new one right away.
                    if state["restart_needed"]:
                        app.gui.schedule_restart(app.port)
                        state["restarting"] = True
                    return self._json(200, state)
                if url.path == "/api/gui/restart":
                    # The restart would cut a running skill off and lose its progress stream.
                    if app.runner.active() is not None:
                        raise GuiUpdateError("gui_update_runs_active")
                    app.gui.schedule_restart(app.port)
                    return self._json(200, {"restarting": True})
                raise RunError("not_found", 404)
            except (RunError, AccountError) as exc:
                self._error(exc.status, exc.code)
            except BotError as exc:
                self._json(exc.status, {"error": exc.code, **exc.extra})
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
