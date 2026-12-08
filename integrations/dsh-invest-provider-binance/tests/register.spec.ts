// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ExecutorScope, InvestHostCtx, ProviderConfigBackend, VenueManifest } from 'dsh-invest';
import { apply, name } from '../src/index.ts';

/** 造一个替身宿主：只有 `ctx.invest` 与 `ctx.effect`（注册面已收敛到 manifest）。 */
function host() {
  const manifests: VenueManifest[] = [];
  const disposers: (() => void)[] = [];
  const ctx = {
    effect: (callback: () => (() => void) | void) => {
      const dispose = callback();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
    invest: {
      provideVenues(batch: readonly VenueManifest[]) {
        manifests.push(...batch);
        return () => { manifests.splice(0, manifests.length); };
      },
    },
  } as unknown as InvestHostCtx;
  return { ctx, manifests, disposers };
}

/** 执行器工厂只用到 `now` 与按需解析的 `egress`。 */
const scope = {
  root: '/tmp/ws',
  now: () => 1_700_000_000_000,
  egress: async () => async () => ({ ok: true, status: 200, json: async () => ({}) }),
} as unknown as ExecutorScope;

describe('apply', () => {
  it('插件名与宿主 loader 的诊断名一致', () => {
    expect(name).toBe('dsh-invest-provider-binance');
  });

  it('只注册两份 manifest，七个面都随 manifest 走', () => {
    const { ctx, manifests } = host();
    apply(ctx);

    expect(manifests.map((one) => one.id)).toEqual(['binance', 'binance-testnet']);
    const main = manifests.find((one) => one.id === 'binance')!;
    for (const facet of ['catalog', 'history', 'snapshot', 'stream', 'detail', 'lake', 'execution'] as const) {
      expect(main.facets[facet], facet).toBeDefined();
    }
    const testnet = manifests.find((one) => one.id === 'binance-testnet')!;
    expect(testnet.facets.execution).toBeUndefined();
    expect(testnet.facets.lake).toBeUndefined();

    // 执行器、adapter、湖、详情全部随 manifest 走。
    expect(manifests.find((one) => one.id === 'binance')!.facets.detail!.caps.sections)
      .toEqual(['news', 'profile']);
  });

  it('单份执行切面：按市场分派，adapter 声明会创建的每一条 id', () => {
    const { ctx, manifests } = host();
    apply(ctx);
    const execution = manifests.find((one) => one.id === 'binance')!.facets.execution!;

    expect(execution.perMarket).toBe(true);
    expect(execution.caps).toMatchObject({
      markets: ['spot', 'linear-usdt', 'inverse-btc'],
      modes: ['paper', 'testnet', 'live'],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    });
    expect(execution.executorId!('paper', 'spot')).toBe('paper:binance:spot');
    expect(execution.executorId!('testnet', 'linear-usdt')).toBe('testnet:binance:linear-usdt');
    expect(execution.executorId!('live', 'inverse-btc')).toBe('live:binance:inverse-btc');
    expect(execution.modesFor!('spot')).toEqual(['paper', 'testnet', 'live']);
    expect(execution.modesFor!('linear-usdt')).toEqual(['paper', 'testnet', 'live']);
    expect(execution.modesFor!('inverse-btc')).toEqual(['paper', 'testnet', 'live']);

    const adapter = execution.adapter!;
    expect(adapter.id).toBe('binance');
    expect(execution.credential).toEqual(adapter.credentialFields);
    expect(adapter.executorIds).toEqual([
      'paper:binance:spot', 'paper:binance:linear-usdt', 'paper:binance:inverse-btc',
      'testnet:binance:spot', 'testnet:binance:linear-usdt', 'testnet:binance:inverse-btc',
      'live:binance:spot', 'live:binance:linear-usdt', 'live:binance:inverse-btc',
    ]);
    // 投影出来的每一条（按 modesFor 收窄，不是 caps.modes × caps.markets 的笛卡尔积）
    // 都必须在 adapter 里声明。
    for (const market of execution.caps.markets) {
      for (const mode of execution.modesFor!(market)) {
        expect(adapter.executorIds).toContain(execution.executorId!(mode, market));
      }
    }
    // COIN-M 现在也有本地模拟盘，adapter 必须声明它。
    expect(adapter.executorIds).toContain('paper:binance:inverse-btc');
  });

  it('createIn 分派到现货 / USDⓈ-M / COIN-M；三个市场都有 paper', () => {
    const { ctx, manifests } = host();
    apply(ctx);
    const execution = manifests.find((one) => one.id === 'binance')!.facets.execution!;

    const paperSpot = execution.createIn!('paper', 'spot', scope);
    expect(paperSpot.id).toBe('paper:binance:spot');
    expect(paperSpot.mode).toBe('paper');
    expect(paperSpot.market).toBe('spot');
    expect(paperSpot.venue).toBe('binance');

    const paperPerp = execution.createIn!('paper', 'linear-usdt', scope);
    expect(paperPerp.id).toBe('paper:binance:linear-usdt');
    expect(paperPerp.mode).toBe('paper');
    expect(paperPerp.market).toBe('perp');
    expect(paperPerp.snapshot).toBeTypeOf('function');

    const spot = execution.createIn!('testnet', 'spot', scope);
    expect(spot.id).toBe('testnet:binance:spot');
    expect(spot.venue).toBe('binance');
    expect(spot.credentialFields?.find((field) => field.key === 'apiKey')?.env).toBe('BINANCE_TESTNET_API_KEY');
    const futures = execution.createIn!('testnet', 'linear-usdt', scope);
    expect(futures.id).toBe('testnet:binance:linear-usdt');
    expect(futures.venue).toBe('binance');
    expect(futures.credentialFields?.find((field) => field.key === 'apiKey')?.env).toBe('BINANCE_FUTURES_TESTNET_API_KEY');
    const coinm = execution.createIn!('testnet', 'inverse-btc', scope);
    expect(coinm.id).toBe('testnet:binance:inverse-btc');
    expect(coinm.mode).toBe('testnet');
    expect(coinm.modes).toEqual(['testnet']);
    expect(coinm.venue).toBe('binance');
    expect(coinm.market).toBe('perp');
    const liveCoinm = execution.createIn!('live', 'inverse-btc', scope);
    expect(liveCoinm.id).toBe('live:binance:inverse-btc');
    expect(liveCoinm.mode).toBe('live');
    expect(liveCoinm.credentialFields?.find((field) => field.key === 'apiKey')?.env).toBe('BINANCE_COINM_API_KEY');

    const paperCoinm = execution.createIn!('paper', 'inverse-btc', scope);
    expect(paperCoinm.id).toBe('paper:binance:inverse-btc');
    expect(paperCoinm.mode).toBe('paper');
    expect(paperCoinm.market).toBe('perp');
    expect(paperCoinm.venue).toBe('binance');
    expect(paperCoinm.snapshot).toBeTypeOf('function');
  });

  it('湖切面一个 create 返回 spot / usdm / coinm 三个驱动', () => {
    const { ctx, manifests } = host();
    apply(ctx);
    const lake = manifests.find((one) => one.id === 'binance')!.facets.lake!;
    expect(lake.caps).toMatchObject({
      markets: ['spot', 'linear-usdt', 'inverse-btc'],
      kinds: ['trade'],
    });
    expect(lake.caps.backfillOnlyMarkets).toBeUndefined();
    const created = lake.create({ fetchJson: async () => ({ status: 200, body: { symbols: [] } }) });
    const drivers = Array.isArray(created) ? created : [created];
    expect(drivers.map((driver) => driver.marketTypes)).toEqual([['spot'], ['linear-usdt'], ['inverse-btc']]);
    expect(drivers.every((driver) => driver.id === 'binance')).toBe(true);
  });

  it('provider 配置卡把调用方工作区传给凭据缝', async () => {
    const backends: ProviderConfigBackend[] = [];
    const seen: Array<string | undefined> = [];
    const disposers: Array<() => void> = [];
    const ctx = {
      effect(callback: () => (() => void) | void) {
        const dispose = callback();
        if (typeof dispose === 'function') disposers.push(dispose);
      },
      invest: {
        provideVenues: () => () => { /* 用不到 */ },
        provideProviderConfig(backend: ProviderConfigBackend) {
          backends.push(backend);
          return () => { /* 用不到 */ };
        },
        credentials: {
          async resolve(_ref: string, workspaceRoot?: string) {
            seen.push(workspaceRoot);
            return workspaceRoot === '/ws' ? { value: 'value-at-ws' } : undefined;
          },
          async set() { /* 只读用例 */ },
        },
      },
    };
    apply(ctx as unknown as InvestHostCtx);
    const backend = backends.find((one) => one.id === 'binance');
    expect(backend).toBeDefined();
    await expect(backend!.read('/ws')).resolves.toEqual({ apiKey: 'value-at-ws', apiSecret: 'value-at-ws' });
    expect(seen).toEqual(['/ws', '/ws']);
    await backend!.read('/other');
    expect(seen.slice(-2)).toEqual(['/other', '/other']);
  });

  it('卸载时 manifest 的注册被撤销', () => {
    const { ctx, manifests, disposers } = host();
    apply(ctx);
    for (const dispose of disposers) dispose();
    expect(manifests).toEqual([]);
  });
});


describe('effect 失败回滚', () => {
  it('effect 在回调之后抛错时，注册被显式撤销', () => {
    let disposed = 0;
    const dispose = (): void => { disposed += 1; };
    const ctx = {
      effect(callback: () => (() => void) | void) {
        callback();
        throw new Error('effect failed');
      },
      invest: {
        provideVenue: () => dispose,
        provideVenues: () => dispose,
      },
    };
    try {
      apply(ctx as never);
    } catch {
      // 有的包让 effect 错误冒泡，有的折成告警；两种都必须先撤销注册。
    }
    expect(disposed).toBe(1);
  });
});
