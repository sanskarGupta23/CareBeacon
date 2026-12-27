#!/usr/bin/env python3
"""CareBeacon secret scanner — never prints matched values."""
import hashlib
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SKIP_DIRS = {".git", "node_modules", "dist", "build"}
TEXT_EXTS = {".ino", ".h", ".hpp", ".c", ".cpp", ".html", ".js", ".css", ".json", ".md", ".yml", ".yaml", ".py", ".sh"}

PATTERNS = [
    ("Firebase/Google API key", re.compile(r"AIza[0-9A-Za-z_-]{20,}")),
    ("Private key block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
]

# SHA-256 hashes of specific legacy values so the scanner never embeds literal secrets/identifiers.
LEGACY_UID_RE = re.compile(r"\b[A-Za-z0-9]{28}\b")
LEGACY_UID_SHA256 = {"96fd5cbc8175ecd62b635fa69ea8ce9c2af2e5690ac2d6792fc655db1d3b4286"}
RTDB_HOST_RE = re.compile(r"\b[a-z0-9-]+-default-rtdb\.[a-z0-9-]+\.firebasedatabase\.app\b")
LEGACY_RTDB_SHA256 = {"ac77a4c6fc3cb717dc1a118a05300b66b06121479503c837e2e89f6f4f5a390f"}

def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()

def main() -> int:
    findings = []
    for path in ROOT.rglob("*"):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        rel = path.relative_to(ROOT).as_posix()
        # Local untracked secrets.h is expected on developer machines; CI checks it is never committed.
        if rel == "firmware/VVM601/CareBeacon/secrets.h":
            continue
        if path.suffix.lower() not in TEXT_EXTS:
            continue
        try:
            lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
        except OSError:
            continue
        for idx, line in enumerate(lines, start=1):
            for label, pat in PATTERNS:
                if pat.search(line):
                    findings.append(f"{rel}:{idx}: {label}")
            for tok in LEGACY_UID_RE.findall(line):
                if _sha256(tok) in LEGACY_UID_SHA256:
                    findings.append(f"{rel}:{idx}: Hardcoded legacy device UID")
            for host in RTDB_HOST_RE.findall(line):
                if _sha256(host) in LEGACY_RTDB_SHA256:
                    findings.append(f"{rel}:{idx}: Hardcoded RTDB hostname")
    if findings:
        print("SECRET SCAN FAILED (matched values redacted):")
        for f in findings:
            print(f"  - {f}")
        return 1
    print("SECRET SCAN PASSED: 0 findings (local secrets.h skipped)")
    return 0

if __name__ == "__main__":
    sys.exit(main())
