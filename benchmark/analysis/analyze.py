#!/usr/bin/env python3
"""Deterministically summarize UpSPA-Web JSONL results without deleting outliers."""

from __future__ import annotations

import argparse
import csv
import json
import math
import statistics
from collections import Counter, defaultdict
from pathlib import Path

REQUIRED = {
    "experiment_id", "run_id", "trace_id", "system", "flow", "site",
    "network_mode", "n_sp", "t_sp", "warmup", "success", "e2e_ms",
}


def percentile(values: list[float], q: float) -> float:
    ordered = sorted(values)
    if not ordered:
        return math.nan
    position = (len(ordered) - 1) * q
    lower = math.floor(position)
    upper = math.ceil(position)
    if lower == upper:
        return ordered[lower]
    return ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower)


def load_rows(raw_dir: Path) -> list[dict]:
    rows: list[dict] = []
    for path in sorted(raw_dir.glob("*.jsonl")):
        for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError as error:
                raise ValueError(f"{path}:{line_number}: malformed JSON: {error}") from error
            missing = REQUIRED - row.keys()
            if missing:
                raise ValueError(f"{path}:{line_number}: missing fields {sorted(missing)}")
            if not isinstance(row["success"], bool) or not isinstance(row["warmup"], bool):
                raise ValueError(f"{path}:{line_number}: success and warmup must be booleans")
            if not isinstance(row["e2e_ms"], (int, float)) or row["e2e_ms"] < 0:
                raise ValueError(f"{path}:{line_number}: invalid e2e_ms")
            rows.append(row)
    return rows


def summarize(rows: list[dict]) -> tuple[list[dict], list[dict]]:
    groups: dict[tuple, list[dict]] = defaultdict(list)
    failures: Counter[tuple] = Counter()
    for row in rows:
        if row["warmup"]:
            continue
        key = (row["experiment_id"], row["system"], row["flow"], row["site"], row["network_mode"], row["n_sp"], row["t_sp"])
        groups[key].append(row)
        if not row["success"]:
            failures[key + (row.get("failure_reason") or "UNKNOWN",)] += 1

    summary: list[dict] = []
    for key, group in sorted(groups.items()):
        successful = [float(row["e2e_ms"]) for row in group if row["success"]]
        record = dict(zip(("experiment_id", "system", "flow", "site", "network_mode", "n_sp", "t_sp"), key))
        record.update({
            "runs": len(group),
            "successes": len(successful),
            "failures": len(group) - len(successful),
            "success_rate": len(successful) / len(group) if group else math.nan,
            "p50_ms": percentile(successful, 0.50),
            "p95_ms": percentile(successful, 0.95),
            "mean_ms": statistics.fmean(successful) if successful else math.nan,
            "stddev_ms": statistics.stdev(successful) if len(successful) > 1 else 0.0 if successful else math.nan,
            "iqr_ms": percentile(successful, 0.75) - percentile(successful, 0.25) if successful else math.nan,
            "min_ms": min(successful) if successful else math.nan,
            "max_ms": max(successful) if successful else math.nan,
        })
        summary.append(record)

    failure_rows = [
        dict(zip(("experiment_id", "system", "flow", "site", "network_mode", "n_sp", "t_sp", "failure_reason"), key), count=count)
        for key, count in sorted(failures.items())
    ]
    return summary, failure_rows


def paired_duration(events: list[dict], start_name: str, end_name: str) -> float:
    """Sum non-overlapping, ordered start/end intervals with the given names."""
    starts: list[float] = []
    total = 0.0
    for event in events:
        if event.get("name") == start_name:
            starts.append(float(event["monotonic_ms"]))
        elif event.get("name") == end_name and starts:
            total += max(0.0, float(event["monotonic_ms"]) - starts.pop(0))
    return total


