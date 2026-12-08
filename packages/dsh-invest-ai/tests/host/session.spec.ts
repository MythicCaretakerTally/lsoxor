// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createSessionStore, type CredentialsLike } from '../../src/host/session.ts';

/** 内存凭据域替身。 */
function fakeCredentials(): CredentialsLike & { values: Map<string, string>; records: Map<string, unknown> } {
  const values = new Map<string, string>();
  const records = new Map<string, unknown>();
  return {
    values,
    records,
    async resolve(ref) {
      const value = values.get(ref);
      return value === undefined ? undefined : { value };
    },
    async set(ref, value) {
      values.set(ref, value);
    },
    async unset(ref) {
      values.delete(ref);
    },
    async readRecord(key) {
      return records.get(key);
    },
    async modifyRecord(key, mutate) {
      const next = await mutate(records.get(key));
      if (next !== undefined) records.set(key, next);
      return records.get(key);
    },
    async deleteRecord(key) {
      records.delete(key);
    },
  };
}

describe('会话存储', () => {
  it('没有凭据域时是内存态,后四位可读', async () => {
    const store = createSessionStore();
    expect(store.mode()).toBe('memory');
    await store.set({ apiKey: 'sk-1234567890abcd', refreshToken: 'refresh', sessionId: 'sid' });
    expect(store.get().apiKey).toBe('sk-1234567890abcd');
    expect(store.keyLast4()).toBe('abcd');
    await store.patch({ accessToken: 'access', accessExpiresAt: 123 });
    expect(store.get().refreshToken).toBe('refresh');
    await store.clear();
    expect(store.get()).toEqual({});
  });

  it('凭据域可用时写 key 引用与 grant 记录,重开可恢复', async () => {
    const credentials = fakeCredentials();
    const first = createSessionStore();
    first.attach(credentials);
    await first.set({ apiKey: 'sk-abcdef', refreshToken: 'r1', sessionId: 's1', user: { id: 1, username: 'lin' } });
    expect(credentials.values.get('DSH_INVEST_AI_TOKEN')).toBe('sk-abcdef');
    expect(credentials.records.has('dsh-invest-ai/session')).toBe(true);

    const second = createSessionStore();
    second.attach(credentials);
    await second.load();
    expect(second.mode()).toBe('host');
    expect(second.get().apiKey).toBe('sk-abcdef');
    expect(second.get().refreshToken).toBe('r1');
    expect(second.get().user?.username).toBe('lin');

    await second.clear();
    expect(credentials.values.has('DSH_INVEST_AI_TOKEN')).toBe(false);
    expect(credentials.records.has('dsh-invest-ai/session')).toBe(false);
  });

  it('订阅者抛错不影响会话写入', async () => {
    const store = createSessionStore();
    store.subscribe(() => { throw new Error('boom'); });
    const other = vi.fn();
    store.subscribe(other);
    await store.set({ apiKey: 'sk-x' });
    expect(other).toHaveBeenCalled();
    expect(store.get().apiKey).toBe('sk-x');
  });
});
