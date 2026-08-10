# UpSPA-Web: Final Local Experimental Evaluation Report

## Reproducibility and terminology

All measurements use source commit `7580597b148895ae1816561d1966ed8a2039d425`
plus the evaluation snapshot published in this repository. The deployment
is a **controlled local distributed deployment** containing three independent
SP processes, one LS, PostgreSQL, the real Chrome extension, and the real
Rust/WASM implementation. Delay experiments use **controlled network
emulation**, not a real LAN, WAN, Internet, multi-region, or production
deployment.

The authoritative configuration is `(nSP,tSP)=(3,2)`. All three SPs are
contacted. The code requires two successful TOPRF responses and two successful
write acknowledgements, but currently waits for all three requests to settle
before an SP batch returns. Raw measurements are immutable under `raw/` and
listed in `raw/SHA256SUMS`. Warmups remain in raw data and are excluded from
statistics. No outliers were removed. Except for the secondary failure sanity
test, normal latency groups use five warmups and 30 measured runs.

## Experiment 1 — End-to-end workflow latency

**Purpose.** Measure the complete extension-to-deterministic-website-success
latency, including protocol, DOM filling, form submission, and required SP
updates.

| Workflow | p50 (ms) | p95 (ms) | Mean (ms) | Success |
|---|---:|---:|---:|---:|
| Setup | 64.5 | 83.3 | 66.3 | 30/30 |
| Sign-up | 189.9 | 273.5 | 192.9 | 30/30 |
| Sign-in | 144.1 | 162.3 | 143.8 | 30/30 |
| Site-password update | 215.2 | 267.1 | 217.3 | 30/30 |
| Master-password update | 140.2 | 255.5 | 145.0 | 30/30 |

Generated files: `raw/local_primary.jsonl`, `tables/overall_workflows.csv`, and
`figures/local_latency.svg`. This is a highest-priority paper result. It is a
single-machine result and should not be generalized to Internet deployment.

## Experiment 2 — UpSPA versus local extension baseline

**Purpose.** Isolate distributed UpSPA cost while retaining the same extension,
content script, DOM handling, webpage, submission, and success detector. The
baseline is an ablation and is not security-equivalent to UpSPA.

| Workflow | UpSPA p50 (ms) | Baseline p50 (ms) | Median difference (ms) | Ratio |
|---|---:|---:|---:|---:|
| Sign-up | 189.9 | 71.4 | 118.5 | 2.66× |
| Sign-in | 144.1 | 60.5 | 83.6 | 2.38× |
| Site-password update | 215.2 | 96.7 | 118.4 | 2.22× |

All 90 measured baseline runs and the corresponding 90 UpSPA runs succeeded.
This is a highest-priority paper result and should appear with Experiment 1 in
`figures/local_latency.svg`.

## Experiment 3 — Latency decomposition

**Purpose.** Attribute end-to-end time without summing overlapping SP calls.
SP waiting is the wall-clock union of outstanding SP requests. The table uses
means so the components are mathematically additive for each flow.

| Flow | Crypto/WASM | SP waiting | DOM | LS/website | Other extension | Total |
|---|---:|---:|---:|---:|---:|---:|
| Sign-up | 4.2 | 114.7 | 3.6 | 66.0 | 4.3 | 192.9 ms |
| Sign-in | 3.4 | 74.7 | 2.5 | 60.0 | 3.1 | 143.8 ms |
| Site-password update | 3.4 | 118.6 | 3.2 | 87.0 | 5.1 | 217.3 ms |

Generated files: `derived/run_components.csv`, `derived/component_summary.csv`,
and `figures/latency_decomposition.svg`. SP communication, followed by the
LS/website path, dominates; measured browser-side cryptography is small. This
is a high-priority paper result. The LS and website are combined because the
browser-visible form navigation is one interval.

## Experiment 4 — Controlled network profiles

**Purpose.** Compare the real stack with no intentional delay, a 2 ms RTT
LAN-like profile, and a 60 ms RTT/4 ms jitter/50 Mbps WAN-like profile.
Toxiproxy 2.12.0 applies half the target latency in each direction. The LAN-like
value is 2 ms because the proxy latency attribute has millisecond resolution.

| Flow | Local p50/p95 | LAN-like p50/p95 | WAN-like p50/p95 |
|---|---:|---:|---:|
| Sign-up | 217.3 / 309.7 | 230.7 / 312.6 | 385.9 / 482.1 ms |
| Sign-in | 186.2 / 258.6 | 201.0 / 247.8 | 453.8 / 513.8 ms |
| Site-password update | 261.3 / 340.7 | 286.4 / 368.7 | 583.2 / 686.3 ms |

Every group succeeded 30/30. Generated files are `raw/network_profile_*.jsonl`
and `tables/network_profiles.csv`. This is useful but overlaps Experiment 5.
These are emulated conditions, not real WAN measurements.

## Experiment 5 — Network-latency sensitivity

**Purpose.** Measure authentication while only configured RTT changes. All
points use the same proxy path with zero jitter and no bandwidth cap.

