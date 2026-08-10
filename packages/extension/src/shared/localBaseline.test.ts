import { describe, expect, it } from 'vitest';
import {
  LocalExtensionBaseline,
  type LocalBaselineRecord,
  type LocalBaselineStore,
} from './localBaseline';

function memoryStore(): LocalBaselineStore {
  const records = new Map<string, LocalBaselineRecord>();
  return {
    get: async (key) => records.get(key),
    set: async (key, value) => { records.set(key, value); },
  };
}

describe('Local Extension Baseline', () => {
  it('reproduces registration credentials for authentication', async () => {
    const baseline = new LocalExtensionBaseline(memoryStore());
    const registered = await baseline.register('https://example.test|alice', 'benchmark-password');
    const authenticated = await baseline.authenticate('https://example.test|alice', 'benchmark-password');
    expect(authenticated.passwordForLs).toBe(registered.passwordForLs);
  });

  it('rotates the synthetic site credential only after commit', async () => {
    const baseline = new LocalExtensionBaseline(memoryStore());
    const registered = await baseline.register('https://example.test|alice', 'benchmark-password');
    const update = await baseline.prepareSitePasswordUpdate('https://example.test|alice', 'benchmark-password');
    expect(update.oldForLs).toBe(registered.passwordForLs);
    expect(update.newForLs).not.toBe(update.oldForLs);
    expect((await baseline.authenticate('https://example.test|alice', 'benchmark-password')).passwordForLs)
      .toBe(update.oldForLs);
    await update.commit();
    expect((await baseline.authenticate('https://example.test|alice', 'benchmark-password')).passwordForLs)
      .toBe(update.newForLs);
  });
});
