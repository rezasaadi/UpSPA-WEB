#!/usr/bin/env node
import { access, appendFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { extensionId as readExtensionId, launchOptions, loadChromium } from '../browser_runtime.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const extensionPath = join(root, 'packages', 'extension', 'dist');
const chromium = await loadChromium();
const levels = (process.env.CONCURRENCY_LEVELS ?? '1,2,5,10').split(',').map(Number);
const warmupOperations = Number(process.env.WARMUP_OPERATIONS ?? 5);
const measuredOperations = Number(process.env.MEASURED_OPERATIONS ?? 30);
const masterPassword = 'benchmark-master-password';
const lsBaseUrl = (process.env.LS_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const spEndpoints = process.env.SP_ENDPOINTS_JSON
  ? JSON.parse(process.env.SP_ENDPOINTS_JSON)
  : [
      { id: 1, baseUrl: 'http://localhost:8081' },
      { id: 2, baseUrl: 'http://localhost:8082' },
      { id: 3, baseUrl: 'http://localhost:8083' },
    ];
const siteUrl = `${lsBaseUrl}/benchmark/standard-login`;

async function worker(level, index, tag) {
  const profile = join(root, 'benchmark', '.profiles', `concurrency-c${level}-w${index}`);
  await rm(profile, { recursive: true, force: true });
  const context = await chromium.launchPersistentContext(profile, launchOptions({
    headless: process.env.HEADLESS !== '0',
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--disable-features=DisableLoadExtensionCommandLineSwitch',
    ],
  }));
  const extensionId = await readExtensionId(extensionPath);
  const controller = await context.newPage();
  await controller.goto(`chrome-extension://${extensionId}/src/benchmark/controller.html`);
  await controller.evaluate(async (configuredSps) => {
    await chrome.storage.local.set({
      upspa_config: {
        enabled: true, uid: 'placeholder', threshold: 2,
        sps: configuredSps,
      },
    });
  }, spEndpoints);
  const site = await context.newPage();
  const uid = `concurrency-user-${tag}-${level}-${index}`;
  const accountId = `concurrency-account-${tag}-${level}-${index}`;

  async function execute(flow, runId, warmup) {
    if (!['setup', 'master_password_update'].includes(flow)) {
      const page = flow === 'registration'
        ? `${lsBaseUrl}/benchmark/registration`
        : siteUrl;
      await site.goto(page, { waitUntil: 'domcontentloaded' });
      await site.waitForSelector('body[data-benchmark-state]');
    }
    const input = {
      experiment_id: `concurrency-browser-c${level}`,
      run_id: runId,
      trace_id: randomUUID(),
      system: 'UPSPA', flow, network_mode: 'LOCAL_CONCURRENCY',
      site: flow === 'registration' ? `${lsBaseUrl}/benchmark/registration` : siteUrl,
      warmup, uid, account_id: accountId, master_password: masterPassword,
    };
    await controller.locator('#request').fill(JSON.stringify(input));
    await controller.locator('#run').click();
    await controller.locator('#result[data-state="complete"], #result[data-state="error"]').waitFor({ timeout: 30_000 });
    const output = JSON.parse(await controller.locator('#result').textContent());
    if (output.controller_error) throw new Error(output.controller_error);
    return output;
  }

  await controller.evaluate(({ workerUid, configuredSps }) => chrome.storage.local.set({
    upspa_config: {
      enabled: true, uid: workerUid, threshold: 2,
      sps: configuredSps,
    },
  }), { workerUid: uid, configuredSps: spEndpoints });
  await execute('setup', 1, true);
  await execute('registration', 1, true);
  return { context, execute };
}

for (const level of levels) {
  if (![1, 2, 5, 10].includes(level)) throw new Error(`unsupported concurrency level: ${level}`);
  const rawPath = join(root, 'benchmark', 'results', 'raw', `concurrency_browser_c${level}.jsonl`);
  await mkdir(dirname(rawPath), { recursive: true });
  try {
    await access(rawPath);
    throw new Error(`Refusing to overwrite existing scientific result file: ${rawPath}`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const tag = Date.now().toString(36);
  await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
  console.log(`PREPARE browser concurrency=${level}`);
  const pool = [];
  try {
    for (let index = 0; index < level; index += 1) pool.push(await worker(level, index, tag));
    let warmupRemaining = warmupOperations;
    let measuredRemaining = measuredOperations;
    let globalRunId = 1;
    let batchId = 1;
    for (const phase of ['warmup', 'measured']) {
      let remaining = phase === 'warmup' ? warmupRemaining : measuredRemaining;
      while (remaining > 0) {
        const batchSize = Math.min(level, remaining);
        const batchStarted = performance.now();
        const outputs = await Promise.all(
          pool.slice(0, batchSize).map((item) => item.execute('authentication', globalRunId++, phase === 'warmup')),
        );
        const batchElapsedMs = performance.now() - batchStarted;
        for (const output of outputs) {
          output.concurrency = level;
          output.batch_id = batchId;
          output.batch_size = batchSize;
          output.batch_elapsed_ms = batchElapsedMs;
          output.batch_throughput_ops_s = batchSize / (batchElapsedMs / 1000);
          await appendFile(rawPath, `${JSON.stringify(output)}\n`, 'utf8');
          console.log(`c=${level} phase=${phase} success=${output.success} e2e_ms=${output.e2e_ms.toFixed(1)} batch_ms=${batchElapsedMs.toFixed(1)}`);
        }
        if (!outputs.every((output) => output.success)) throw new Error(`concurrency=${level} batch=${batchId} failure`);
        batchId += 1;
        remaining -= batchSize;
      }
    }
    console.log(`COMPLETE browser concurrency=${level}`);
  } finally {
    await Promise.all(pool.map((item) => item.context.close()));
  }
}