def sp_wait_duration(events: list[dict]) -> float:
    """Wall-clock union of intervals with at least one outstanding SP request."""
    transitions: list[tuple[float, int]] = []
    pending: dict[tuple, list[float]] = defaultdict(list)
    for event in events:
        data = event.get("data") or {}
        key = (data.get("sp_id"), data.get("operation"))
        if event.get("name") == "SP_REQUEST_START":
            started = float(event["monotonic_ms"])
            pending[key].append(started)
            transitions.append((started, 1))
        elif event.get("name") in {"SP_RESPONSE", "SP_REQUEST_FAILURE"} and pending[key]:
            pending[key].pop(0)
            transitions.append((float(event["monotonic_ms"]), -1))

    active = 0
    interval_start: float | None = None
    total = 0.0
    # Starts sort before ends at identical timestamps to preserve zero-length overlap.
    for timestamp, delta in sorted(transitions, key=lambda item: (item[0], -item[1])):
        previous = active
        active += delta
        if previous == 0 and active > 0:
            interval_start = timestamp
        elif previous > 0 and active == 0 and interval_start is not None:
            total += max(0.0, timestamp - interval_start)
            interval_start = None
    return total


def event_span(events: list[dict], start_name: str, end_name: str) -> float:
    start = next((float(event["monotonic_ms"]) for event in events if event.get("name") == start_name), None)
    end = next((float(event["monotonic_ms"]) for event in events if event.get("name") == end_name), None)
    return max(0.0, end - start) if start is not None and end is not None else 0.0


def decompose(rows: list[dict]) -> tuple[list[dict], list[dict]]:
    per_run: list[dict] = []
    for row in rows:
        if row["warmup"] or not row["success"]:
            continue
        events = row.get("events") or []
        crypto_ms = paired_duration(events, "CRYPTO_START", "CRYPTO_END")
        sp_wait_ms = sp_wait_duration(events)
        dom_ms = paired_duration(events, "DOM_START", "DOM_END")
        website_ms = event_span(events, "FORM_SUBMIT", "WEBSITE_SUCCESS")
        accounted = crypto_ms + sp_wait_ms + dom_ms + website_ms
        e2e_ms = float(row["e2e_ms"])
        request_bytes = sum(
            int((event.get("data") or {}).get("request_bytes", 0))
            for event in events if event.get("name") == "SP_REQUEST_START"
        )
        response_bytes = sum(
            int((event.get("data") or {}).get("response_bytes", 0))
            for event in events if event.get("name") == "SP_RESPONSE"
        )
        contacted = sorted({
            int((event.get("data") or {})["sp_id"])
            for event in events
            if event.get("name") == "SP_REQUEST_START" and "sp_id" in (event.get("data") or {})
        })
        per_run.append({
            "experiment_id": row["experiment_id"],
            "system": row["system"],
            "flow": row["flow"],
            "site": row["site"],
            "network_mode": row["network_mode"],
            "run_id": row["run_id"],
            "e2e_ms": e2e_ms,
            "crypto_ms": crypto_ms,
            "sp_wait_ms": sp_wait_ms,
            "dom_ms": dom_ms,
            "website_ms": website_ms,
            "extension_other_ms": max(0.0, e2e_ms - accounted),
            "request_bytes": request_bytes,
            "response_bytes": response_bytes,
            "sp_contacts": ";".join(map(str, contacted)),
        })

    grouped: dict[tuple, list[dict]] = defaultdict(list)
    for row in per_run:
        grouped[(row["experiment_id"], row["system"], row["flow"], row["site"], row["network_mode"])].append(row)
    component_summary: list[dict] = []
    metrics = ("e2e_ms", "crypto_ms", "sp_wait_ms", "dom_ms", "website_ms", "extension_other_ms")
    for key, group in sorted(grouped.items()):
        record = dict(zip(("experiment_id", "system", "flow", "site", "network_mode"), key))
        record["runs"] = len(group)
        for metric in metrics:
            values = [float(item[metric]) for item in group]
            record[f"{metric}_p50"] = percentile(values, 0.50)
            record[f"{metric}_p95"] = percentile(values, 0.95)
            record[f"{metric}_mean"] = statistics.fmean(values)
        record["request_bytes_p50"] = percentile([float(item["request_bytes"]) for item in group], 0.50)
        record["response_bytes_p50"] = percentile([float(item["response_bytes"]) for item in group], 0.50)
        component_summary.append(record)
    return per_run, component_summary


def compatibility(rows: list[dict]) -> list[dict]:
    output: list[dict] = []
    for row in rows:
        if row["experiment_id"] != "controlled-compatibility" or row["warmup"]:
            continue
        output.append({
            "pattern": Path(row["site"]).name,
            "flow": row["flow"],
            "success": row["success"],
            "failure_reason": row.get("failure_reason") or "",
        })
    return output


