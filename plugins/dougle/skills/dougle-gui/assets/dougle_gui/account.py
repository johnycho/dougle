"""Who the skills act as: the gh CLI account and the AWS caller identity.

Skills read GitHub with the active `gh` account and reach databases or clusters
with the current AWS credentials, so the sidebar shows both. Reading them runs
`gh auth status` and `gh api user`, and reads a saml2aws session from the
credentials file or else runs `aws sts get-caller-identity`; switching
runs `gh auth switch` for an account already logged in to gh. The AWS login
needs a password and MFA, so it opens in a terminal window where the person
types; the GUI only watches the caller identity change.
"""

from __future__ import annotations

import configparser
import datetime
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

TIMEOUT = 15
LOGIN_WAIT_SECONDS = 600
_LOGIN_NAME = re.compile(r"^[A-Za-z0-9-]{1,39}$")
# Printed after the login as `__dougle_gui_login_<exit code>`. The typed command spells it through printf
# arguments, so the echoed command line in the tab history never contains the marker itself.
_DONE = "__dougle_gui_login_"
_MARK = "code=$?; printf '__dougle_gui_%s_%s\\\\n' login $code; [ $code -eq 0 ] && exit"


class AccountError(Exception):
    def __init__(self, code: str, status: int = 400):
        super().__init__(code)
        self.code = code
        self.status = status


