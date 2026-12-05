"""Opening the GUI from the user's own phone through Tailscale Serve.

The GUI keeps listening on 127.0.0.1 only. Tailscale Serve answers on this PC's
tailnet name under /dougle, over HTTPS with the tailnet's certificate when the
tailnet allows it and over HTTP at port 80 (inside the tailnet, never the LAN or
the internet), and forwards to it. The address and the machine name come from `tailscale status --json`.
"""

from __future__ import annotations

import ipaddress
import json
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

TIMEOUT = 5
# The macOS app ships its CLI inside the bundle and may not put it on PATH.
CANDIDATES = ("tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale")
# Tailscale hands out addresses from the shared CGNAT range only.
TAILNET = ipaddress.ip_network("100.64.0.0/10")
# The GUI's place on this PC's tailnet address (http://my-pc/dougle/), leaving the rest of the address free.
PATH = "/dougle"


class TailnetError(Exception):
    pass


@dataclass(frozen=True)
class Tailnet:
    ip: str
    name: str | None

    @property
    def hosts(self) -> tuple[str, ...]:
        # MagicDNS also answers to the bare machine name (http://my-pc/) on the user's devices.
        return (self.ip, self.name, self.name.split(".")[0]) if self.name else (self.ip,)


def binary() -> str | None:
    for candidate in CANDIDATES:
        if "/" in candidate:
            if Path(candidate).is_file():
                return candidate
        elif found := shutil.which(candidate):
            return found
    return None


def parse(status: dict) -> Tailnet:
    if status.get("BackendState") != "Running":
        raise TailnetError("tailscale_not_running")
    me = status.get("Self") or {}
    ip = next((a for a in me.get("TailscaleIPs") or [] if _tailnet_v4(a)), None)
    if ip is None:
        raise TailnetError("tailscale_no_address")
    name = str(me.get("DNSName") or "").rstrip(".").lower() or None
    return Tailnet(ip, name)


def _tailnet_v4(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return ip.version == 4 and ip in TAILNET


def _run(args: list[str], error: str) -> subprocess.CompletedProcess:
    path = binary()
    if path is None:
        raise TailnetError("tailscale_missing")
    try:
        return subprocess.run([path, *args], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=TIMEOUT)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise TailnetError(error) from exc


def serve(port: int) -> bool:
    """Turns Serve on and says whether HTTPS is on too.

    HTTP needs nothing from the tailnet. HTTPS needs the tailnet's HTTPS
    certificates turned on; without them `tailscale serve` waits for the user
    to turn them on in a browser, so it is given up after the timeout.
    """
    target = f"http://127.0.0.1:{port}"
    done = _run(["serve", "--bg", "--http=80", f"--set-path={PATH}", target], "tailscale_serve_failed")
    if done.returncode != 0:
        raise TailnetError("tailscale_serve_failed")
    try:
        return _run(["serve", "--bg", "--https=443", f"--set-path={PATH}", target], "tailscale_serve_failed").returncode == 0
    except TailnetError:
        return False


def unserve() -> None:
    for listener in ("--http=80", "--https=443"):
        try:
            _run(["serve", listener, f"--set-path={PATH}", "off"], "tailscale_serve_failed")
        except TailnetError:
            pass


def discover() -> Tailnet:
    done = _run(["status", "--json"], "tailscale_status_failed")
    try:
        status = json.loads(done.stdout or "{}")
    except json.JSONDecodeError as exc:
        raise TailnetError("tailscale_status_failed") from exc
    return parse(status if isinstance(status, dict) else {})
