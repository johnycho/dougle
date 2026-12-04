import argparse
import datetime
import json
import os
import platform
import shlex
import subprocess
import sys
import time
from dataclasses import replace
from pathlib import Path

from . import __version__
from .cards import RESEARCH_ERRORS
from .config import (
    Config,
    EngineConfig,
    SlackConfig,
    channel_id,
    load,
    private_dir,
    save,
    set_require_approval,
)
from .evidence import safe_failure_summary, safe_verification_diagnostics
from .images import IMAGE_ERRORS
from .monitor import recent_activity
from .progress import safe_profile
from .recovery import reconcile
from .runtime import apple_silicon, running, serve
from .safety import BotError
from .secrets import SERVICES, KeychainSecretStore
from .slack_gateway import BoltSlackGateway, SlackFailure
from .startup import latest_report
from .store import Store

INQUIRY_FAILURE_CODES = (
    frozenset(RESEARCH_ERRORS)
    | frozenset(IMAGE_ERRORS)
    | frozenset(
        {
            "operation_failed",
            "processing_failed",
            "engine_failed",
            "engine_budget_exceeded",
            "engine_launch_failed",
            "engine_output_too_large",
            "invalid_engine_output",
            "invalid_engine_path",
            "invalid_session",
            "session_not_found",
            "invalid_skill_trace",
            "required_skill_not_activated",
            "daily_budget_exceeded",
            "bot_stopped",
            "inquiry_cancelled",
            "channel_not_allowed",
            "invalid_sources",
            "sources_required",
            "unsafe_source_url",
            "sources_belong_in_review_field",
            "polite_language_required",
            "invalid_text",
            "sensitive_content",
            "invalid_lookup",
            "invalid_lookup_result",
            "invalid_lookup_time",
            "lookup_attribution_required",
            "lookup_time_required",
            "invalid_verification_repair",
            "invalid_memory_batch",
            "unsafe_policy_path",
            "unsafe_memory_path",
            "query_plan_changed",
            "invalid_query_plan",
            "unsafe_storage_path",
            "unsafe_storage_owner",
            "stale_job",
            "stale_draft",
            "inquiry_closed",
            "already_processing",
            "automatic_reply_failed",
            "automatic_reply_interrupted",
            "delivery_uncertain",
            "stopped_during_post",
            "card_delivery_failed",
            "empty_public_answer",
            "answer_line_too_long",
            "slack_failed",
            "slack_connection_failed",
            "incomplete_history",
            "repeated_cursor",
            "thread_history_limit",
            "file_not_found",
            "access_denied",
            "channel_not_found",
            "not_in_channel",
            "missing_scope",
            "invalid_auth",
            "token_revoked",
            "is_archived",
            "message_not_found",
            "thread_not_found",
            "invalid_blocks",
            "invalid_arguments",
            "ratelimited",
            "user_not_found",
            "cannot_dm_bot",
            "expired_trigger_id",
            "trigger_exchanged",
            "already_reacted",
            "no_reaction",
            "invalid_name",
        }
    )
)


def _inquiry_error(value):
    # BotError's syntax check is not an allowlist: arbitrary snake_case can still
    # contain private data. Persisted/provider text must never reach status verbatim.
    if value is None:
        return None
    return (
        value if isinstance(value, str) and value in INQUIRY_FAILURE_CODES else "operation_failed"
    )


def _inquiry_id(value):
    return value if type(value) is int and 0 < value < 2**63 else None


def _retry_record(value):
    try:
        data = json.loads(value)
    except (TypeError, ValueError):
        return None
    if not isinstance(data, dict) or set(data) != {"attempt", "reason", "code"}:
        return None
    if type(data["attempt"]) is not int or not 1 <= data["attempt"] <= 64:
        return None
    if not isinstance(data["reason"], str) or data["reason"] not in {
        "session", "research", "schema", "activation", "presentation"
    }:
        return None
    return {"attempt": data["attempt"], "reason": data["reason"], "code": _inquiry_error(data["code"])}


def default_home():
    return Path.home() / ".dougle-bot"


