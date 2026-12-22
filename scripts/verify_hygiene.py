#!/usr/bin/env python3
"""Repository privacy, secret, and frontend bundle-separation checks."""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

FORBIDDEN_FILENAMES = {
    "voter_data.csv",
    ".env",
    ".env.local",
    ".env.development",
    ".env.production",
    ".env.staging",
    "credentials.json",
    "secrets.json",
}
FORBIDDEN_SUFFIXES = (".pem", ".key", ".p12", ".pfx", ".jks", ".keystore", ".sqlite", ".sqlite3", ".dump")
TRACKED_DATA_SUFFIXES = (".csv", ".tsv", ".xlsx", ".xls")
VOTER_DIST_FORBIDDEN_TOKENS = ("recharts", "/analyst/login", "/results/stream", "/audit/verify")
SKIP_DIRS = {".git", "node_modules", "__pycache__", "dist", "build", ".venv", "venv"}

SECRET_PATTERNS = (
    ("private key block", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("GitHub personal access token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b")),
    ("OpenAI/API secret key", re.compile(r"\bsk-[A-Za-z0-9_-]{32,}\b")),
)


def _is_forbidden_credential_name(name: str) -> bool:
    lower = name.lower()
    if name in FORBIDDEN_FILENAMES:
        return True
    if lower.startswith(".env.") and lower != ".env.example":
        return True
    if "serviceaccount" in lower and lower.endswith(".json"):
        return True
    if "firebase-adminsdk" in lower and lower.endswith(".json"):
        return True
    if lower.endswith(FORBIDDEN_SUFFIXES):
        return True
    return False


def check_forbidden_files(root: Path, strict_csv: bool = False) -> list[str]:
    issues: list[str] = []
    for path in root.rglob("*"):
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if not path.is_file():
            continue
        rel = path.relative_to(root)
        if _is_forbidden_credential_name(path.name):
            issues.append(f"Forbidden sensitive file present: {rel}")
        elif strict_csv and path.name.lower().endswith(TRACKED_DATA_SUFFIXES):
            issues.append(f"Forbidden data file present (strict mode): {rel}")
    return issues


def check_git_tracked_files(root: Path) -> list[str]:
    """Fail if any sensitive or raw voter data file is tracked in Git."""
    if not (root / ".git").exists():
        return []

    proc = subprocess.run(
        ["git", "ls-files", "-z"],
        cwd=root,
        check=False,
        capture_output=True,
    )
    if proc.returncode != 0:
        return ["Unable to inspect tracked files via git ls-files"]

    issues: list[str] = []
    for raw in proc.stdout.split(b"\0"):
        if not raw:
            continue
        rel_str = raw.decode("utf-8", errors="ignore")
        name = Path(rel_str).name
        if _is_forbidden_credential_name(name):
            issues.append(f"Sensitive file is tracked by Git: {rel_str}")
        elif name.lower().endswith(TRACKED_DATA_SUFFIXES):
            issues.append(f"Raw data file is tracked by Git: {rel_str}")
            continue

        # Lightweight secret-marker scan on tracked text files only.
        file_path = root / rel_str
        if not file_path.is_file() or file_path.stat().st_size > 1_000_000:
            continue
        if rel_str == "scripts/verify_hygiene.py":
            continue
        text = file_path.read_text(encoding="utf-8", errors="ignore")
        for label, pattern in SECRET_PATTERNS:
            if pattern.search(text):
                issues.append(f"Possible {label} found in tracked file: {rel_str}")
    return issues


def check_voter_bundle(dist_dir: Path) -> list[str]:
    issues: list[str] = []
    if not dist_dir.exists():
        return [f"Missing voter-portal dist directory: {dist_dir}"]
    for asset in dist_dir.rglob("*.js"):
        content = asset.read_text(encoding="utf-8", errors="ignore").casefold()
        for token in VOTER_DIST_FORBIDDEN_TOKENS:
            if token in content:
                issues.append(
                    f"Voter bundle '{asset.name}' contains analyst token '{token}'"
                )
    return issues


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check-voter-dist", type=Path, default=None)
    parser.add_argument(
        "--check-git-tracked",
        action="store_true",
        help="Verify no CSV/data files, env secrets, or key markers are tracked in Git.",
    )
    parser.add_argument(
        "--strict-csv",
        action="store_true",
        help="Fail if any CSV/spreadsheet file exists anywhere in the working tree.",
    )
    args = parser.parse_args()

    root = Path(__file__).resolve().parent.parent
    issues = check_forbidden_files(root, strict_csv=bool(args.strict_csv))
    if args.check_git_tracked:
        issues.extend(check_git_tracked_files(root))
    if args.check_voter_dist is not None:
        issues.extend(check_voter_bundle(args.check_voter_dist))

    if issues:
        for issue in issues:
            print(f"FAIL: {issue}", file=sys.stderr)
        return 1

    print("OK: hygiene checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
