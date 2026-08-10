# UpSPA-Web

UpSPA-Web is a reproducible browser implementation and evaluation artifact for UpSPA. It combines a Manifest V3 Chrome extension, the Rust/WASM protocol implementation, three independent online Storage Provider (SP) services, a controlled Login Server (LS), PostgreSQL, browser automation, network emulation, and the frozen measurements used in the paper evaluation.

The evaluated configuration is `(nSP, tSP) = (3, 2)`: every operation contacts all three online SPs and requires two successful responses. The repository has no popup, options page, sample application, or user-facing extension UI. The extension retains only the content script and a hidden automation controller required to measure real DOM detection, autofill, form submission, cryptography, and network activity in Chrome.

## Published results

The repository includes 19 immutable JSONL datasets containing 1,000 runs. Warmups are retained but excluded from reported statistics, and no outliers are removed.

| Experiment | Scope | Published artifact |
|---|---|---|
| 1 | End-to-end workflow latency | `local_primary.jsonl` |
| 2 | UpSPA versus local extension baseline | `local_primary.jsonl` |
| 3 | Latency decomposition | `local_primary.jsonl` |
| 4 | Local, LAN-like, and WAN-like profiles | `network_profile_*.jsonl` |
| 5 | Authentication sensitivity at 0–150 ms RTT | `network_sensitivity_*.jsonl` |
| 6 | Application-level communication overhead | `communication_complete.jsonl` |
| 7 | Unavailable, delayed, and nonresponding SP behavior | `failure_*.jsonl` |
| 8 | Browser concurrency at 1, 2, 5, and 10 profiles | `concurrency_browser_*.jsonl` |

The primary local medians are 64.5 ms for setup, 189.9 ms for sign-up, 144.1 ms for sign-in, 215.2 ms for site-password update, and 140.2 ms for master-password update. The controlled website-pattern evaluation succeeded on six of seven patterns; multi-step login failed because no visible username-like field remained on the password step.

See [the complete evaluation report](benchmark/results/REPORT.md), [raw measurements](benchmark/results/raw), [derived CSV files](benchmark/results/derived), and [figures](benchmark/results/figures). No user study was performed, so the artifact makes no subjective usability claim.

Verify the frozen files and expected run counts:

```bash
python3 benchmark/analysis/validate_results.py
```

Recompute summaries and SVG figures without changing the raw data:

```bash
python3 benchmark/analysis/analyze.py
python3 benchmark/analysis/render_latency_figure.py
python3 benchmark/analysis/render_decomposition_figure.py
python3 benchmark/analysis/render_network_figure.py
```

## Reproduce all eight experiments with Docker

Requirements are Docker Engine or Docker Desktop with Compose v2, at least 8 GB RAM, and approximately 15 GB of free storage for images and build cache. The final runtime images use about 4.2 GB, and the source repository itself is under 10 MB.

Build and run the complete experiment suite:

```bash
docker compose --profile benchmark build
docker compose --profile benchmark run --rm benchmark
```

The second command starts PostgreSQL, all three SPs, the LS, and Toxiproxy as dependencies. It then builds the real extension, launches Playwright Chromium, executes all eight experiments, validates the result schema and counts, and generates CSV summaries and SVG figures.

New output is written only to `reproduction-results/`. The published files under `benchmark/results/` are never mounted into the benchmark container and are never overwritten. The runner refuses to start if `reproduction-results/raw/` already contains JSONL files; rename that directory before another full run if the earlier reproduction must be retained.

Stop the services after the run:

```bash
docker compose --profile benchmark down
```

The complete suite has 1,000 browser runs. Runtime depends on the machine; the deliberate nonresponding-SP case alone adds about two minutes. Network profiles are controlled Toxiproxy emulations, not measurements of a production Internet deployment.

## Run selected measurements

Start the service stack:

```bash
docker compose up -d postgres sp1 sp2 sp3 ls toxiproxy
```

Build the benchmark image once:

```bash
docker compose --profile benchmark build benchmark
```

Run one suite in an empty `reproduction-results/` directory:

```bash
docker compose --profile benchmark run --rm benchmark node benchmark/network/run_network_suite.mjs
docker compose --profile benchmark run --rm benchmark node benchmark/network/run_failure_suite.mjs
docker compose --profile benchmark run --rm benchmark node benchmark/controller/run_concurrency.mjs
```

For the primary 30-run experiment:

```bash
docker compose --profile benchmark run --rm \
  -e FULL_RUN=1 \
  -e RESULT_FILE=local_primary.jsonl \
  -e EXPERIMENT_ID=local-primary \
  benchmark node benchmark/controller/run_browser.mjs
```

Each scientific output filename is write-once. Use a new result directory or a new filename for an additional run.

## Repository layout

```text
crates/                     Rust protocol and WASM bindings
packages/upspa-js/          TypeScript client and trace instrumentation
packages/extension/         UI-free Manifest V3 benchmark extension
services/storage-provider-go/  SP API and PostgreSQL persistence
services/login-server/      Controlled website-pattern server
benchmark/                  Automation, emulation, analysis, and results
docker/                     SP, LS, and browser benchmark images
compose.yml                 Complete local distributed deployment
```

## Native development

Native builds require Node.js 24, Rust 1.97.1, `wasm-pack` 0.13.1, Python 3.12, and Go 1.25.

```bash
npm ci
npm run build
npm test
cd services/storage-provider-go && go test ./...
```

The local extension baseline follows the same extension, content-script, DOM, LS, form-submission, and success-detection path, but replaces distributed UpSPA operations with local browser storage. It is an overhead ablation, not a security-equivalent password manager.

## License

See [LICENSE](LICENSE).
