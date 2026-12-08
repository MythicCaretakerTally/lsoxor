/**
 * 理杏仁的配置后端：一个 secret 字段，读到的是当前生效值，写到凭据域。
 *
 * @module tests/provider-config
 */

import { describe, expect, it } from 'vitest';
import type { ProviderConfigBackend } from 'dsh-invest';
import type { CredentialSeamLike } from '../src/host/auth.ts';
import { createProviderConfig } from '../src/host/provider-config.ts';

/** 造一份凭据缝：`store` 就是「凭据域里已经存了什么」。 */
function harness(store: Record<string, string> = {}) {
  const writes: Array<{ ref: string; value: string }> = [];
  const seam: CredentialSeamLike = {
    resolve: async (ref: string) => (store[ref] === undefined ? undefined : { value: store[ref] }),
    set: async (ref: string, value: string) => {
      store[ref] = value;
      writes.push({ ref, value });
    },
  };
  return { seam, store, writes };
}

/** 造后端（可指定有没有凭据缝）。 */
function backendOf(seam: CredentialSeamLike | undefined, environment: Record<string, string | undefined> = {}): ProviderConfigBackend {
  return createProviderConfig(() => seam, () => environment);
}

describe('理杏仁配置后端', () => {
  it('声明一个必填的 secret 字段，环境引用名是 LIXINGER_TOKEN', () => {
    const backend = backendOf(harness().seam);
    expect(backend.id).toBe('lixinger');
    expect(backend.plugin).toBe('dsh-invest-provider-lixinger');
    expect(backend.fields).toEqual([
      expect.objectContaining({ key: 'token', kind: 'secret', required: true, env: 'LIXINGER_TOKEN' }),
    ]);
  });

  it('read 取凭据域；没有时退到启动环境', async () => {
    const { seam } = harness({ LIXINGER_TOKEN: 'stored' });
    await expect(backendOf(seam).read()).resolves.toEqual({ token: 'stored' });

    const empty = harness();
    await expect(backendOf(empty.seam, { LIXINGER_TOKEN: 'from-env' }).read())
      .resolves.toEqual({ token: 'from-env' });

    await expect(backendOf(undefined, {}).read()).resolves.toEqual({ token: '' });
  });

  it('write 只写凭据域，并返回写后的值', async () => {
    const { seam, store, writes } = harness();
    const backend = backendOf(seam);
    await expect(backend.write({ token: '  new-token  ' })).resolves.toEqual({ token: 'new-token' });
    expect(writes).toEqual([{ ref: 'LIXINGER_TOKEN', value: 'new-token' }]);
    expect(store['LIXINGER_TOKEN']).toBe('new-token');
  });

  it('空值写入是「不改」，不该清掉已有 Token', async () => {
    const { seam, store, writes } = harness({ LIXINGER_TOKEN: 'kept' });
    const backend = backendOf(seam);
    await expect(backend.write({ token: '   ' })).resolves.toEqual({ token: 'kept' });
    expect(writes).toEqual([]);
    expect(store['LIXINGER_TOKEN']).toBe('kept');
  });

  it('没有可写的凭据域时拒绝写入，而不是假装成功', async () => {
    const backend = backendOf(undefined);
    await expect(backend.write({ token: 'x' })).rejects.toThrow('凭据域');
  });
});