def usage_report(home, config_path, day):
    """Read-only per-inquiry provider usage; no question text or raw tool data."""
    try:
        parsed_day = datetime.date.fromisoformat(day)
        if parsed_day.isoformat() != day:
            raise ValueError
    except ValueError:
        raise BotError("invalid_usage_day") from None
    cfg = load(config_path)
    if not (cfg.home / "bot.db").exists():
        return {"day_utc": day, "inquiries": [], "known_cost_usd": 0.0,
                "total_cost_usd": 0.0, "cost_complete": True}
    store = Store(cfg.home / "bot.db", migrate=False)
    try:
        rows = store.all(
            "SELECT inquiry_id,COUNT(*) AS attempts,SUM(CASE WHEN cost_usd IS NOT NULL THEN 1 ELSE 0 END) AS cost_samples,"
            "SUM(cost_usd) AS cost_usd FROM engine_runs WHERE day=? GROUP BY inquiry_id ORDER BY inquiry_id",
            (day,),
        )
        result = []
        for row in rows:
            inquiry_id = row["inquiry_id"]
            all_run_days = store.all(
                "SELECT DISTINCT day FROM engine_runs WHERE inquiry_id IS ?", (inquiry_id,)
            )
            profiles = store.all(
                "SELECT detail FROM audit WHERE inquiry_id IS ? AND action='answer_timing' ORDER BY id",
                (inquiry_id,),
            )
            usage = {key: 0 for key in (
                "input_tokens", "output_tokens", "cache_read_input_tokens",
                "cache_creation_input_tokens",
            )}
            # Timing is recorded when an inquiry finishes, possibly after UTC midnight.
            # Its profile aggregates attempts, so multi-day inquiries cannot be split.
            complete = bool(profiles) and len(all_run_days) == 1
            reported_attempts = 0
            for item in profiles:
                profile = safe_profile(item["detail"])
                if profile is None or "usage" not in profile:
                    complete = False
                    continue
                reported_attempts += profile["attempts"]
                for key, metric in profile["usage"].items():
                    if metric["samples"] != profile["attempts"]:
                        complete = False
                    usage[key] += metric["total"] or 0
            complete = complete and reported_attempts == row["attempts"]
            has_accounting = store.one("SELECT name FROM sqlite_master WHERE name='engine_accounting'")
            uncertain_legacy = store.one(
                "SELECT id FROM engine_runs WHERE inquiry_id IS ? AND day=? AND resumed=1 "
                + ("AND id NOT IN (SELECT run_id FROM engine_accounting) " if has_accounting else "")
                + "LIMIT 1", (inquiry_id, day),
            )
            result.append({
                "inquiry_id": inquiry_id,
                "attempts": row["attempts"],
                "cost_usd": row["cost_usd"] if row["cost_samples"] == row["attempts"] and not uncertain_legacy else None,
                "usage": usage if complete else None,
            })
        known_cost = round(sum(row["cost_usd"] or 0 for row in result), 6)
        cost_complete = all(row["cost_usd"] is not None for row in result)
        return {
            "day_utc": day,
            "inquiries": result,
            "known_cost_usd": known_cost,
            "total_cost_usd": known_cost if cost_complete else None,
            "cost_complete": cost_complete,
        }
    finally:
        store.close()


