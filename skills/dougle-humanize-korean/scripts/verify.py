"""Run im-not-ai's structural checks privately. Only a decision leaves the process."""
import json
import re
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

PROTECTED = re.compile(r'https?://[^\s<>]+|`[^`\n]+`|✦ dougle|[+-]?\d+(?:[.,:]\d+)*(?:%|원|건|개|ms|초|분|시간)?')


def verify(before, after):
    if not before.strip() or not after.strip() or PROTECTED.findall(before) != PROTECTED.findall(after):
        return False
    with TemporaryDirectory(prefix="dougle-edit-") as tmp:
        original, final = Path(tmp, "original.txt"), Path(tmp, "final.md")
        original.write_text(before, encoding="utf-8")
        final.write_text(after, encoding="utf-8")
        command = [sys.executable, "-I", "-B", str(Path(__file__).with_name("verify_gates.py")),
                   "--before", str(original), "--after", str(final), "--genre", "report"]
        check = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                               stderr=subprocess.PIPE, timeout=10, cwd=tmp)
        return check.returncode == 0 and not check.stderr


if __name__ == "__main__":
    try:
        payload = json.load(sys.stdin)
        ok = verify(payload["before"], payload["after"])
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
        ok = False
    print("accept" if ok else "rollback")
    sys.exit(0 if ok else 1)
