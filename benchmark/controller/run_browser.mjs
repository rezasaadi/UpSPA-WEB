#!/usr/bin/env node
import { access, mkdir, appendFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { extensionId as readExtensionId, launchOptions, loadChromium } from '../browser_runtime.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const extensionPath = join(root, 'packages', 'extension', 'dist');
const profilePath = join(root, 'benchmark', '.profiles', 'quick-check');
const fullRun = process.env.FULL_RUN === '1';
const compatibilityRun = process.env.COMPATIBILITY_RUN === '1';
const rawFile = process.env.RESULT_FILE ?? (compatibilityRun ? 'compatibility.jsonl' : fullRun ? 'local_primary.jsonl' : 'quick_check.jsonl');
const rawPath = join(root, 'benchmark', 'results', 'raw', rawFile);
const experimentId = process.env.EXPERIMENT_ID ?? (compatibilityRun ? 'controlled-compatibility' : fullRun ? 'local-primary' : 'quick-check-local');
const networkMode = process.env.NETWORK_MODE ?? 'LOCAL';
const failureCase = process.env.FAILURE_CASE ?? '';
const toxiproxyApi = process.env.TOXIPROXY_API ?? 'http://localhost:8474';
const lsBaseUrl = (process.env.LS_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const spEndpoints = process.env.SP_ENDPOINTS_JSON
  ? JSON.parse(process.env.SP_ENDPOINTS_JSON)
  : [
      { id: 1, baseUrl: 'http://localhost:8081' },
      { id: 2, baseUrl: 'http://localhost:8082' },
      { id: 3, baseUrl: 'http://localhost:8083' },
    ];
const pageUrl = (name) => `${lsBaseUrl}/benchmark/${name}`;

async function toxiproxyRequest(path, init = {}) {
  const response = await fetch(`${toxiproxyApi}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  if (!response.ok) throw new Error(`TOXIPROXY_HTTP_${response.status}`);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function resetFailureControl() {
  if (failureCase) await toxiproxyRequest('/reset', { method: 'POST', body: '{}' });
}

async function applyFailureControl() {
  if (!failureCase || failureCase === 'normal') return;
  if (failureCase === 'sp3_unavailable') {
    const proxy = await toxiproxyRequest('/proxies/sp3');
    await toxiproxyRequest('/proxies/sp3', {
      method: 'POST',
      body: JSON.stringify({ name: proxy.name, listen: proxy.listen, upstream: proxy.upstream, enabled: false }),
    });
  } else if (failureCase === 'sp3_delayed_250ms') {
    for (const stream of ['upstream', 'downstream']) {
      await toxiproxyRequest('/proxies/sp3/toxics', {
        method: 'POST',
        body: JSON.stringify({
          name: `failure_latency_${stream}`, type: 'latency', stream, toxicity: 1,
          attributes: { latency: 125, jitter: 0 },
        }),
      });
    }
  } else if (failureCase === 'sp3_timeout') {
    await toxiproxyRequest('/proxies/sp3/toxics', {
      method: 'POST',
      body: JSON.stringify({
        name: 'failure_timeout_downstream', type: 'timeout', stream: 'downstream', toxicity: 1,
        attributes: { timeout: 0 },
      }),
    });
  } else {
    throw new Error(`UNKNOWN_FAILURE_CASE: ${failureCase}`);
  }
}

async function activateFailureCase() {
  await resetFailureControl();
  await applyFailureControl();
}
const chromium = await loadChromium();

await mkdir(dirname(rawPath), { recursive: true });
await rm(profilePath, { recursive: true, force: true });
if (rawFile === 'quick_check.jsonl') {
  await rm(rawPath, { force: true });
} else {
  try {
    await access(rawPath);
    throw new Error(`Refusing to overwrite existing scientific result file: ${rawPath}`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}
console.log(`launching browser: ${process.env.CHROME_PATH ?? 'Playwright Chromium'}`);

const context = await chromium.launchPersistentContext(profilePath, launchOptions({
  headless: process.env.HEADLESS !== '0',
  ignoreDefaultArgs: ['--disable-extensions'],
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
    '--disable-features=DisableLoadExtensionCommandLineSwitch',
  ],
}));

try {
  console.log('browser launched; opening extension controller');
  const extensionId = await readExtensionId(extensionPath);
  console.log(`extension loaded: ${extensionId}`);
  const controller = await context.newPage();
  await controller.goto(`chrome-extension://${extensionId}/src/benchmark/controller.html`);
  console.log('controller opened');
  await controller.evaluate(async (configuredSps) => {
    await chrome.storage.local.set({
      upspa_config: {
        enabled: true,
        uid: 'benchmark-user',
        threshold: 2,
        sps: configuredSps,
      },
    });
  }, spEndpoints);
  const site = await context.newPage();
  console.log('configuration saved; starting quick check');

  async function run({
    flow,
    system,
    siteUrl,
    accountId,
    masterPassword,
    newMasterPassword,
    uid = 'benchmark-user',
    runId = 1,
    warmup = true,
    record = true,
    timestamp,
    prepareScenario = false,
    allowFailure = false,
  }) {
    console.log(`starting ${system} ${flow}`);
    if (!['setup', 'master_password_update'].includes(flow)) {
      await site.goto(siteUrl, { waitUntil: 'domcontentloaded' });
      await site.waitForSelector('body[data-benchmark-state]');
      if (prepareScenario) {
        const scenario = new URL(siteUrl).pathname.split('/').pop();
        if (scenario === 'modal-login') {
          await site.locator('#open-modal').click();
          await site.locator('input[type="password"]:visible').waitFor();
        } else if (scenario === 'dynamic-login') {
          await site.locator('input[type="password"]:visible').waitFor();
        } else if (scenario === 'multi-step-login') {
          await site.locator('#step-account').fill(accountId);
          await site.locator('#continue').click();
          await site.locator('input[type="password"]:visible').waitFor();
        }
      }
    }
    const input = {
      experiment_id: experimentId,
      run_id: runId,
      trace_id: randomUUID(),
      system,
      flow,
      network_mode: networkMode,
      site: siteUrl,
      warmup,
      uid,
      account_id: accountId,
      master_password: masterPassword,
      ...(newMasterPassword ? { new_master_password: newMasterPassword } : {}),
      ...(timestamp ? { timestamp } : {}),
    };
    await controller.locator('#request').fill(JSON.stringify(input));
    await controller.locator('#run').click();
    await controller.locator('#result[data-state="complete"], #result[data-state="error"]').waitFor({ timeout: 30_000 });
    const output = JSON.parse(await controller.locator('#result').textContent());
    if (output.controller_error) throw new Error(output.controller_error);
    if (record) await appendFile(rawPath, `${JSON.stringify(output)}\n`, 'utf8');
    console.log(`${system} ${flow}: success=${output.success} e2e_ms=${output.e2e_ms.toFixed(3)} failure=${output.failure_reason}`);
    if (!output.success && !allowFailure && process.env.ALLOW_FAILURES !== '1') {
      throw new Error(`${system} ${flow} failed: ${output.failure_reason}`);
    }
    return output;
  }

  const master = 'benchmark-master-password';
  if (compatibilityRun) {
    const uid = `compatibility-user-${Date.now().toString(36)}`;
    const accountId = `compatibility-account-${Date.now().toString(36)}`;
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    await run({ flow: 'setup', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId, uid, masterPassword: master, record: false });
    await run({ flow: 'registration', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId, uid, masterPassword: master, runId: 1, warmup: false });
    const loginScenarios = ['standard-login', 'modal-login', 'dynamic-login', 'multi-step-login', 'controlled-input-login'];
    for (let index = 0; index < loginScenarios.length; index += 1) {
      await run({
        flow: 'authentication', system: 'UPSPA',
        siteUrl: pageUrl(loginScenarios[index]),
        accountId, uid, masterPassword: master, runId: index + 2, warmup: false,
        prepareScenario: true, allowFailure: true,
      });
    }
    await run({
      flow: 'site_password_update', system: 'UPSPA',
      siteUrl: pageUrl('password-update'),
      accountId, uid, masterPassword: master, runId: 7, warmup: false,
    });
  } else if (!fullRun) {
    const quickCheckTag = Date.now().toString(36);
    const quickCheckUid = `upspa-quick-check-user-${quickCheckTag}`;
    const quickCheckAccount = `upspa-quick-check-${quickCheckTag}`;
    const baselineAccount = `local-quick-check-${quickCheckTag}`;
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    await run({ flow: 'setup', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId: quickCheckAccount, uid: quickCheckUid, masterPassword: master });
    await run({ flow: 'registration', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId: quickCheckAccount, uid: quickCheckUid, masterPassword: master });
    await run({ flow: 'authentication', system: 'UPSPA', siteUrl: pageUrl('standard-login'), accountId: quickCheckAccount, uid: quickCheckUid, masterPassword: master });
    await run({ flow: 'site_password_update', system: 'UPSPA', siteUrl: pageUrl('password-update'), accountId: quickCheckAccount, uid: quickCheckUid, masterPassword: master });
    await run({ flow: 'authentication', system: 'UPSPA', siteUrl: pageUrl('standard-login'), accountId: quickCheckAccount, uid: quickCheckUid, masterPassword: master });
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    await controller.evaluate(async () => chrome.storage.local.remove('upspa_benchmark_local_baseline'));
    await run({ flow: 'registration', system: 'LOCAL_BASELINE', siteUrl: pageUrl('registration'), accountId: baselineAccount, masterPassword: master });
    await run({ flow: 'authentication', system: 'LOCAL_BASELINE', siteUrl: pageUrl('standard-login'), accountId: baselineAccount, masterPassword: master });
    await run({ flow: 'site_password_update', system: 'LOCAL_BASELINE', siteUrl: pageUrl('password-update'), accountId: baselineAccount, masterPassword: master });
    await run({ flow: 'authentication', system: 'LOCAL_BASELINE', siteUrl: pageUrl('standard-login'), accountId: baselineAccount, masterPassword: master });
  } else {
    const runTag = Date.now().toString(36);
    const warmups = Number(process.env.WARMUP_RUNS ?? 5);
    const measured = Number(process.env.MEASURED_RUNS ?? 30);
    const total = warmups + measured;
    const selectedFlows = new Set((process.env.FLOWS ?? 'setup,registration,authentication,site_password_update,master_password_update').split(',').filter(Boolean));
    const selectedSystems = new Set((process.env.SYSTEMS ?? 'UPSPA,LOCAL_BASELINE').split(',').filter(Boolean));
    const iterations = async (callback) => {
      for (let index = 0; index < total; index += 1) {
        await callback(index, index < warmups);
      }
    };
    if (selectedSystems.has('UPSPA') && selectedFlows.has('setup')) {
    await activateFailureCase();
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    await iterations((index, warmup) => run({
      flow: 'setup', system: 'UPSPA', siteUrl: pageUrl('registration'),
      accountId: `setup-${runTag}-${index}`, uid: `setup-user-${runTag}-${index}`, masterPassword: master,
      runId: index + 1, warmup,
    }));
    }

    if (selectedSystems.has('UPSPA') && selectedFlows.has('registration')) {
    await resetFailureControl();
    const regUid = `registration-user-${runTag}`;
    await run({ flow: 'setup', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId: 'prerequisite', uid: regUid, masterPassword: master, record: false });
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    await applyFailureControl();
    await iterations((index, warmup) => run({
      flow: 'registration', system: 'UPSPA', siteUrl: pageUrl('registration'),
      accountId: `registration-${runTag}-${index}`, uid: regUid, masterPassword: master,
      runId: index + 1, warmup,
    }));
    }

    if (selectedSystems.has('UPSPA') && selectedFlows.has('authentication')) {
    await resetFailureControl();
    const authUid = `authentication-user-${runTag}`;
    const authAccount = `auth-account-${runTag}`;
    await run({ flow: 'setup', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId: authAccount, uid: authUid, masterPassword: master, record: false });
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    await run({ flow: 'registration', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId: authAccount, uid: authUid, masterPassword: master, record: false });
    await applyFailureControl();
    await iterations((index, warmup) => run({
      flow: 'authentication', system: 'UPSPA', siteUrl: pageUrl('standard-login'),
      accountId: authAccount, uid: authUid, masterPassword: master,
      runId: index + 1, warmup,
    }));
    }

    if (selectedSystems.has('UPSPA') && selectedFlows.has('site_password_update')) {
    await resetFailureControl();
    const updateUid = `site-update-user-${runTag}`;
    const updateAccount = `update-account-${runTag}`;
    await run({ flow: 'setup', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId: updateAccount, uid: updateUid, masterPassword: master, record: false });
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    await run({ flow: 'registration', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId: updateAccount, uid: updateUid, masterPassword: master, record: false });
    await applyFailureControl();
    await iterations((index, warmup) => run({
      flow: 'site_password_update', system: 'UPSPA', siteUrl: pageUrl('password-update'),
      accountId: updateAccount, uid: updateUid, masterPassword: master,
      runId: index + 1, warmup,
    }));
    }

    if (selectedSystems.has('UPSPA') && selectedFlows.has('master_password_update')) {
    await resetFailureControl();
    const passwordUid = `master-update-user-${runTag}`;
    let oldMaster = master;
    let newMaster = `${master}-next`;
    await run({ flow: 'setup', system: 'UPSPA', siteUrl: pageUrl('registration'), accountId: 'master-update', uid: passwordUid, masterPassword: oldMaster, record: false });
    await applyFailureControl();
    const baseTimestamp = Math.floor(Date.now() / 1000) + 10;
    await iterations(async (index, warmup) => {
      await run({
        flow: 'master_password_update', system: 'UPSPA', siteUrl: pageUrl('registration'),
        accountId: 'master-update', uid: passwordUid, masterPassword: oldMaster, newMasterPassword: newMaster,
        timestamp: baseTimestamp + index, runId: index + 1, warmup,
      });
      [oldMaster, newMaster] = [newMaster, oldMaster];
    });
    }

    if (selectedSystems.has('LOCAL_BASELINE') && selectedFlows.has('registration')) {
    await controller.evaluate(async () => chrome.storage.local.remove('upspa_benchmark_local_baseline'));
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    await iterations((index, warmup) => run({
      flow: 'registration', system: 'LOCAL_BASELINE', siteUrl: pageUrl('registration'),
      accountId: `local-registration-${runTag}-${index}`, uid: `local-registration-user-${runTag}`, masterPassword: master,
      runId: index + 1, warmup,
    }));
    }

    if (selectedSystems.has('LOCAL_BASELINE') && selectedFlows.has('authentication')) {
    await controller.evaluate(async () => chrome.storage.local.remove('upspa_benchmark_local_baseline'));
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    const localAuthAccount = `local-auth-${runTag}`;
    await run({ flow: 'registration', system: 'LOCAL_BASELINE', siteUrl: pageUrl('registration'), accountId: localAuthAccount, masterPassword: master, record: false });
    await iterations((index, warmup) => run({
      flow: 'authentication', system: 'LOCAL_BASELINE', siteUrl: pageUrl('standard-login'),
      accountId: localAuthAccount, masterPassword: master, runId: index + 1, warmup,
    }));
    }

    if (selectedSystems.has('LOCAL_BASELINE') && selectedFlows.has('site_password_update')) {
    await controller.evaluate(async () => chrome.storage.local.remove('upspa_benchmark_local_baseline'));
    await fetch(`${lsBaseUrl}/benchmark/reset`, { method: 'POST' });
    const localUpdateAccount = `local-update-${runTag}`;
    await run({ flow: 'registration', system: 'LOCAL_BASELINE', siteUrl: pageUrl('registration'), accountId: localUpdateAccount, masterPassword: master, record: false });
    await iterations((index, warmup) => run({
      flow: 'site_password_update', system: 'LOCAL_BASELINE', siteUrl: pageUrl('password-update'),
      accountId: localUpdateAccount, masterPassword: master, runId: index + 1, warmup,
    }));
    }
  }
} finally {
  await context.close();
  await resetFailureControl();
}
