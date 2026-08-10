import {
  UpspaClient,
  emitBenchmarkEvent,
  type BenchmarkFlow,
  type BenchmarkSystem,
  type BenchmarkTraceEvent,
} from 'upspa-js';
import { getConfig } from '../shared/config';
import type { ContentFillRequest, ContentFillResponse } from '../shared/messages';
import { chromeLocalBaseline } from '../shared/localBaseline';

type RunRequest = {
  experiment_id: string;
  run_id: number;
  trace_id: string;
  system: BenchmarkSystem;
  flow: BenchmarkFlow;
  network_mode: string;
  site: string;
  warmup: boolean;
  uid: string;
  account_id: string;
  master_password: string;
  new_master_password?: string;
  timestamp?: number;
};

const requestEl = document.getElementById('request') as HTMLTextAreaElement;
const resultEl = document.getElementById('result') as HTMLPreElement;

function sendToTab(tabId: number, message: ContentFillRequest): Promise<ContentFillResponse> {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response: ContentFillResponse | undefined) => {
      const error = chrome.runtime.lastError;
      if (error) return reject(new Error(error.message));
      if (!response) return reject(new Error('CONTENT_SCRIPT_NO_RESPONSE'));
      resolve(response);
    });
  });
}

async function benchmarkTab(site: string): Promise<number> {
  const tabs = await chrome.tabs.query({ url: `${new URL(site).origin}/benchmark/*` });
  const tab = tabs.find((candidate) => candidate.url === site) ?? tabs[0];
  if (tab?.id === undefined) throw new Error('BENCHMARK_TAB_NOT_FOUND');
  return tab.id;
}

function encodedFormBytes(fields: Record<string, string>): number {
  return new TextEncoder().encode(new URLSearchParams(fields).toString()).byteLength;
}

async function submitAndWait(tabId: number, expectedState: string): Promise<number> {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const form = Array.from(document.querySelectorAll<HTMLFormElement>('form')).find(
        (candidate) => !candidate.hidden,
      );
      if (!form) throw new Error('VISIBLE_FORM_NOT_FOUND');
      form.requestSubmit();
    },
  });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    try {
      const result = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => document.body?.dataset.benchmarkState ?? '',
      });
      if (result[0]?.result === expectedState) {
        const sizes = await chrome.scripting.executeScript({
          target: { tabId },
          func: () => {
            const navigation = performance.getEntriesByType('navigation').at(-1) as PerformanceNavigationTiming | undefined;
            return navigation?.decodedBodySize ?? 0;
          },
        });
        return Number(sizes[0]?.result ?? 0);
      }
    } catch {}
  }
  throw new Error('WEBSITE_SUCCESS_TIMEOUT');
}

function failureClass(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (text.includes('TIMEOUT')) return 'SP_TIMEOUT';
  if (text.includes('CONTENT_SCRIPT')) return 'DOM_CHANGED';
  if (text.includes('FIELD') || text.includes('field')) return 'FIELD_NOT_DETECTED';
  if (text.includes('threshold') || text.includes('partials')) return 'INSUFFICIENT_RESPONSES';
  if (text.includes('HTTP')) return 'SP_UNAVAILABLE';
  return 'UNKNOWN';
}