def communication(rows: list[dict]) -> tuple[list[dict], list[dict]]:
    per_run: list[dict] = []
    for row in rows:
        if row["warmup"] or not row["success"] or row["system"] != "UPSPA":
            continue
        events = row.get("events") or []
        sp_requests = [event for event in events if event.get("name") == "SP_REQUEST_START"]
        sp_responses = [event for event in events if event.get("name") == "SP_RESPONSE"]
        ls_requests = [event for event in events if event.get("name") == "LS_REQUEST_START"]
        ls_responses = [event for event in events if event.get("name") == "LS_RESPONSE"]
        sp_sent = sum(int((event.get("data") or {}).get("request_bytes", 0)) for event in sp_requests)
        sp_received = sum(int((event.get("data") or {}).get("response_bytes", 0)) for event in sp_responses)
        ls_sent = sum(int((event.get("data") or {}).get("request_bytes", 0)) for event in ls_requests)
        ls_received = sum(int((event.get("data") or {}).get("response_bytes", 0)) for event in ls_responses)
        sp_stages = sum(event.get("name") == "SP_BATCH_START" for event in events) + sum(
            (event.get("data") or {}).get("operation") == "get_setup" for event in sp_requests
        )
        per_run.append({
            "experiment_id": row["experiment_id"],
            "flow": row["flow"],
            "run_id": row["run_id"],
            "sp_requests": len(sp_requests),
            "sp_responses": len(sp_responses),
            "ls_requests": len(ls_requests),
            "ls_responses": len(ls_responses),
            "sp_sent_bytes": sp_sent,
            "sp_received_bytes": sp_received,
            "ls_sent_bytes": ls_sent,
            "ls_received_bytes": ls_received,
            "total_bytes": sp_sent + sp_received + ls_sent + ls_received,
            "sp_network_stages": sp_stages,
            "ls_network_stages": len(ls_requests),
            "retries": sum(event.get("name") == "SP_REQUEST_RETRY" for event in events),
        })

    grouped: dict[tuple, list[dict]] = defaultdict(list)
    for row in per_run:
        grouped[(row["experiment_id"], row["flow"])].append(row)
    summary: list[dict] = []
    metrics = (
        "sp_requests", "sp_responses", "ls_requests", "ls_responses", "sp_sent_bytes",
        "sp_received_bytes", "ls_sent_bytes", "ls_received_bytes", "total_bytes",
        "sp_network_stages", "ls_network_stages", "retries",
    )
    for key, group in sorted(grouped.items()):
        record = {"experiment_id": key[0], "flow": key[1], "runs": len(group)}
        for metric in metrics:
            record[f"{metric}_p50"] = percentile([float(item[metric]) for item in group], 0.50)
        summary.append(record)
    return per_run, summary


def network_tables(summary: list[dict]) -> tuple[list[dict], list[dict]]:
    sensitivity: list[dict] = []
    profiles: list[dict] = []
    for row in summary:
        experiment_id = row["experiment_id"]
        if experiment_id.startswith("network-sensitivity-") and row["flow"] == "authentication":
            rtt = int(experiment_id.removeprefix("network-sensitivity-").removesuffix("ms"))
            sensitivity.append({
                "configured_rtt_ms": rtt,
                "runs": row["runs"],
                "success_rate": row["success_rate"],
                "p50_ms": row["p50_ms"],
                "p95_ms": row["p95_ms"],
                "mean_ms": row["mean_ms"],
                "stddev_ms": row["stddev_ms"],
            })
        profile = {
            "communication-complete": "LOCAL",
            "network-profile-lan-2ms": "LAN_EMULATED_RTT_2MS",
            "network-profile-wan-60ms": "WAN_EMULATED_RTT_60MS",
        }.get(experiment_id)
        if profile and row["system"] == "UPSPA" and row["flow"] in {
            "registration", "authentication", "site_password_update",
        }:
            profiles.append({
                "profile": profile,
                "flow": row["flow"],
                "runs": row["runs"],
                "success_rate": row["success_rate"],
                "p50_ms": row["p50_ms"],
                "p95_ms": row["p95_ms"],
            })
    return sorted(sensitivity, key=lambda row: row["configured_rtt_ms"]), sorted(
        profiles, key=lambda row: (row["flow"], row["profile"]),
    )


