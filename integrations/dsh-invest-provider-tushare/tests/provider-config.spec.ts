// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createProviderConfig } from '../src/host/provider-config.ts';
import type { CredentialSeamLike } from '../src/host/auth.ts';

/**
 * 造一个内存凭据域。
 * @param initial - 初始值（引用名 → 值）。
 * @returns 凭据缝与它的账本。
 */
function seam(initial: Record<string, string> = {}): CredentialSeamLike & { readonly writes: string[] } {
  const values = new Map(Object.entries(initial));
  const writes: string[] = [];
  return {
    writes,
    resolve(ref: string) {
      const value = values.get(ref);
      return value === undefined ? undefined : { value };
    },
    set(ref: string, value: string) {
      writes.push(ref);
      values.set(ref, value);
    },
  };
}

describe('tushare 配置卡片', () => {
  it('只有 token 一个 secret 字段，引用名是 TUSHARE_TOKEN', () => {
    const backend = createProviderConfig(() => undefined, () => ({}));
    expect(backend.id).toBe('tushare');
    expect(backend.fields).toHaveLength(1);
    expect(backend.fields[0]).toMatchObject({ key: 'token', kind: 'secret', env: 'TUSHARE_TOKEN' });
  });

  it('读：凭据域优先于启动环境', async () => {
    const host = seam({ TUSHARE_TOKEN: 'from-domain' });
    const backend = createProviderConfig(() => host, () => ({ TUSHARE_TOKEN: 'from-env' }));
    expect(await backend.read()).toEqual({ token: 'from-domain' });
  });

  it('读：只写了 .env / 环境变量也算已配置', async () => {
    const backend = createProviderConfig(() => seam(), () => ({ TUSHARE_TOKEN: 'from-env' }));
    expect(await backend.read()).toEqual({ token: 'from-env' });
  });

  it('写：进官方凭据域', async () => {
    const host = seam();
    const backend = createProviderConfig(() => host, () => ({}));
    const after = await backend.write({ token: '  abc123  ' });
    expect(after).toEqual({ token: 'abc123' });
    expect(host.writes).toEqual(['TUSHARE_TOKEN']);
  });

  it('写空值 = 不改（打开卡片什么都没动不该清掉 Token）', async () => {
    const host = seam({ TUSHARE_TOKEN: 'kept' });
    const backend = createProviderConfig(() => host, () => ({}));
    const after = await backend.write({ token: '   ' });
    expect(after).toEqual({ token: 'kept' });
    expect(host.writes).toEqual([]);
  });

  it('没有可写凭据域时写操作明确失败，不假装成功', async () => {
    const backend = createProviderConfig(() => undefined, () => ({}));
    await expect(backend.write({ token: 'abc' })).rejects.toThrow(/凭据域/);
  });
});
