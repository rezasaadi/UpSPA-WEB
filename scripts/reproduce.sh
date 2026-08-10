#!/usr/bin/env bash
set -euo pipefail

mkdir -p benchmark/results/raw benchmark/results/configs benchmark/results/derived benchmark/results/tables benchmark/results/figures
if compgen -G 'benchmark/results/raw/*.jsonl' >/dev/null; then
  echo 'benchmark/results/raw must be empty; existing measurements are never overwritten' >&2
  exit 1
fi

node benchmark/wait_for_stack.mjs

FULL_RUN=1 WARMUP_RUNS=5 MEASURED_RUNS=30 \
  RESULT_FILE=local_primary.jsonl EXPERIMENT_ID=local-primary \
  node benchmark/controller/run_browser.mjs

COMPATIBILITY_RUN=1 RESULT_FILE=compatibility.jsonl EXPERIMENT_ID=controlled-compatibility \
  node benchmark/controller/run_browser.mjs

FULL_RUN=1 WARMUP_RUNS=5 MEASURED_RUNS=30 SYSTEMS=UPSPA \
  FLOWS=registration,authentication,site_password_update \
  RESULT_FILE=communication_complete.jsonl EXPERIMENT_ID=communication-complete \
  node benchmark/controller/run_browser.mjs

node benchmark/network/run_network_suite.mjs
node benchmark/network/run_failure_suite.mjs
node benchmark/controller/run_concurrency.mjs
python3 benchmark/scripts/freeze_results.py
python3 benchmark/analysis/analyze.py
python3 benchmark/analysis/render_latency_figure.py
python3 benchmark/analysis/render_decomposition_figure.py
python3 benchmark/analysis/render_network_figure.py
python3 benchmark/analysis/validate_results.py
python3 benchmark/scripts/capture_environment.py

echo 'All eight experiments completed in benchmark/results'
