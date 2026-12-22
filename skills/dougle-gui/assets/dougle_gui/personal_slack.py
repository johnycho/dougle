"""Validated personal Slack receipts and direct Codex MCP delivery."""

import json
import os
import re
import signal
import subprocess
import threading
from urllib.parse import parse_qs

from .agents import slack
from .slack_signature import signed


def receipt(link, target, self_only):
    if not isinstance(link, str) or link in target["text"]:
        return None
    if self_only:
        return link if re.fullmatch(r"https://marketkurly\.slack\.com/archives/D[A-Z0-9]{2,30}/p[0-9]{16}", link) else None
    match = re.fullmatch(r"https://[a-z0-9-]+\.slack\.com/archives/([CGD][A-Z0-9]{2,30})/p([0-9]{16})(?:\?([a-zA-Z0-9_.=&%-]+))?", link)
    if not match:
        return None
    channel, timestamp, query = match.groups()
    expected, thread = target["channel"], target["thread_ts"]
    if expected.startswith(("U", "W")):
        if not channel.startswith("D"):
            return None
    elif channel != expected:
        return None
    values = parse_qs(query or "", keep_blank_values=True)
    if ("thread_ts" in values and values["thread_ts"] != [thread]
            or "cid" in values and values["cid"] != [channel]
            or thread and timestamp == thread.replace(".", "")):
        return None
    return link


def deliver(run, target, *, self_only=False, cwd=None):
    if run.cancel_requested or not signed(target["text"]) or target["channel"] != target["destination"]["target"]:
        return None
    if self_only and (not target["destination"].get("self") or target["thread_ts"] or target["destination"]["type"] != "user"):
        return None
    env = {k: v for k, v in os.environ.items() if not k.startswith("ORCA_")
           and k not in ("DOUGLE_MANUAL_SLACK_COMMAND", "DOUGLE_SELF_DM_COMMAND")}
    attempted = False
    try:
        with subprocess.Popen(run.argv, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              text=True, stderr=subprocess.DEVNULL, start_new_session=True) as process:
            run.process = process

            def stop():
                if process.poll() is None:
                    try:
                        os.killpg(process.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass

            timer = threading.Timer(60, stop)
            timer.start()
            try:
                slack.rpc(process, 1, "initialize", {"clientInfo": {"name": "dougle_gui", "version": "1"},
                                                    "capabilities": {"experimentalApi": True}})
                process.stdin.write(json.dumps({"method": "initialized"}) + "\n")
                call, schema = slack.connect(process, str(cwd), slack.SEND)
                args = slack.arguments(schema, target["channel"], target["thread_ts"], text=target["text"])
                if run.cancel_requested:
                    return None
                attempted = True
                data = slack.invoke(process, call, args)
                if isinstance(data, dict):
                    link = data.get("permalink") or data.get("link") or data.get("message_link") or data.get("url")
                elif isinstance(data, str):
                    matches = list(slack.LINK.finditer(data))
                    link = matches[0].group() if len(matches) == 1 else None
                else:
                    return None
                if not run.cancel_requested:
                    return receipt(link, target, self_only)
            finally:
                timer.cancel()
                stop()
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        if not attempted and not run.cancel_requested:
            raise slack.Unavailable from None
    return None
