"""Who the skills act as: the gh CLI account and the AWS caller identity.

Skills read GitHub with the active `gh` account and reach databases or clusters
with the current AWS credentials, so the sidebar shows both. Reading them runs
`gh auth status`, `gh api user` and `aws sts get-caller-identity`; switching
runs `gh auth switch` for an account already logged in to gh. The AWS login
needs a password and MFA, so it opens in a terminal window where the person
types; the GUI only watches the caller identity change.
"""

from __future__ import annotations

import configparser
import json
import os
import re
import shutil
import subprocess
import sys
import threading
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


def _aws_expiry() -> str | None:
    """When the session of the active profile ends, as saml2aws records it next to the keys.

    Only that one field is read from the credentials file.
    """
    parser = configparser.ConfigParser(interpolation=None)
    try:
        parser.read(Path(os.environ.get("AWS_SHARED_CREDENTIALS_FILE") or Path.home() / ".aws" / "credentials"))
        return parser.get(os.environ.get("AWS_PROFILE") or "default", "x_security_token_expires", fallback=None)
    except (configparser.Error, OSError):
        return None


def aws_identity() -> dict | None:
    done = _run(["aws", "sts", "get-caller-identity", "--output", "json"])
    if done is None or done.returncode != 0:
        return None
    try:
        data = json.loads(done.stdout)
    except ValueError:
        return None
    arn = str(data.get("Arn") or "")
    # arn:aws:sts::<account>:assumed-role/<role>/<session> -> <role>
    role = arn.split(":assumed-role/", 1)[1].split("/", 1)[0] if ":assumed-role/" in arn else None
    return {"account": data.get("Account"), "role": role, "profile": os.environ.get("AWS_PROFILE") or "default",
            "expires": _aws_expiry()}


def whoami() -> dict:
    return {"gh": gh_user(), "gh_accounts": gh_accounts(), "aws": aws_identity(),
            "aws_login": login_command()}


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
tell application "Terminal"
  activate
  set loginTab to do script "{command}; {_MARK}"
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
