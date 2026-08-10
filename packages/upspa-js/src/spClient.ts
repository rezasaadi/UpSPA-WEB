import type { CtBlobB64, SetupSpPayload, StorageProviderDescriptor, ToprfPartial } from './types.js';
import { utf8ToBase64Url } from './base64url.js';
import { emitBenchmarkEvent, type BenchmarkTraceContext } from './benchmark.js';
export interface StorageProviderClient {
  readonly id: number;
  readonly baseUrl: string;
  health(): Promise<void>;
  setup(payload: SetupSpPayload): Promise<void>;
  getSetup(uid: string): Promise<{ sig_pk_b64: string; cid: CtBlobB64 }>;
  toprfEval(uid: string, blinded_b64: string): Promise<ToprfPartial>;
  createRecord(suid_b64: string, cj: CtBlobB64): Promise<void>;
  getRecord(suid_b64: string): Promise<CtBlobB64>;
  updateRecord(suid_b64: string, cj: CtBlobB64): Promise<void>;
  passwordUpdate(req: {
    uid: string;
    sp_id: number;
    timestamp: number;
    sig_b64: string;
    cid_new: CtBlobB64;
    k_i_new_b64: string;
  }): Promise<void>;
}
async function fetchJson<T>(
  url: string,
  init: RequestInit,
  timeoutMs = 10_000,
  benchmark?: { trace: BenchmarkTraceContext; spId: number; operation: string },
): Promise<T> {
  const controller = new AbortController();
  const to = setTimeout(() => controller.abort(), timeoutMs);
  const requestBody = typeof init.body === 'string' ? init.body : '';
  const common = benchmark ? { sp_id: benchmark.spId, operation: benchmark.operation } : undefined;
  emitBenchmarkEvent(benchmark?.trace, 'SP_REQUEST_START', {
    ...(common ?? {}),
    request_bytes: new TextEncoder().encode(requestBody).byteLength,
  });
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        ...(benchmark ? { 'X-UpSPA-Benchmark-Trace-ID': benchmark.trace.trace_id } : {}),
        ...(init.headers ?? {}),
      },
    });
    const text = await res.text();
    emitBenchmarkEvent(benchmark?.trace, 'SP_RESPONSE', {
      ...(common ?? {}),
      status: res.status,
      response_bytes: new TextEncoder().encode(text).byteLength,
      ok: res.ok,
    });
    if (!res.ok) {
      const body = text;
      throw new Error(`HTTP ${res.status} ${res.statusText} from ${url}: ${body}`);
    }
    if (!text) return undefined as unknown as T;
    return JSON.parse(text) as T;
  } catch (error) {
    emitBenchmarkEvent(benchmark?.trace, 'SP_REQUEST_FAILURE', {
      ...(common ?? {}),
      failure: error instanceof DOMException && error.name === 'AbortError' ? 'TIMEOUT' : 'REQUEST_ERROR',
    });
    throw error;
  } finally {
    clearTimeout(to);
  }
}
function normBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}
export class HttpStorageProviderClient implements StorageProviderClient {
  public readonly id: number;
  public readonly baseUrl: string;
  private readonly benchmarkTrace?: BenchmarkTraceContext;
  constructor(desc: StorageProviderDescriptor, benchmarkTrace?: BenchmarkTraceContext) {
    this.id = desc.id;
    this.baseUrl = normBaseUrl(desc.baseUrl);
    this.benchmarkTrace = benchmarkTrace;
  }
  private benchmark(operation: string) {
    return this.benchmarkTrace
      ? { trace: this.benchmarkTrace, spId: this.id, operation }
      : undefined;
  }
  async health(): Promise<void> {
    await fetchJson(`${this.baseUrl}/v1/health`, { method: 'GET' }, 5_000, this.benchmark('health'));
  }
  async setup(payload: SetupSpPayload): Promise<void> {
    await fetchJson(`${this.baseUrl}/v1/setup`, {
      method: 'POST',
      body: JSON.stringify({
        uid_b64: payload.uid,
        sig_pk_b64: payload.sig_pk,
        cid: payload.cid,
        k_i_b64: payload.k_i,
      }),
    }, 10_000, this.benchmark('setup'));
  }
  async getSetup(uid: string): Promise<{ sig_pk_b64: string; cid: CtBlobB64 }> {
    const uid_b64 = utf8ToBase64Url(uid);
    const out = await fetchJson<{ sig_pk_b64: string; cid: CtBlobB64 }>(
      `${this.baseUrl}/v1/setup/${encodeURIComponent(uid_b64)}`,
      { method: 'GET' },
      10_000,
      this.benchmark('get_setup'),
    );
    return out;
  }
  async toprfEval(uid: string, blinded_b64: string): Promise<ToprfPartial> {
    const uid_b64 = utf8ToBase64Url(uid);
    const out = await fetchJson<{ sp_id: number; y_b64: string }>(`${this.baseUrl}/v1/toprf/eval`, {
      method: 'POST',
      body: JSON.stringify({ uid_b64, blinded_b64 }),
    }, 10_000, this.benchmark('toprf_eval'));
    return { id: out.sp_id, y: out.y_b64 };
  }
  async createRecord(suid_b64: string, cj: CtBlobB64): Promise<void> {
    await fetchJson(`${this.baseUrl}/v1/records`, {
      method: 'POST',
      body: JSON.stringify({ suid_b64, cj }),
    }, 10_000, this.benchmark('create_record'));
  }
  async getRecord(suid_b64: string): Promise<CtBlobB64> {
    const out = await fetchJson<{ cj: CtBlobB64 }>(
      `${this.baseUrl}/v1/records/${encodeURIComponent(suid_b64)}`,
      { method: 'GET' },
      10_000,
      this.benchmark('get_record'),
    );
    return out.cj;
  }
  async updateRecord(suid_b64: string, cj: CtBlobB64): Promise<void> {
    await fetchJson(`${this.baseUrl}/v1/records/${encodeURIComponent(suid_b64)}`, {
      method: 'PUT',
      body: JSON.stringify({ cj }),
    }, 10_000, this.benchmark('update_record'));
  }
  async passwordUpdate(req: {
    uid: string;
    sp_id: number;
    timestamp: number;
    sig_b64: string;
    cid_new: CtBlobB64;
    k_i_new_b64: string;
  }): Promise<void> {
    const uid_b64 = utf8ToBase64Url(req.uid);
    await fetchJson(`${this.baseUrl}/v1/password-update`, {
      method: 'POST',
      body: JSON.stringify({
        uid_b64,
        sp_id: req.sp_id,
        timestamp: req.timestamp,
        sig_b64: req.sig_b64,
        cid_new: req.cid_new,
        k_i_new_b64: req.k_i_new_b64,
      }),
    }, 10_000, this.benchmark('password_update'));
  }
}