def failure_table(summary: list[dict]) -> list[dict]:
    return [
        {
            "case": row["experiment_id"], "flow": row["flow"], "runs": row["runs"],
            "successes": row["successes"], "failures": row["failures"],
            "success_rate": row["success_rate"], "p50_ms": row["p50_ms"], "p95_ms": row["p95_ms"],
        }
        for row in summary if row["experiment_id"].startswith("failure-")
    ]


def concurrency_table(rows: list[dict]) -> list[dict]:
    groups: dict[int, list[dict]] = defaultdict(list)
    for row in rows:
        if row["warmup"] or not row["experiment_id"].startswith("concurrency-browser-"):
            continue
        groups[int(row["concurrency"])].append(row)
    output: list[dict] = []
    for concurrency, group in sorted(groups.items()):
        batches = {}
        for row in group:
            batches[row["batch_id"]] = (float(row["batch_elapsed_ms"]), int(row["batch_size"]))
        elapsed_ms = sum(item[0] for item in batches.values())
        completed = sum(item[1] for item in batches.values())
        successes = sum(row["success"] for row in group)
        latencies = [float(row["e2e_ms"]) for row in group if row["success"]]
        batch_throughputs = [size / (elapsed / 1000) for elapsed, size in batches.values()]
        output.append({
            "concurrency": concurrency,
            "measured_operations": len(group),
            "successes": successes,
            "failures": len(group) - successes,
            "success_rate": successes / len(group),
            "timeout_rate": sum(row.get("failure_reason") == "SP_TIMEOUT" for row in group) / len(group),
            "e2e_p50_ms": percentile(latencies, 0.50),
            "e2e_p95_ms": percentile(latencies, 0.95),
            "aggregate_throughput_ops_s": completed / (elapsed_ms / 1000),
            "batch_throughput_p50_ops_s": percentile(batch_throughputs, 0.50),
            "batch_throughput_p95_ops_s": percentile(batch_throughputs, 0.95),
        })
    return output


def write_csv(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if not rows:
        path.write_text("", encoding="utf-8")
        return
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--raw", type=Path, default=Path("benchmark/results/raw"))
    parser.add_argument("--derived", type=Path, default=Path("benchmark/results/derived"))
    args = parser.parse_args()
    rows = [
        row for row in load_rows(args.raw)
        if "quick-check" not in row["experiment_id"].lower()
    ]
    summary, failures = summarize(rows)
    components, component_summary = decompose(rows)
    compatibility_rows = compatibility(rows)
    communication_rows, communication_summary = communication(rows)
    sensitivity_rows, network_profile_rows = network_tables(summary)
    failure_rows_summary = failure_table(summary)
    concurrency_rows = concurrency_table(rows)
    write_csv(args.derived / "latency_summary.csv", summary)
    write_csv(args.derived / "failure_counts.csv", failures)
    write_csv(args.derived / "run_components.csv", components)
    write_csv(args.derived / "component_summary.csv", component_summary)
    write_csv(args.derived / "compatibility.csv", compatibility_rows)
    write_csv(args.derived / "communication_runs.csv", communication_rows)
    write_csv(args.derived / "communication_summary.csv", communication_summary)
    write_csv(args.derived / "network_sensitivity.csv", sensitivity_rows)
    write_csv(args.derived / "network_profiles.csv", network_profile_rows)
    write_csv(args.derived / "failure_behavior.csv", failure_rows_summary)
    write_csv(args.derived / "concurrency_summary.csv", concurrency_rows)
    tables = args.derived.parent / "tables"
    write_csv(tables / "overall_workflows.csv", [
        row for row in summary
        if row["experiment_id"] == "local-primary" and row["system"] == "UPSPA"
    ])
    write_csv(tables / "communication_cost.csv", [
        row for row in communication_summary
        if (row["experiment_id"] == "communication-complete" and row["flow"] in {
            "registration", "authentication", "site_password_update",
        }) or (row["experiment_id"] == "local-primary" and row["flow"] in {
            "setup", "master_password_update",
        })
    ])
    write_csv(tables / "network_profiles.csv", network_profile_rows)
    write_csv(tables / "failure_behavior.csv", failure_rows_summary)
    write_csv(tables / "browser_concurrency.csv", concurrency_rows)
    print(
        f"loaded={len(rows)} groups={len(summary)} component_groups={len(component_summary)} "
        f"failures={sum(row['count'] for row in failures)}"
    )


if __name__ == "__main__":
    main()
