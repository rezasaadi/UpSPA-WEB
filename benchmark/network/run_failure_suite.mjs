#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const rawDir = join(root, 'benchmark', 'results', 'raw');
const proxyLsBaseUrl = process.env.PROXY_LS_BASE_URL ?? 'http://localhost:13000';
const proxySpEndpoints = process.env.PROXY_SP_ENDPOINTS_JSON
  ? JSON.parse(process.env.PROXY_SP_ENDPOINTS_JSON)
  : [
      { id: 1, baseUrl: 'http://localhost:18081' },
      { id: 2, baseUrl: 'http://localhost:18082' },
      { id: 3, baseUrl: 'http://localhost:18083' },
    ];
const cases = [
  { id: 'failure-normal', file: 'failure_normal.jsonl', failure: 'normal', flows: 'authentication', measured: 5 },
  { id: 'failure-sp3-unavailable', file: 'failure_sp3_unavailable.jsonl', failure: 'sp3_unavailable', flows: 'setup,registration,authentication,site_password_update,master_password_update', measured: 5 },
  { id: 'failure-sp3-delayed-250ms', file: 'failure_sp3_delayed_250ms.jsonl', failure: 'sp3_delayed_250ms', flows: 'authentication', measured: 5 },
  { id: 'failure-sp3-timeout', file: 'failure_sp3_timeout.jsonl', failure: 'sp3_timeout', flows: 'authentication', measured: 5 },
];

function execute(args, env = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd: root, stdio: 'inherit', env: { ...process.env, ...env },
  });
  if (result.status !== 0) throw new Error(`command failed (${result.status}): ${args.join(' ')}`);
}

for (const item of cases) {
  const path = join(rawDir, item.file);
  const expected = item.flows.split(',').length * (item.measured + 1);
  if (existsSync(path)) {
    const rows = readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean).length;
    if (rows !== expected) throw new Error(`partial result requires inspection: ${item.file} has ${rows}/${expected} rows`);
    console.log(`SKIP complete ${item.id}`);
    continue;
  }
  execute([join(root, 'benchmark', 'network', 'configure_toxiproxy.mjs'), '--rtt-ms=0']);
  console.log(`RUN ${item.id}`);
  execute([join(root, 'benchmark', 'controller', 'run_browser.mjs')], {
    FULL_RUN: '1', WARMUP_RUNS: '1', MEASURED_RUNS: String(item.measured),
    FLOWS: item.flows, SYSTEMS: 'UPSPA', ALLOW_FAILURES: '1', FAILURE_CASE: item.failure,
    RESULT_FILE: item.file, EXPERIMENT_ID: item.id, NETWORK_MODE: item.id.toUpperCase().replaceAll('-', '_'),
    LS_BASE_URL: proxyLsBaseUrl,
    SP_ENDPOINTS_JSON: JSON.stringify(proxySpEndpoints),
  });
  console.log(`COMPLETE ${item.id}`);
}

execute([join(root, 'benchmark', 'network', 'configure_toxiproxy.mjs'), '--rtt-ms=0']);
console.log('FAILURE SUITE COMPLETE; proxies reset');
