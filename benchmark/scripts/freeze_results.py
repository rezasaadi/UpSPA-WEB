#!/usr/bin/env python3
"""Freeze raw result files by recording and verifying their SHA-256 hashes."""

from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "benchmark/results/raw"
MANIFEST = RAW / "SHA256SUMS"


def digest(path: Path) -> str:
    checksum = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            checksum.update(block)
    return checksum.hexdigest()


def read_manifest() -> dict[str, str]:
    if not MANIFEST.exists():
        return {}
    entries: dict[str, str] = {}
    for line in MANIFEST.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        checksum, filename = line.split("  ", 1)
        entries[filename] = checksum
    return entries


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("files", nargs="*", help="raw filenames; defaults to every scientific JSONL")
    args = parser.parse_args()
    entries = read_manifest()

    for filename, expected in entries.items():
        path = RAW / filename
        if not path.exists() or digest(path) != expected:
            raise SystemExit(f"FROZEN_RESULT_CHANGED: {filename}")

    names = args.files or sorted(path.name for path in RAW.glob("*.jsonl") if "quick_check" not in path.name.lower())
    for filename in names:
        path = RAW / filename
        if not path.is_file():
            raise SystemExit(f"RESULT_NOT_FOUND: {filename}")
        actual = digest(path)
        if filename in entries and entries[filename] != actual:
            raise SystemExit(f"FROZEN_RESULT_CHANGED: {filename}")
        entries[filename] = actual

    MANIFEST.write_text(
        "".join(f"{entries[name]}  {name}\n" for name in sorted(entries)),
        encoding="utf-8",
    )
    print(f"verified={len(entries)} manifest={MANIFEST}")


if __name__ == "__main__":
    main()