async function run(input: RunRequest) {
  const events: BenchmarkTraceEvent[] = [];
  const trace = {
    experiment_id: input.experiment_id,
    run_id: input.run_id,
    trace_id: input.trace_id,
    system: input.system,
    flow: input.flow,
    network_mode: input.network_mode,
    emit: (event: BenchmarkTraceEvent) => events.push(event),
  };
  const started = performance.now();
  emitBenchmarkEvent(trace, 'FLOW_START');
  let success = false;
  let failureReason: string | null = null;
  try {
    const cfg = await getConfig();
    const lsj = `${new URL(input.site).origin}|${input.account_id}`;
    const client = new UpspaClient({
      uid: input.uid,
      threshold: cfg.threshold,
      sps: cfg.sps,
      benchmarkTrace: trace,
    });
    const baseline = chromeLocalBaseline();

    if (input.flow === 'setup') {
      if (input.system !== 'UPSPA') throw new Error('BASELINE_SETUP_NOT_COMPARABLE');
      await client.setupAndProvision(input.master_password, cfg.threshold);
    } else if (input.flow === 'master_password_update') {
      if (input.system !== 'UPSPA') throw new Error('BASELINE_MASTER_UPDATE_NOT_COMPARABLE');
      if (!input.new_master_password) throw new Error('NEW_MASTER_PASSWORD_REQUIRED');
      await client.passwordUpdate(
        input.master_password,
        input.new_master_password,
        input.timestamp ?? Math.floor(Date.now() / 1000),
      );
    } else {
      const tabId = await benchmarkTab(input.site);
      if (input.flow === 'registration') {
        const prepared = input.system === 'UPSPA'
          ? await client.prepareRegistration(lsj, input.master_password)
          : await baseline.prepareRegistration(lsj, input.master_password);
        const passwordForLs = 'to_ls' in prepared ? prepared.to_ls.vinfo : prepared.passwordForLs;
        emitBenchmarkEvent(trace, 'DOM_START');
        const fill = await sendToTab(tabId, {
          type: 'UPSPA_FILL_REGISTER',
          payload: { accountId: input.account_id, passwordForLs },
        });
        emitBenchmarkEvent(trace, 'DOM_END');
        if (!fill.ok) throw new Error(fill.error);
        emitBenchmarkEvent(trace, 'FORM_SUBMIT');
        emitBenchmarkEvent(trace, 'LS_REQUEST_START', {
          operation: 'registration',
          request_bytes: encodedFormBytes({
            account_id: input.account_id,
            password: passwordForLs,
            password_confirm: passwordForLs,
          }),
        });
        const responseBytes = await submitAndWait(tabId, 'registration-success');
        emitBenchmarkEvent(trace, 'LS_RESPONSE', { operation: 'registration', status: 200, response_bytes: responseBytes });
        emitBenchmarkEvent(trace, 'WEBSITE_SUCCESS');
        if ('per_sp' in prepared) await client.applyRegistrationToSPs(prepared.per_sp);
        else await prepared.commit();
      } else if (input.flow === 'authentication') {
        const credential = input.system === 'UPSPA'
          ? (await client.authenticate(lsj, input.master_password)).vinfo_prime
          : (await baseline.authenticate(lsj, input.master_password)).passwordForLs;
        emitBenchmarkEvent(trace, 'DOM_START');
        const fill = await sendToTab(tabId, {
          type: 'UPSPA_FILL_LOGIN',
          payload: { accountId: input.account_id, passwordForLs: credential },
        });
        emitBenchmarkEvent(trace, 'DOM_END');
        if (!fill.ok) throw new Error(fill.error);
        emitBenchmarkEvent(trace, 'FORM_SUBMIT');
        emitBenchmarkEvent(trace, 'LS_REQUEST_START', {
          operation: 'authentication',
          request_bytes: encodedFormBytes({ account_id: input.account_id, password: credential }),
        });
        const responseBytes = await submitAndWait(tabId, 'login-success');
        emitBenchmarkEvent(trace, 'LS_RESPONSE', { operation: 'authentication', status: 200, response_bytes: responseBytes });
        emitBenchmarkEvent(trace, 'WEBSITE_SUCCESS');
      } else if (input.flow === 'site_password_update') {
        const prepared = input.system === 'UPSPA'
          ? await client.secretUpdate(lsj, input.master_password)
          : await baseline.prepareSitePasswordUpdate(lsj, input.master_password);
        emitBenchmarkEvent(trace, 'DOM_START');
        const fill = await sendToTab(tabId, {
          type: 'UPSPA_FILL_PASSWORD_CHANGE',
          payload: {
            accountId: input.account_id,
            oldPasswordForLs: 'vinfo_prime' in prepared ? prepared.vinfo_prime : prepared.oldForLs,
            newPasswordForLs: 'vinfo_new' in prepared ? prepared.vinfo_new : prepared.newForLs,
          },
        });
        emitBenchmarkEvent(trace, 'DOM_END');
        if (!fill.ok) throw new Error(fill.error);
        emitBenchmarkEvent(trace, 'FORM_SUBMIT');
        const oldForLs = 'vinfo_prime' in prepared ? prepared.vinfo_prime : prepared.oldForLs;
        const newForLs = 'vinfo_new' in prepared ? prepared.vinfo_new : prepared.newForLs;
        emitBenchmarkEvent(trace, 'LS_REQUEST_START', {
          operation: 'site_password_update',
          request_bytes: encodedFormBytes({
            account_id: input.account_id,
            old_password: oldForLs,
            new_password: newForLs,
            new_password_confirm: newForLs,
          }),
        });
        const responseBytes = await submitAndWait(tabId, 'password-update-success');
        emitBenchmarkEvent(trace, 'LS_RESPONSE', { operation: 'site_password_update', status: 200, response_bytes: responseBytes });
        emitBenchmarkEvent(trace, 'WEBSITE_SUCCESS');
        if ('cj_new' in prepared) await client.applySecretUpdateToSPs(prepared.suids, prepared.cj_new);
        else await prepared.commit();
      }
    }
    success = true;
    emitBenchmarkEvent(trace, 'FLOW_SUCCESS');
  } catch (error) {
    failureReason = failureClass(error);
    emitBenchmarkEvent(trace, 'FLOW_FAILURE', { failure_reason: failureReason });
  }
  emitBenchmarkEvent(trace, 'FLOW_END');
  return {
    schema_version: 1,
    experiment_id: input.experiment_id,
    run_id: input.run_id,
    trace_id: input.trace_id,
    timestamp: new Date().toISOString(),
    system: input.system,
    flow: input.flow,
    site: input.site,
    network_mode: input.network_mode,
    n_sp: input.system === 'UPSPA' ? 3 : 0,
    t_sp: input.system === 'UPSPA' ? 2 : 0,
    warmup: input.warmup,
    success,
    e2e_ms: performance.now() - started,
    failure_reason: failureReason,
    events,
  };
}

document.getElementById('run')?.addEventListener('click', async () => {
  resultEl.dataset.state = 'running';
  resultEl.textContent = '';
  try {
    const input = JSON.parse(requestEl.value) as RunRequest;
    const output = await run(input);
    requestEl.value = '';
    resultEl.textContent = JSON.stringify(output);
    resultEl.dataset.state = 'complete';
  } catch (error) {
    requestEl.value = '';
    resultEl.textContent = JSON.stringify({ controller_error: error instanceof Error ? error.message : String(error) });
    resultEl.dataset.state = 'error';
  }
});
