// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 的 provider 配置后端:读的是当前生效的 Key(明文 → 凭据域 → 环境),
 * 写的是凭据域里那条引用;明文配置在时拒绝写入。
 * @module tests/provider-config
 */

import { describe, expect, it } from 'vitest';
import type { InvestHostCtx, ProviderConfigBackend } from 'dsh-invest';
import { apply } from '../src/index.ts';
import { createProviderConfig } from '../src/host/provider-config.ts';

/** 一个记录注册与写入的宿主替身。 */
function harness(secrets: Record<string, string> = {}, env: Record<string, string> = {}) {
  const backends: ProviderConfigBackend[] = [];
  const store: Record<string, string> = { ...secrets };
  const writes: Array<{ ref: string; value: string }> = [];
  const ctx = {
    get: () => undefined,
    effect: (fn: () => (() => void) | void) => { fn(); },
    invest: {
      provideVenues: () => () => { /* 行情面不是本用例的对象 */ },
      provideProviderConfig: (backend: ProviderConfigBackend) => {
        backends.push(backend);
        return () => { /* 撤销由 apply 的 effect 管 */ };
      },
      credentials: {
        resolve: async (ref: string) => (store[ref] === undefined ? undefined : { value: store[ref] }),
        set: async (ref: string, value: string) => {
          store[ref] = value;
          writes.push({ ref, value });
        },
      },
    },
  } as unknown as InvestHostCtx;
  return { ctx, backends, store, writes, env };
}

describe('FMP provider 配置', () => {
  it('注册一个 secret 字段,env 是默认引用名', () => {
    const { ctx, backends } = harness();
    apply(ctx);
    expect(backends).toHaveLength(1);
    expect(backends[0]!.id).toBe('fmp');
    expect(backends[0]!.plugin).toBe('dsh-invest-provider-fmp');
    expect(backends[0]!.fields).toEqual([
      expect.objectContaining({ key: 'apiKey', kind: 'secret', env: 'FMP_API_KEY' }),
    ]);
  });

  it('读到凭据域里的值', async () => {
    const { ctx, backends } = harness({ FMP_API_KEY: 'secret-from-store' });
    apply(ctx);
    await expect(backends[0]!.read()).resolves.toEqual({ apiKey: 'secret-from-store' });
  });

  it('凭据域没有时退到启动环境,而不是谎报未配置', async () => {
    const backend = createProviderConfig(
      () => ({ credentialRef: 'FMP_API_KEY' }),
      () => undefined,
      () => ({ FMP_API_KEY: 'secret-from-env' }),
    );
    await expect(backend.read()).resolves.toEqual({ apiKey: 'secret-from-env' });
  });

  it('明文配置优先(与 auth 的三级来源一致)', async () => {
    const { ctx, backends } = harness({ FMP_API_KEY: 'from-store' });
    apply(ctx, { apiKey: 'literal-key' });
    await expect(backends[0]!.read()).resolves.toEqual({ apiKey: 'literal-key' });
  });

  it('写入走凭据域里那条引用,并回读新值', async () => {
    const { ctx, backends, writes } = harness();
    apply(ctx);
    await expect(backends[0]!.write({ apiKey: '  new-key  ' })).resolves.toEqual({ apiKey: 'new-key' });
    expect(writes).toEqual([{ ref: 'FMP_API_KEY', value: 'new-key' }]);
  });

  it('空值表示不改:不写凭据域', async () => {
    const { ctx, backends, writes } = harness();
    apply(ctx);
    await backends[0]!.write({ apiKey: '   ' });
    expect(writes).toEqual([]);
  });

  it('配置里有明文 Key 时拒绝写入,并说明原因', async () => {
    const { ctx, backends } = harness();
    apply(ctx, { apiKey: 'literal-key' });
    await expect(backends[0]!.write({ apiKey: 'another' })).rejects.toThrow('明文 apiKey');
  });

  it('旧核心没有 provideProviderConfig 时安静跳过', () => {
    const ctx = {
      effect: () => {},
      invest: { provideVenues: () => () => {} },
    } as unknown as InvestHostCtx;
    expect(() => apply(ctx)).not.toThrow();
  });
});
