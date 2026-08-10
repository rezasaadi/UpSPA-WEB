#!/usr/bin/env python3
"""Audit benchmark JSONL structure, secrecy, counts, and SP contact semantics."""

from __future__ import annotations

import json
import hashlib
from collections import Counter
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "benchmark/results/raw"
REQUIRED = {
    "schema_version", "experiment_id", "run_id", "trace_id", "timestamp",
    "system", "flow", "site", "network_mode", "n_sp", "t_sp", "warmup",
    "success", "e2e_ms", "failure_reason", "events",
}
ALLOWED_EVENT_DATA = {
    "phase", "sp_id", "operation", "request_bytes", "status", "response_bytes",
    "ok", "requests", "threshold", "successes", "failures", "failure_reason",
    "failure",
}
PRIMARY_GROUPS = {
    ("UPSPA", "setup"),
    ("UPSPA", "registration"),
    ("UPSPA", "authentication"),
    ("UPSPA", "site_password_update"),
    ("UPSPA", "master_password_update"),
    ("LOCAL_BASELINE", "registration"),
    ("LOCAL_BASELINE", "authentication"),
    ("LOCAL_BASELINE", "site_password_update"),
}


def load(path: Path) -> list[dict]:
    rows = []
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        try:
            row = json.loads(line)
        except json.JSONDecodeError as error:
            raise AssertionError(f"{path.name}:{line_number}: malformed JSON") from error
        missing = REQUIRED - row.keys()
        assert not missing, f"{path.name}:{line_number}: missing {sorted(missing)}"
        assert row["schema_version"] == 1
        assert isinstance(row["run_id"], int) and row["run_id"] >= 1
        assert isinstance(row["warmup"], bool) and isinstance(row["success"], bool)
        assert isinstance(row["e2e_ms"], (int, float)) and row["e2e_ms"] >= 0
        datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
        for event in row["events"]:
            assert isinstance(event.get("name"), str)
            assert isinstance(event.get("monotonic_ms"), (int, float))
            unknown = set((event.get("data") or {}).keys()) - ALLOWED_EVENT_DATA
            assert not unknown, f"{path.name}:{line_number}: unsafe/unknown event data {sorted(unknown)}"
        rows.append(row)
    trace_ids = [row["trace_id"] for row in rows]
    assert len(trace_ids) == len(set(trace_ids)), f"{path.name}: duplicate trace_id"
    return rows


def sha256(path: Path) -> str:
    checksum = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            checksum.update(block)
    return checksum.hexdigest()


def verify_frozen() -> dict[str, str]:
    entries = {}
    for line in (RAW / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
        digest, filename = line.split("  ", 1)
        entries[filename] = digest
        assert sha256(RAW / filename) == digest, f"frozen result changed: {filename}"
    return entries


def main() -> None:
    frozen = verify_frozen()
    primary = load(RAW / "local_primary.jsonl")
    assert len(primary) == 280, f"primary rows: expected 280, got {len(primary)}"
    counts = Counter((row["system"], row["flow"], row["warmup"]) for row in primary)
    for group in PRIMARY_GROUPS:
        assert counts[group + (True,)] == 5, f"{group}: warmup count"
        assert counts[group + (False,)] == 30, f"{group}: measured count"
    assert all(row["success"] for row in primary), "primary run contains failures"
    for row in primary:
        if row["system"] != "UPSPA":
            continue
        contacts = {
            event["data"]["sp_id"] for event in row["events"]
            if event["name"] == "SP_REQUEST_START" and "sp_id" in event.get("data", {})
        }
        assert contacts == {1, 2, 3}, f"trace {row['trace_id']} contacts {sorted(contacts)}"

    compatibility = load(RAW / "compatibility.jsonl")
    assert len(compatibility) == 7, f"compatibility rows: expected 7, got {len(compatibility)}"
    expected_counts = {
        "communication_complete.jsonl": 105,
        "network_profile_lan_2ms.jsonl": 105,
        "network_profile_wan_60ms.jsonl": 105,
        **{f"network_sensitivity_{rtt}ms.jsonl": 35 for rtt in (0, 10, 30, 60, 100, 150)},
        "failure_normal.jsonl": 6,
        "failure_sp3_unavailable.jsonl": 30,
        "failure_sp3_delayed_250ms.jsonl": 6,
        "failure_sp3_timeout.jsonl": 6,
        **{f"concurrency_browser_c{level}.jsonl": 35 for level in (1, 2, 5, 10)},
    }
    for filename, expected in expected_counts.items():
        rows = load(RAW / filename)
        assert len(rows) == expected, f"{filename}: expected {expected}, got {len(rows)}"
        assert filename in frozen, f"not frozen: {filename}"
    print(
        f"primary={len(primary)} measured={sum(not row['warmup'] for row in primary)} "
        f"primary_failures={sum(not row['success'] for row in primary)} "
        f"compatibility={len(compatibility)} compatibility_successes={sum(row['success'] for row in compatibility)} "
        f"frozen_files={len(frozen)}"
    )


if __name__ == "__main__":
    main()
