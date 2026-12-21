"""Opt-in, single-destination upload of an explicitly reviewed investigation summary."""

import base64
import json
import re
import struct
from http.client import HTTPSConnection
from urllib.parse import urlencode, urlsplit


def reviewed_png(value: object) -> bytes:
    if not isinstance(value, str) or not value.startswith("data:image/png;base64,") or len(value) > 120_000:
        raise ValueError
    raw = base64.b64decode(value.split(",", 1)[1], validate=True)
    if (not raw.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + struct.pack(">II", 900, 464))
            or not raw.endswith(b"\x00\x00\x00\x00IEND\xaeB\x60\x82")):
        raise ValueError
    return raw


def _post(host: str, path: str, body: bytes, headers: dict) -> bytes:
    conn = HTTPSConnection(host, timeout=12)
    try:
        conn.request("POST", path, body, headers)
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError
        return response.read(128_000)
    finally:
        conn.close()


def upload(token: str, target: dict, png: bytes) -> str:
    """Never send the bearer to the binary upload endpoint, follow redirects, or retry a completion."""
    def call(method, fields):
        result = json.loads(_post("slack.com", "/api/files." + method, urlencode(fields).encode(), {
            "Content-Type": "application/x-www-form-urlencoded", "Authorization": "Bearer " + token,
        }))
        if not isinstance(result, dict) or result.get("ok") is not True:
            raise ValueError
        return result

    slot = call("getUploadURLExternal", {"filename": "dougle-summary.png", "length": len(png)})
    file_id = slot.get("file_id")
    url = urlsplit(str(slot.get("upload_url")))
    if (not isinstance(file_id, str) or not re.fullmatch("F[A-Z0-9]+", file_id)
            or url.scheme != "https" or url.netloc != "files.slack.com" or not url.path.startswith("/upload/")):
        raise ValueError
    _post(url.netloc, url.path + ("?" + url.query if url.query else ""), png, {"Content-Type": "application/octet-stream"})
    fields = {"files": json.dumps([{"id": file_id, "title": "Dougle"}]),
              "channel_id": target["channel"], "initial_comment": target["text"]}
    if target["thread_ts"]:
        fields["thread_ts"] = target["thread_ts"]
    files = call("completeUploadExternal", fields).get("files")
    if not isinstance(files, list) or len(files) != 1 or not isinstance(files[0], dict) or files[0].get("id") != file_id:
        raise ValueError
    return file_id
