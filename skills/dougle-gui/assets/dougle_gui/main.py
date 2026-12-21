"""dougle-gui command line entry point."""

from __future__ import annotations

import argparse
import errno
import os
import signal
import sys
import threading
import webbrowser
from pathlib import Path

from . import __version__
from . import tailnet as tailscale
from .runs import DEFAULT_ALLOWED_TOOLS, Runner, drop_orca_env
from .runstore import RunStore
from .selfupdate import PACKAGE, install_folder, moved_path, prune_old_installs, running_from_plugin
from .server import App, serve, url, wait_forever
from .store import Store
from .token import TokenError, load_or_create

DEFAULT_PORT = 8765


def _prune_old_installs() -> None:
    removed = prune_old_installs(Path.home())
    if removed:
        print(f"예전 버전 설치 폴더 {len(removed)}개를 정리했습니다: {', '.join(removed)}", flush=True)


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="✦ dougle 로컬 GUI")
    p.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"포트 (기본 {DEFAULT_PORT}, 0 이면 빈 포트 자동 선택)")
    p.add_argument("--token", action="store_true", help="접속 토큰 요구 (같은 PC의 다른 프로그램 차단, 토큰은 저장해 재사용)")
    p.add_argument("--new-token", action="store_true", help="접속 토큰을 새로 만들어 이전 주소를 무효화 (--token 포함)")
    p.add_argument("--tailscale", action="store_true",
                   help="Tailscale Serve 로 이 PC의 tailnet 주소 /dougle 에서도 열기 (같은 tailnet의 내 휴대폰에서 열기, Tailscale 을 쓸 수 없으면 이 PC 에서만 열기)")
    p.add_argument("--home", type=Path, default=Path.home() / ".dougle-gui", help="GUI 설정 위치 (접속 토큰, runs/ 아래 작업 기록, Slack 보낼 곳 목록 slack-destinations.json, 매거진 Confluence 설정 magazine.json)")
    p.add_argument("--store", type=Path, default=Path.home() / ".dougle", help="지식 저장소 위치")
    p.add_argument("--claude-bin", default="claude", help="Claude CLI 이름 또는 경로")
    p.add_argument("--agent", choices=("claude", "codex"), default=None, help="GUI 작업을 실행할 에이전트 CLI")
    p.add_argument("--codex-bin", default="codex", help="Codex CLI 이름 또는 경로")
    p.add_argument("--bot-bin", default="dougle-bot", help="dougle-bot 이름 또는 경로")
    p.add_argument(
        "--allow-tool",
        action="append",
        default=[],
        metavar="RULE",
        help="스킬 실행에 추가로 허용할 Claude 도구 규칙 (예: mcp__claude_ai_Atlassian)",
    )
    p.add_argument(
        "--no-approval",
        action="store_true",
        help="허용 목록 밖 도구를 GUI에서 묻지 않고 바로 거부 (기본: 화면에서 승인 요청)",
    )
    p.add_argument("--no-browser", action="store_true", help="브라우저를 자동으로 열지 않음")
    p.add_argument("--version", action="version", version=__version__)
    return p


def cli(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    # Every child (claude, gh, dougle-bot, a self-update restart) copies os.environ, so clearing it here covers them all.
    drop_orca_env()
    file_token = os.environ.pop("DOUGLE_SLACK_FILE_USER_TOKEN", "")
    agent = (args.agent or os.environ.get("DOUGLE_GUI_AGENT", "claude")).strip().lower()
    runner = Runner(
        claude_bin=args.claude_bin,
        agent_name=agent,
        codex_bin=args.codex_bin,
        codex_workdir=args.home / "codex-workspace",
        preferences_path=args.home / "agent-settings.json",
        agent_locked=args.agent is not None or bool(os.environ.get("DOUGLE_GUI_AGENT")),
        write_dir=args.store,
        allowed_tools=tuple(dict.fromkeys([*DEFAULT_ALLOWED_TOOLS, *args.allow_tool])),
        auto_approve=not args.no_approval,
        store=RunStore(args.home / "runs"),
        plan_dir=args.home / "plans",
    )
    # Without a usable Tailscale the GUI still opens on this PC; the reason is printed after the address.
    tailnet, unavailable = None, None
    if args.tailscale:
        try:
            tailnet = tailscale.discover()
        except tailscale.TailnetError as exc:
            unavailable = str(exc)
    token = None
    if args.token or args.new_token:
        try:
            token = load_or_create(args.home, rotate=args.new_token)
        except (OSError, TokenError) as exc:
            print(f"접속 토큰을 준비하지 못했습니다: {exc}", file=sys.stderr)
            return 1
    # A GUI restarted by an older version may still point --bot-bin into that version's install folder.
    if running_from_plugin(Path.home()):
        args.bot_bin = moved_path(args.bot_bin, install_folder(PACKAGE))
    app = App(Store(args.store), runner, bot_bin=args.bot_bin, token=token, approvals=not args.no_approval,
              home=args.home, remote_hosts=tailnet.hosts if tailnet else (),
              remote_path=tailscale.PATH if tailnet else "")
    if token and file_token.startswith("xoxp-"):
        app.file_token = file_token
    try:
        httpd = serve(app, args.port)
    except OSError as exc:
        if exc.errno != errno.EADDRINUSE or args.port == 0:
            raise
        httpd = serve(app, 0)
        print(f"경고: {args.port} 포트를 이미 사용 중이라 {app.port} 포트로 열었습니다. "
              "즐겨찾기 주소를 쓰려면 기존 프로세스를 종료하거나 --port 로 지정해 주세요.", file=sys.stderr)
    https = False
    if tailnet:
        try:
            https = tailscale.serve(app.port)
            if https and tailnet.name:
                app.remote_https = tailnet.name
        except tailscale.TailnetError as exc:
            tailscale.unserve()
            tailnet, unavailable = None, str(exc)
            app.remote_hosts, app.remote_path = (), ""
    address = url(app)
    print(f"✦ dougle GUI: {address}", flush=True)
    if tailnet:
        print(f"✦ dougle GUI (Tailscale): {url(app, tailnet.name or tailnet.ip, 'https' if app.remote_https else 'http')}", flush=True)
        # gui.sh stop sends SIGTERM; end through the same path as Ctrl+C so Serve is turned off.
        signal.signal(signal.SIGTERM, _interrupt)
    elif unavailable:
        print(f"✦ dougle GUI (Tailscale 없음): {unavailable}", flush=True)
    if token:
        print("이 주소는 즐겨찾기해 두고 계속 쓸 수 있습니다. 다른 사람에게 공유하지 마세요.", flush=True)
    print("종료하려면 Ctrl+C 를 누르세요.", flush=True)
    # Running from a plugin install, remove the version folders an update left behind (not one still in use).
    threading.Thread(target=_prune_old_installs, daemon=True).start()
    if runner.agent.executable() is None:
        flag = "--claude-bin" if runner.agent.name == "claude" else "--codex-bin"
        print(f"경고: {runner.agent.name} CLI 를 찾지 못했습니다. {flag} 으로 경로를 지정해 주세요.", file=sys.stderr)
    if not args.no_browser:
        webbrowser.open(address)
    try:
        wait_forever(httpd)
    finally:
        runner.shutdown()
        if tailnet:
            tailscale.unserve()
    return 0


def _interrupt(signum, frame):
    raise KeyboardInterrupt


if __name__ == "__main__":
    raise SystemExit(cli())
