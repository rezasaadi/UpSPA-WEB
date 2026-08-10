
export type LocalBaselineRecord = { counter: number };

export interface LocalBaselineStore {
  get(key: string): Promise<LocalBaselineRecord | undefined>;
  set(key: string, value: LocalBaselineRecord): Promise<void>;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function digest(value: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(value);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function storageKey(lsj: string): Promise<string> {
  return `site:${base64Url(await digest(`key|${lsj}`))}`;
}

async function syntheticCredential(lsj: string, masterPassword: string, counter: number): Promise<string> {
  return base64Url(await digest(`local-extension-baseline|${lsj}|${masterPassword}|${counter}`));
}

export class LocalExtensionBaseline {
  constructor(private readonly store: LocalBaselineStore) {}

  async prepareRegistration(
    lsj: string,
    masterPassword: string,
  ): Promise<{ passwordForLs: string; commit: () => Promise<void> }> {
    const key = await storageKey(lsj);
    return {
      passwordForLs: await syntheticCredential(lsj, masterPassword, 0),
      commit: () => this.store.set(key, { counter: 0 }),
    };
  }

  async register(lsj: string, masterPassword: string): Promise<{ passwordForLs: string }> {
    const prepared = await this.prepareRegistration(lsj, masterPassword);
    await prepared.commit();
    return { passwordForLs: prepared.passwordForLs };
  }

  async authenticate(lsj: string, masterPassword: string): Promise<{ passwordForLs: string }> {
    const key = await storageKey(lsj);
    const record = await this.store.get(key);
    if (!record) throw new Error('BASELINE_RECORD_NOT_FOUND');
    return { passwordForLs: await syntheticCredential(lsj, masterPassword, record.counter) };
  }

  async prepareSitePasswordUpdate(
    lsj: string,
    masterPassword: string,
  ): Promise<{ oldForLs: string; newForLs: string; commit: () => Promise<void> }> {
    const key = await storageKey(lsj);
    const record = await this.store.get(key);
    if (!record) throw new Error('BASELINE_RECORD_NOT_FOUND');
    const nextCounter = record.counter + 1;
    return {
      oldForLs: await syntheticCredential(lsj, masterPassword, record.counter),
      newForLs: await syntheticCredential(lsj, masterPassword, nextCounter),
      commit: () => this.store.set(key, { counter: nextCounter }),
    };
  }
}

const STORAGE_KEY = 'upspa_benchmark_local_baseline';

export function chromeLocalBaseline(): LocalExtensionBaseline {
  const store: LocalBaselineStore = {
    async get(key) {
      const out = await chrome.storage.local.get(STORAGE_KEY);
      const records = (out[STORAGE_KEY] ?? {}) as Record<string, LocalBaselineRecord>;
      return records[key];
    },
    async set(key, value) {
      const out = await chrome.storage.local.get(STORAGE_KEY);
      const records = (out[STORAGE_KEY] ?? {}) as Record<string, LocalBaselineRecord>;
      await chrome.storage.local.set({ [STORAGE_KEY]: { ...records, [key]: value } });
    },
  };
  return new LocalExtensionBaseline(store);
}