def status(home, config_path):
    result = {
        "version": __version__,
        "configured": config_path.exists(),
        "running": False,
        "state": "stopped",
        "menu": ["1. 시작", "2. 상태 확인", "3. 중지", "4. 채널 추가"],
    }
    if not config_path.exists():
        result["next"] = "setup"
        return result
    cfg = load(config_path)
    home = cfg.home
    result.update(
        channels=cfg.slack.allowed_channel_ids,
        approver=cfg.slack.approver_user_id,
        reply_mode="review" if cfg.slack.require_approval else "automatic",
        max_parallel=cfg.engine.max_parallel,
        monitor_command=shlex.join(["tail", "-n", "30", "-F", str(home / "progress.log")]),
        recent_activity=recent_activity(home),
    )
    result["running"] = running(home)
    if (home / "bot.db").exists():
        store = Store(home / "bot.db", migrate=False)
        try:
            control = store.control()
            result["processing"] = store.processing_status()
            version = store.one(
                "SELECT detail FROM audit WHERE action='runtime_started' AND at>=? ORDER BY id DESC LIMIT 1",
                (control["started"],),
            )
            result["running_version"] = version["detail"] if result["running"] and version else None
            result["update_required"] = (
                result["running"] and result["running_version"] != __version__
            )
            result.update(
                state=control["desired"] if result["running"] else "stopped",
                heartbeat=control["heartbeat"],
                last_start=control["started"],
                error=control["error"],
                inquiries=store.all(
                    "SELECT status,COUNT(*) AS count FROM inquiries GROUP BY status"
                ),
                active_inquiries=[
                    {
                        "id": row["id"],
                        "status": row["status"],
                        "elapsed_seconds": max(0, int(store.clock() - row["created_at"])),
                        "channel": row["channel_id"],
                        "thread_ts": row["thread_ts"],
                    }
                    for row in store.all(
                        "SELECT i.id,i.status,i.created_at,t.channel_id,t.thread_ts FROM inquiries i JOIN threads t USING(thread_key) WHERE i.status IN ('queued','drafting','needs_lookup','awaiting_approval','posting','post_unknown') ORDER BY i.id LIMIT 50"
                    )
                ],
            )
            result["recent_timings"] = [
                {"inquiry_id": row["inquiry_id"], **profile}
                for row in store.all(
                    "SELECT inquiry_id,detail FROM audit WHERE action='answer_timing' ORDER BY id DESC LIMIT 10"
                )
                if (profile := safe_profile(row["detail"])) is not None
            ]
            result["recent_inquiry_failures"] = [
                {
                    "inquiry_id": row["id"],
                    "status": row["status"],
                    "error": _inquiry_error(row["error"]),
                }
                for row in store.all(
                    "SELECT id,status,substr(error,1,81) AS error FROM inquiries "
                    "WHERE status IN ('failed','post_unknown') OR "
                    "(status IN ('needs_lookup','awaiting_approval') AND error IS NOT NULL) "
                    "ORDER BY id DESC LIMIT 10"
                )
            ]
            result["recent_read_failures"] = [
                {"inquiry_id": _inquiry_id(row["inquiry_id"]), **summary}
                for row in store.all(
                    "SELECT inquiry_id,substr(detail,1,16384) AS detail FROM audit "
                    "WHERE action='read_verification_failed' ORDER BY id DESC LIMIT 5"
                )
                # The shared sanitizer accepts both old count-only rows and optional
                # field/reason issues, run_id and attempt. Never merge unparsed JSON.
                if (summary := safe_failure_summary(row["detail"])) is not None
            ]
            result["recent_query_failures"] = []
            for row in store.all("SELECT inquiry_id,detail FROM audit WHERE action='query_failure' ORDER BY id DESC LIMIT 10"):
                try:
                    item = json.loads(row["detail"])
                    if (isinstance(item, dict) and isinstance(item.get("reason"), str)
                        and item["reason"] in {"access_denied", "not_found", "query_error", "incomplete"}
                        and type(item.get("attempt")) is int and type(item.get("run_id")) is int):
                        result["recent_query_failures"].append({"inquiry_id": _inquiry_id(row["inquiry_id"]),
                            "reason": item["reason"], "attempt": item["attempt"], "run_id": item["run_id"]})
                except (ValueError, TypeError):
                    pass
            result["recent_retry_reasons"] = [
                {"inquiry_id": _inquiry_id(row["inquiry_id"]), **record}
                for row in store.all(
                    "SELECT inquiry_id,detail FROM audit WHERE action='answer_retry' ORDER BY id DESC LIMIT 10"
                )
                if (record := _retry_record(row["detail"])) is not None
            ]
            result["recent_verification_failures"] = []
            for row in store.all(
                "SELECT inquiry_id,detail FROM audit WHERE action='verification_record_invalid' ORDER BY id DESC LIMIT 5"
            ):
                try:
                    details = safe_verification_diagnostics(json.loads(row["detail"]))
                except (TypeError, ValueError):
                    continue
                if details:
                    result["recent_verification_failures"].append(
                        {"inquiry_id": row["inquiry_id"], "issues": details}
                    )
            result["healthy"] = (
                result["running"]
                and control["desired"] == "running"
                and not control["error"]
                and time.time() - control["heartbeat"] < 15
            )
            startup = latest_report(store)
            if startup:
                result["startup"] = startup
                if result["running"] and startup["phase"] in (
                    "slack_checking",
                    "checking",
                    "ready",
                ):
                    result.update(state="checking", healthy=False)
                elif not result["running"] and startup["phase"] not in ("connected", "bot_stopped"):
                    result.update(state="blocked", healthy=False)
        finally:
            store.close()
    return result


