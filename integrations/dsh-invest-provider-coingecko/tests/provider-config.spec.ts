// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CoinGecko 的 provider 配置后端:可选的 Key,读值三级来源、写值只进凭据域。
 * @module tests/provider-config
 */

import { describe, expect, it } from 'vitest';
import type { InvestHostCtx, ProviderConfigBackend } from 'dsh-invest';
import { apply } from '../src/index.ts';
import { createProviderConfig } from '../src/host/provider-config.ts';

/** 一个记录注册与写入的宿主替身。 */
function harness(secrets: Record<string, string> = {}) {
  const backends: ProviderConfigBackend[] = [];
  const store: Record<string, string> = { ...secrets };
  const writes: Array<{ ref: string; value: string }> = [];
  const ctx = {
    get: () => undefined,
    effect: (fn: () => (() => void) | void) => { fn(); },
    invest: {
      provideVenue: () => () => { /* 详情面不是本用例的对象 */ },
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
  return { ctx, backends, store, writes };
}

describe('CoinGecko provider 配置', () => {
  it('注册一个可选的 secret 字段', () => {
    const { ctx, backends } = harness();
    apply(ctx);
    expect(backends).toHaveLength(1);
    expect(backends[0]!.id).toBe('coingecko');
    expect(backends[0]!.plugin).toBe('dsh-invest-provider-coingecko');
    expect(backends[0]!.fields).toEqual([
      expect.objectContaining({ key: 'apiKey', kind: 'secret', env: 'COINGECKO_API_KEY' }),
    ]);
    // 可选:没有 required 才是「留空也能用公共端点」。
    expect(backends[0]!.fields[0]!.required).toBeUndefined();
  });

  it('读到凭据域里的值;没有就是空串', async () => {
    const stored = harness({ COINGECKO_API_KEY: 'cg-key' });
    apply(stored.ctx);
    await expect(stored.backends[0]!.read()).resolves.toEqual({ apiKey: 'cg-key' });

    const empty = harness();
    apply(empty.ctx);
    await expect(empty.backends[0]!.read()).resolves.toEqual({ apiKey: '' });
  });

  it('凭据域缺席时退到启动环境', async () => {
    const backend = createProviderConfig(
      () => ({ credentialRef: 'COINGECKO_API_KEY' }),
      () => undefined,
      () => ({ COINGECKO_API_KEY: 'from-env' }),
    );
    await expect(backend.read()).resolves.toEqual({ apiKey: 'from-env' });
  });

  it('写入凭据域并回读;空值不改', async () => {
    const { ctx, backends, writes } = harness();
    apply(ctx);
    await expect(backends[0]!.write({ apiKey: ' new ' })).resolves.toEqual({ apiKey: 'new' });
    await backends[0]!.write({ apiKey: '' });
    expect(writes).toEqual([{ ref: 'COINGECKO_API_KEY', value: 'new' }]);
  });

  it('明文配置在时拒绝写入', async () => {
    const { ctx, backends } = harness();
    apply(ctx, { apiKey: 'literal' });
    await expect(backends[0]!.write({ apiKey: 'x' })).rejects.toThrow('明文 apiKey');
  });

  it('旧核心没有 provideProviderConfig 时安静跳过', () => {
    const ctx = {
      effect: () => {},
      invest: { provideVenue: () => () => {} },
    } as unknown as InvestHostCtx;
    expect(() => apply(ctx)).not.toThrow();
  });
});