def _run(args: list[str], timeout: float = TIMEOUT) -> subprocess.CompletedProcess | None:
    binary = shutil.which(args[0])
    if binary is None:
        return None
    try:
        return subprocess.run([binary, *args[1:]], stdin=subprocess.DEVNULL, capture_output=True, text=True,
                              timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        return None


def gh_user() -> str | None:
    done = _run(["gh", "api", "user", "--jq", ".login"])
    if done is None or done.returncode != 0:
        return None
    return done.stdout.strip() or None


def gh_accounts() -> list[str]:
    """github.com accounts logged in to the gh CLI, in gh's order."""
    done = _run(["gh", "auth", "status", "--json", "hosts"])
    if done is None or done.returncode != 0:
        return []
    try:
        hosts = (json.loads(done.stdout or "{}") or {}).get("hosts") or {}
    except ValueError:
        return []
    return [str(a.get("login")) for a in hosts.get("github.com") or []
            if isinstance(a, dict) and a.get("login") and a.get("state") == "success"]


def switch_gh(login: str) -> None:
    if not _LOGIN_NAME.match(login or "") or login not in gh_accounts():
        raise AccountError("gh_account_unknown")
    done = _run(["gh", "auth", "switch", "--hostname", "github.com", "--user", login])
    if done is None or done.returncode != 0:
        raise AccountError("gh_switch_failed", 502)


def _saml2aws_session() -> tuple[str | None, str | None]:
    """The principal ARN and session end that saml2aws records next to the keys of the active profile.

    Only these two fields are read from the credentials file.
    """
    parser = configparser.ConfigParser(interpolation=None)
    profile = os.environ.get("AWS_PROFILE") or "default"
    try:
        parser.read(Path(os.environ.get("AWS_SHARED_CREDENTIALS_FILE") or Path.home() / ".aws" / "credentials"))
        return (parser.get(profile, "x_principal_arn", fallback=None),
                parser.get(profile, "x_security_token_expires", fallback=None))
    except (configparser.Error, OSError):
        return None, None


def _identity(account: str | None, arn: str, expires: str | None) -> dict:
    # arn:aws:sts::<account>:assumed-role/<role>/<session> -> <role>
    role = arn.split(":assumed-role/", 1)[1].split("/", 1)[0] if ":assumed-role/" in arn else None
    return {"account": account, "role": role, "profile": os.environ.get("AWS_PROFILE") or "default",
            "expires": expires}


def aws_identity() -> dict | None:
    """The caller identity of the active profile.

    A saml2aws session is read from the credentials file, which takes no network call and changes the moment a
    login in any terminal rewrites the file; a session past its recorded end counts as logged out. Other
    credentials are checked with `aws sts get-caller-identity`, which takes seconds.
    """
    arn, expires = _saml2aws_session()
    if arn and expires:
        try:
            end = datetime.datetime.fromisoformat(expires)
        except ValueError:
            end = None
        if end is not None and end.tzinfo is not None:
            if end <= datetime.datetime.now(datetime.UTC):
                return None
            account = arn.split(":")[4] if arn.count(":") >= 5 else None
            return _identity(account, arn, expires)
    done = _run(["aws", "sts", "get-caller-identity", "--output", "json"])
    if done is None or done.returncode != 0:
        return None
    try:
        data = json.loads(done.stdout)
    except ValueError:
        return None
    return _identity(data.get("Account"), str(data.get("Arn") or ""), expires)


def whoami(claude: str | None = None) -> dict:
    # The checks are independent and each waits on a CLI, so they run side by side.
    from .bot import slack_connector

    with ThreadPoolExecutor(max_workers=4) as pool:
        gh, accounts, aws = pool.submit(gh_user), pool.submit(gh_accounts), pool.submit(aws_identity)
        slack = pool.submit(slack_connector, claude)
        return {"gh": gh.result(), "gh_accounts": accounts.result(), "aws": aws.result(),
                "aws_login": login_command(), "slack": slack.result()}


# Last Slack connect window: "running", then "ok" (connected and closed), "closed" (the person quit claude) or "error".
slack_state = {"connect": None}
_SLACK_HINT = "Slack 연결: /mcp 를 입력하고 Slack 을 골라 연결(또는 다시 인증)해 주세요. 연결되면 이 창은 자동으로 닫힙니다."


def _applescript_text(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"')


def _slack_script(claude: str, connected_before: bool) -> str:
    # The tab runs claude, where /mcp signs the connector in through the browser. The connector's status is checked
    # every 2 seconds; once it has been seen not connected and then turns connected, the processes on the tab's tty
    # are ended and the window closes. Switching accounts clears the sign-in first, so that case closes the moment
    # the new sign-in completes, too.
    quoted = shlex.quote(claude)
    command = _applescript_text(f"printf '%s\\n\\n' {shlex.quote(_SLACK_HINT)}; {quoted}; exit")
    check = _applescript_text(f"{quoted} mcp get {shlex.quote('claude.ai Slack')} 2>/dev/null || true")
    armed = "false" if connected_before else "true"
    return f'''
set previousApp to ""
try
  tell application "System Events" to set previousApp to bundle identifier of first application process whose frontmost is true
end try
set terminalWasRunning to application "Terminal" is running
tell application "Terminal"
  activate
  -- Terminal opens a window of its own when it launches; the command goes there instead of a second window.
  if terminalWasRunning then
    set connectTab to do script "{command}"
  else
    set tries to 0
    repeat while (count of windows) = 0 and tries < 50
      delay 0.1
      set tries to tries + 1
    end repeat
    set connectTab to do script "{command}" in window 1
  end if
  set connectWindow to id of (first window whose tabs contains connectTab)
  set tabTty to tty of connectTab
  set outcome to "closed"
  set armed to {armed}
  set waited to 0
  repeat while waited < {LOGIN_WAIT_SECONDS}
    delay 2
    set waited to waited + 2
    if not (busy of connectTab) then exit repeat
    if (do shell script "{check}") contains "Connected" then
      if armed then
        set outcome to "ok"
        do shell script "pkill -TERM -t " & quoted form of (text 6 thru -1 of tabTty) & " || true"
        delay 1
        exit repeat
      end if
    else
      set armed to true
    end if
  end repeat
  try
    close (window id connectWindow) saving no
  end try
  if previousApp is not "" then do shell script "open -b " & quoted form of previousApp
  return outcome
end tell
'''


def _wait_slack(script: str) -> None:
    try:
        done = subprocess.run(["osascript", "-e", script], capture_output=True, text=True,
                              timeout=LOGIN_WAIT_SECONDS + 60)
        out = done.stdout.strip()
        slack_state["connect"] = out if done.returncode == 0 and out in ("ok", "closed") else "error"
    except (OSError, subprocess.TimeoutExpired):
        slack_state["connect"] = "error"


def open_slack_connect(claude: str | None, connected_before: bool) -> None:
    """Open the Claude CLI in a Terminal window, where `/mcp` connects, re-authenticates or switches the Slack account.

    The sign-in is the CLI's own browser flow; the window closes by itself once the connector is connected.
    """
    if not claude:
        raise AccountError("claude_not_found", 503)
    if sys.platform != "darwin" or shutil.which("osascript") is None:
        raise AccountError("slack_connect_unsupported_os", 503)
    slack_state["connect"] = "running"
    threading.Thread(target=_wait_slack, args=(_slack_script(claude, connected_before),), daemon=True).start()


def login_command() -> str | None:
    """saml2aws when it is installed (it records the session end), otherwise AWS SSO."""
    if shutil.which("saml2aws"):
        return "saml2aws login --force"
    if shutil.which("aws"):
        return "aws sso login"
    return None


# Last login attempt: "running", then "ok" (window closed), "kept" (left open after a failure) or "error".
login_state = {"login": None}


def _script(command: str) -> str:
    # The tab is polled until its command finishes; the exit code is read back from the marker
    # the command echoes, since a finished shell looks the same either way.
    return f'''
set previousApp to ""
try
  tell application "System Events" to set previousApp to bundle identifier of first application process whose frontmost is true
end try
set terminalWasRunning to application "Terminal" is running
tell application "Terminal"
  activate
  -- Terminal opens a window of its own when it launches; the command goes there instead of a second window.
  if terminalWasRunning then
    set loginTab to do script "{command}; {_MARK}"
  else
    set tries to 0
    repeat while (count of windows) = 0 and tries < 50
      delay 0.1
      set tries to tries + 1
    end repeat
    set loginTab to do script "{command}; {_MARK}" in window 1
  end if
  set loginWindow to id of (first window whose tabs contains loginTab)
  set waited to 0
  repeat while waited < {LOGIN_WAIT_SECONDS}
    delay 1
    set waited to waited + 1
    if (history of loginTab) contains "{_DONE}" then exit repeat
  end repeat
  if (history of loginTab) contains "{_DONE}0" then
    delay 1
    try
      close (window id loginWindow) saving no
    end try
    -- macOS refuses `activate` from a background script, so bring the app back through LaunchServices.
    if previousApp is not "" then do shell script "open -b " & quoted form of previousApp
    return "ok"
  end if
  return "kept"
end tell
'''


def _wait_login(script: str) -> None:
    try:
        done = subprocess.run(["osascript", "-e", script], capture_output=True, text=True,
                              timeout=LOGIN_WAIT_SECONDS + 60)
        out = done.stdout.strip()
        login_state["login"] = out if done.returncode == 0 and out in ("ok", "kept") else "error"
    except (OSError, subprocess.TimeoutExpired):
        login_state["login"] = "error"


def open_aws_login() -> str:
    """Open the login in a Terminal window; the command is fixed, so nothing from the request reaches the shell."""
    command = login_command()
    if command is None:
        raise AccountError("aws_cli_not_found", 503)
    if sys.platform != "darwin" or shutil.which("osascript") is None:
        raise AccountError("aws_login_unsupported_os", 503)
    login_state["login"] = "running"
    threading.Thread(target=_wait_login, args=(_script(command),), daemon=True).start()
    return command