def doctor(config, secrets, online=False):
    checks = {
        "config": "ok",
        "macos": "ok" if platform.system() == "Darwin" else "unsupported",
        "apple_silicon": "ok" if apple_silicon() else "unsupported",
        "channels": "ok" if config.slack.allowed_channel_ids else "none",
        "engine": "missing",
        "bot_token": "missing",
        "app_token": "missing",
        "slack_connection": "not_checked",
        "skill_execution": "checked_on_start",
    }
    name = config.engine.claude_bin
    if "/" in name:
        checks["engine"] = "found" if os.access(Path(name).expanduser(), os.X_OK) else "missing"
    else:
        try:
            run = subprocess.run(
                ["/bin/zsh", "-lic", f"whence -w {name}"], capture_output=True, timeout=10
            )
            if run.returncode == 0:
                checks["engine"] = "found"
        except (OSError, subprocess.TimeoutExpired):
            pass
    for name in ("bot", "app"):
        try:
            checks[name + "_token"] = "present" if secrets.get(name) else "missing"
        except BotError as exc:
            checks[name + "_token"] = exc.code
    if online and checks["bot_token"] == "present":
        gw = BoltSlackGateway(secrets.get("bot"))
        identity = gw.identity()
        checks["workspace"] = identity["team_id"]
        if config.slack.workspace_id and identity["team_id"] != config.slack.workspace_id:
            raise BotError("wrong_workspace")
        for channel in config.slack.allowed_channel_ids:
            gw.call("conversations_history", channel=channel, limit=1)
        checks["slack_connection"] = "read_verified"
    return checks


def parser():
    p = argparse.ArgumentParser(description="✦ dougle · 로컬 Slack 봇")
    p.add_argument("--home", type=Path, default=default_home())
    p.add_argument("--config", type=Path)
    sub = p.add_subparsers(dest="command", required=True)
    for name in ("status", "start", "stop", "run", "version"):
        command = sub.add_parser(name)
        if name in ("start", "run"):
            command.add_argument("--allow-unverified-readers", action="store_true")
    usage = sub.add_parser("usage")
    usage.add_argument("--attempts", action="store_true")
    usage.add_argument("--legacy-session-totals", action="store_true")
    usage.add_argument("--day", default=datetime.datetime.now(datetime.UTC).date().isoformat())
    d = sub.add_parser("doctor")
    d.add_argument("--online", action="store_true")
    setup = sub.add_parser("setup")
    setup.add_argument("--approver", required=True)
    setup.add_argument("--channel", action="append", default=[])
    setup.add_argument("--claude", default="claude")
    add = sub.add_parser("channel-add")
    add.add_argument("channel")
    secret = sub.add_parser("secrets")
    secret.add_argument("action", choices=("guide", "set", "delete"))
    secret.add_argument("name", choices=("bot", "app"), nargs="?")
    r = sub.add_parser("reconcile")
    r.add_argument("inquiry_id", type=int)
    a = sub.add_parser("ask")
    a.add_argument("question", nargs="?")
    send = sub.add_parser("send")
    where = send.add_mutually_exclusive_group(required=True)
    where.add_argument("--channel")
    where.add_argument("--user")
    send.add_argument("--delivery-id")
    mode = sub.add_parser("reply-mode")
    mode.add_argument("mode", choices=("automatic", "review"))
    sub.add_parser("index-build")
    sub.add_parser("query-plans-check")
    graph = sub.add_parser("graph-build")
    graph.add_argument("repository")
    graph.add_argument("ref")
    graph.add_argument("--graphify", default="graphify")
    return p