| Configured RTT | p50 | p95 | Success |
|---:|---:|---:|---:|
| 0 ms | 148.0 | 193.9 | 30/30 |
| 10 ms | 250.2 | 316.7 | 30/30 |
| 30 ms | 328.8 | 377.9 | 30/30 |
| 60 ms | 446.7 | 521.1 | 30/30 |
| 100 ms | 631.0 | 667.1 | 30/30 |
| 150 ms | 816.0 | 914.5 | 30/30 |

Generated files: `raw/network_sensitivity_*.jsonl`,
`derived/network_sensitivity.csv`, and
`figures/authentication_network_sensitivity.svg`. This is a highest-priority
paper result. The 150 ms standard deviation is inflated by one retained
1,870.7 ms observation; p50/p95 and all raw values remain reported.

## Experiment 6 — Communication overhead

**Purpose.** Count actual application-level SP and LS messages and payload body
bytes. HTTP headers, TCP/IP framing, and TLS framing are excluded. LS response
bytes use the browser navigation entry's decoded body size.

| Flow | SP req./resp. | LS req./resp. | Sent | Received | Total | Network stages |
|---|---:|---:|---:|---:|---:|---:|
| Setup | 3 / 3 | 0 / 0 | 1,131 | 36 | 1,167 B | 1 |
| Sign-up | 7 / 7 | 1 / 1 | 1,079 | 1,642 | 2,721 B | 4 |
| Sign-in | 7 / 7 | 1 / 1 | 421 | 2,156 | 2,577 B | 4 |
| Site-password update | 10 / 10 | 1 / 1 | 969 | 2,267 | 3,236 B | 5 |
| Master-password update | 7 / 7 | 0 / 0 | 1,722 | 562 | 2,284 B | 3 |

The values are medians over 30 measured runs and retries were zero. Generated
files: `raw/communication_complete.jsonl`,
`derived/communication_summary.csv`, and `tables/communication_cost.csv`.
This is a high-priority compact paper table.

## Experiment 7 — Failure-behavior sanity test

**Purpose.** Verify completion and error behavior; this is not a resilience,
fault-tolerance, or high-availability claim. It uses one warmup and five
measured runs per reported case.

| Case | Flow coverage | p50 authentication | Result |
|---|---|---:|---|
| Normal proxy path | Authentication | 167.5 ms | 5/5 success |
| SP3 unavailable before flow | All five workflows | 152.6 ms | Every flow 5/5 success |
| SP3 delayed by 250 ms RTT | Authentication | 679.3 ms | 5/5 success |
| SP3 nonresponding | Authentication | 20,181.1 ms | 5/5 success after two 10 s waits |

The implementation can complete with two successful SPs, but `Promise.allSettled`
means a delayed or nonresponding third SP remains on the critical path. Generated
files: `raw/failure_*.jsonl` and `tables/failure_behavior.csv`. This should be a
brief correctness/failure-handling observation, not a primary figure.

## Experiment 8 — Local browser concurrency/load

**Purpose.** Exercise independent browser profiles concurrently. Each level has
five warmup operations and 30 measured authentications. Throughput includes page
navigation and the complete controlled browser workflow.

| Concurrent profiles | E2E p50/p95 | Aggregate throughput | Success |
|---:|---:|---:|---:|
| 1 | 205.8 / 265.5 ms | 0.45 ops/s | 30/30 |
| 2 | 164.6 / 217.8 ms | 0.91 ops/s | 30/30 |
| 5 | 166.2 / 210.0 ms | 2.32 ops/s | 30/30 |
| 10 | 197.8 / 256.5 ms | 4.38 ops/s | 30/30 |

Generated files: `raw/concurrency_browser_*.jsonl` and
`tables/browser_concurrency.csv`. The result shows stable moderate local load,
not Internet-scale scalability. Because only 30 operations are measured per
level and the host/browser scheduler affects results, this is secondary.

## Additional controlled compatibility evaluation

Six of seven controlled flows succeeded: registration, standard login, an
opened modal, a dynamically inserted login, framework-like controlled inputs,
and a three-password-field update. Multi-step login failed with
`FIELD_NOT_DETECTED` because the content script requires a visible username-like
field on the password step. This is a controlled-pattern matrix, not an open-web
compatibility rate. See `derived/compatibility.csv`.

## Scientific usefulness ranking for a six-page paper

1. Experiment 2 — distributed-cost ablation.
2. Experiment 1 — complete workflow latency.
3. Experiment 5 — authentication sensitivity to network delay.
4. Experiment 3 — latency decomposition.
5. Experiment 6 — communication overhead.
6. Experiment 4 — intuitive local/LAN-like/WAN-like comparison.
7. Experiment 7 — concise failure-behavior correctness finding.
8. Experiment 8 — useful implementation evidence but least central.

The main paper should prioritize Experiments 1, 2, 3, 5, and 6, use Experiment
7 as a short engineering observation, and include Experiment 8 only if space
permits. No user study was performed, so this report makes no subjective
usability claim. KeePassXC was intentionally excluded from this milestone.
