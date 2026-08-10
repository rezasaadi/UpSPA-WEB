#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const rawDir = join(root, 'benchmark', 'results', 'raw');
const configDir = join(root, 'benchmark', 'results', 'configs');
mkdirSync(configDir, { recursive: true });
const proxyLsBaseUrl = process.env.PROXY_LS_BASE_URL ?? 'http://localhost:13000';
const proxySpEndpoints = process.env.PROXY_SP_ENDPOINTS_JSON
  ? JSON.parse(process.env.PROXY_SP_ENDPOINTS_JSON)
  : [
      { id: 1, baseUrl: 'http://localhost:18081' },
      { id: 2, baseUrl: 'http://localhost:18082' },
      { id: 3, baseUrl: 'http://localhost:18083' },
    ];

const cases = [
  { id: 'network-profile-lan-2ms', file: 'network_profile_lan_2ms.jsonl', mode: 'LAN_EMULATED_RTT_2MS', rtt: 2, jitter: 0, bandwidth: 1000, flows: 'registration,authentication,site_password_update' },
  { id: 'network-profile-wan-60ms', file: 'network_profile_wan_60ms.jsonl', mode: 'WAN_EMULATED_RTT_60MS', rtt: 60, jitter: 4, bandwidth: 50, flows: 'registration,authentication,site_password_update' },
  ...[0, 10, 30, 60, 100, 150].map((rtt) => ({
    id: `network-sensitivity-${rtt}ms`, file: `network_sensitivity_${rtt}ms.jsonl`,
    mode: `EMULATED_RTT_${rtt}MS`, rtt, jitter: 0, bandwidth: 0, flows: 'authentication',
  })),
];

function execute(args, options = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: options.capture ? 'pipe' : 'inherit',
    env: { ...process.env, ...(options.env ?? {}) },
  });
  if (result.status !== 0) {
    if (options.capture) process.stderr.write(result.stderr || result.stdout || '');
    throw new Error(`command failed (${result.status}): ${args.join(' ')}`);
  }
  return result.stdout;
}

for (const item of cases) {
  const rawPath = join(rawDir, item.file);
  const expectedRows = item.flows.split(',').length * 35;
  if (existsSync(rawPath)) {
    const rows = readFileSync(rawPath, 'utf8').split(/\r?\n/).filter(Boolean).length;
    if (rows !== expectedRows) throw new Error(`partial result requires inspection: ${item.file} has ${rows}/${expectedRows} rows`);
    console.log(`SKIP complete ${item.id} (${rows} rows)`);
    continue;
  }
  console.log(`CONFIGURE ${item.id}`);
  const config = execute([
    join(root, 'benchmark', 'network', 'configure_toxiproxy.mjs'),
    `--rtt-ms=${item.rtt}`, `--jitter-ms=${item.jitter}`, `--bandwidth-mbps=${item.bandwidth}`,
  ], { capture: true });
  writeFileSync(join(configDir, `${item.id}.json`), config, 'utf8');
  console.log(`RUN ${item.id}`);
  execute([join(root, 'benchmark', 'controller', 'run_browser.mjs')], {
    env: {
      FULL_RUN: '1', WARMUP_RUNS: '5', MEASURED_RUNS: '30', FLOWS: item.flows, SYSTEMS: 'UPSPA',
      RESULT_FILE: item.file, EXPERIMENT_ID: item.id, NETWORK_MODE: item.mode,
      LS_BASE_URL: proxyLsBaseUrl,
      SP_ENDPOINTS_JSON: JSON.stringify(proxySpEndpoints),
    },
  });
  console.log(`COMPLETE ${item.id}`);
}

execute([join(root, 'benchmark', 'network', 'configure_toxiproxy.mjs'), '--rtt-ms=0'], { capture: true });
console.log('NETWORK SUITE COMPLETE; proxies reset to zero added delay');