def execute(args, secrets=None, *, stdin=None, slack_factory=None):
    secrets = secrets or KeychainSecretStore()
    home = args.home.expanduser().absolute()
    path = args.config or home / "config.toml"
    if args.command == "version":
        return {"version": __version__}
    if args.command == "send":
        # A reviewed one-off post; it needs the bot token, not a running runtime or config.
        from . import sender

        kind, value = sender.target(args.channel, args.user)
        text = sender.read_text(stdin if stdin is not None else sys.stdin.buffer)
        send_home = load(path).home if path.exists() else home
        return sender.send(
            send_home, secrets, kind, value, text, args.delivery_id,
            gateway_factory=slack_factory or BoltSlackGateway,
        )
    if args.command == "status":
        return status(home, path)
    if args.command == "usage":
        value = usage_report(home, path, args.day)
        if args.attempts or args.legacy_session_totals:
            from .accounting import report_runs
            cfg = load(path)
            store = Store(cfg.home / "bot.db", migrate=False) if (cfg.home / "bot.db").exists() else None
            try:
                value["runs"] = report_runs(store, args.day, legacy_session_totals=args.legacy_session_totals) if store else []
                value["corrected_estimated_total_usd"] = (
                    round(sum(r["estimated_increment_usd"] for r in value["runs"]), 12)
                    if all(r["estimated_increment_usd"] is not None for r in value["runs"]) else None
                )
                value["estimate_notice"] = "제공자 추정 비용이며 실제 청구액이 아닙니다. 과거 행은 변경하지 않습니다."
            finally:
                if store is not None:
                    store.close()
        return value
    if args.command == "secrets":
        if args.action == "guide":
            return {
                "message": "토큰을 대화창에 보내지 마세요. Mac 터미널에서 아래 명령을 실행하고 보이지 않는 입력창에 직접 입력해 주세요.",
                "commands": [
                    f"security add-generic-password -U -a dougle-bot -s {service} -w"
                    for service in SERVICES.values()
                ],
            }
        if not args.name:
            raise BotError("secret_name_required")
        if args.action == "set":
            if not sys.stdin.isatty():
                raise BotError("terminal_input_required")
            secrets.set_interactive(args.name)
        else:
            secrets.delete(args.name)
        return {"secret": args.name, "result": "ok"}
    if args.command == "setup":
        if path.exists():
            raise BotError("already_configured_use_channel_add")
        config = Config(
            SlackConfig(
                approver_user_id=args.approver,
                allowed_channel_ids=[channel_id(x) for x in args.channel],
            ),
            EngineConfig(claude_bin=args.claude, workdir=str(home / "engine")),
            home,
        ).validate()
        save(config, path)
        return {
            "configured": True,
            "next": "doctor",
            "menu": ["1. 시작", "2. 상태 확인", "3. 중지", "4. 채널 추가"],
        }
    cfg = load(path)
    if args.command == "query-plans-check":
        from .query_plans import check_plans
        return check_plans(Path.home() / ".dougle", cfg.engine.allowed_tools)
    if args.command == "index-build":
        from .claim_index import build_index
        return build_index(Path.home() / ".dougle", cfg.home / "claim-index.json")
    if args.command == "graph-build":
        from .graphify_index import GraphError, build_graph

        try:
            return build_graph(
                cfg.home,
                Path.home() / ".dougle",
                args.repository,
                args.ref,
                args.graphify,
            )
        except GraphError as exc:
            raise BotError(str(exc)) from None
    if args.command == "channel-add":
        if running(cfg.home):
            raise BotError("stop_before_channel_change")
        channel = channel_id(args.channel)
        if channel not in cfg.slack.allowed_channel_ids:
            cfg = replace(
                cfg,
                slack=replace(
                    cfg.slack, allowed_channel_ids=[*cfg.slack.allowed_channel_ids, channel]
                ),
            )
            save(cfg, path)
        return {
            "channels": cfg.slack.allowed_channel_ids,
            "next": "해당 Slack 채널에서 /invite @dougle을 실행한 뒤 doctor --online으로 확인해 주세요. 기존 키체인 토큰은 재사용합니다.",
        }
    if args.command == "reply-mode":
        if running(cfg.home):
            raise BotError("stop_before_config_change")
        updated = set_require_approval(path, args.mode == "review")
        return {
            "reply_mode": "review" if updated.slack.require_approval else "automatic",
            "next": "다음 시작부터 적용됩니다. 이미 승인 대기 중인 답변은 자동으로 게시하지 않습니다.",
        }
    if args.command == "doctor":
        return doctor(cfg, secrets, args.online)
    if args.command == "stop":
        if (cfg.home / "bot.db").exists():
            store = Store(cfg.home / "bot.db", migrate=False)
            store.stop()
            store.close()
        for _ in range(40):
            if not running(cfg.home):
                return {"state": "stopped", "missed_questions": "not_imported_on_restart"}
            time.sleep(0.25)
        return {
            "state": "stopping",
            "message": "진행 중 작업 종료를 기다리고 있습니다. 상태를 다시 확인해 주세요.",
        }
    if args.command == "run":
        serve(cfg, secrets, allow_unverified_readers=args.allow_unverified_readers)
        return {"state": "stopped"}
    if args.command == "start":
        if running(cfg.home):
            return status(cfg.home, path)
        checks = doctor(cfg, secrets, online=True)
        if (
            checks["bot_token"] != "present"
            or checks["slack_connection"] != "read_verified"
            or checks["engine"] != "found"
            or checks["app_token"] != "present"
            or checks["channels"] != "ok"
            or checks["macos"] != "ok"
            or checks["apple_silicon"] != "ok"
        ):
            return {"started": False, "checks": checks}
        private_dir(cfg.home)
        log = cfg.home / "runtime.log"
        if log.is_symlink():
            raise BotError("unsafe_log_path")
        with log.open("ab") as f:
            log.chmod(0o600)
            proc = subprocess.Popen(
                [
                    sys.executable,
                    "-m",
                    "dougle_bot.main",
                    "--config",
                    str(path),
                    "run",
                    *(["--allow-unverified-readers"] if args.allow_unverified_readers else []),
                ],
                stdin=subprocess.DEVNULL,
                stdout=f,
                stderr=f,
                start_new_session=True,
            )
        for _ in range(40):
            if proc.poll() is not None:
                current = status(cfg.home, path)
                current["started"] = False
                return current
            current = status(cfg.home, path)
            if current.get("healthy"):
                return current
            time.sleep(0.25)
        return {
            **status(cfg.home, path),
            "state": "starting",
            "message": "시작 점검 중입니다. 상태 확인에서 진행 상황을 확인해 주세요.",
        }
    if args.command == "reconcile":
        token = secrets.get("bot")
        if not token:
            raise BotError("slack_tokens_required")
        store = Store(cfg.home / "bot.db")
        try:
            return {"confirmed": reconcile(store, BoltSlackGateway(token), args.inquiry_id)}
        finally:
            store.close()
    if args.command == "ask":
        # Dry-run entry point: no implicit Slack target and no unapproved AI cost.
        return {
            "message": "봇 질문은 연결한 Slack 채널에서 @dougle로 보내 주세요. 터미널의 업무 질문은 dougle-ask 스킬을 사용해 주세요.",
            "sent": False,
        }
    raise BotError("unknown_command")


def cli():
    try:
        result = execute(parser().parse_args())
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except BotError as exc:
        failure = {"error": exc.code, "message": "설정 또는 연결 상태를 확인해 주세요."}
        if isinstance(exc, SlackFailure) and exc.needed:
            failure["needed"] = exc.needed
        print(json.dumps(failure, ensure_ascii=False))
        raise SystemExit(1) from None
    except KeyboardInterrupt:
        raise SystemExit(130) from None
    except Exception:
        print(
            json.dumps(
                {
                    "error": "operation_failed",
                    "message": "요청을 완료하지 못했습니다. 상태 확인을 실행해 주세요.",
                },
                ensure_ascii=False,
            )
        )
        raise SystemExit(1) from None


if __name__ == "__main__":
    cli()
