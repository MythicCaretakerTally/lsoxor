// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { applyWith, name } from '../src/index.ts';
import type { DetailProvider, ExchangeAdapter, ExecutorFactory, InvestHostCtx, LakeDriverFactory, VenueManifest } from 'dsh-invest';
import { CURATED_IDS } from '../src/shared/catalog.ts';
import { venueIdOfExchange } from '../src/shared/descriptor.ts';

/** 上游交易所 id → 本插件的 venue id(`ccxt.<exchange>`)。 */
const venue = venueIdOfExchange;
import type { CtxLike, InjectedCtxLike } from '../src/shared/context.ts';

interface Entry {
  readonly descriptor: {
    readonly id: string;
    readonly order?: number;
    readonly dynamicScreen?: boolean;
    readonly marketType?: string;
  };
  readonly venue?: { readonly timeframes?: readonly string[] };
}

/**
 * 替身宿主：只提供 `ctx.invest` 与 `ctx.effect`（注册面已收敛到 manifest）。
 *
 * `provideVenue` 在 effect 外被调用时直接抛：旧写法（先注册、事后补一个卸载守卫）
 * 会让这里的用例立刻红，而不是靠注释约定。
 * @param options - 需要模拟失败的 venue id。
 */
function host(options: { readonly failIds?: readonly string[] } = {}) {
  const failIds = new Set(options.failIds ?? []);
  const manifests: VenueManifest[] = [];
  const disposers: (() => void)[] = [];
  const effectLabels: string[] = [];
  let insideEffect = false;
  const ctx = {
    effect(callback: () => (() => void) | void, label?: string) {
      effectLabels.push(label ?? '');
      insideEffect = true;
      let dispose: (() => void) | void;
      try {
        dispose = callback();
      } finally {
        insideEffect = false;
      }
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    invest: {
      provideVenues(batch: readonly VenueManifest[]) {
        if (!insideEffect) throw new Error('provideVenues 必须在 ctx.effect 内');
        for (const manifest of batch) {
          if (failIds.has(manifest.id)) throw new Error(`reject ${manifest.id}`);
          if (manifests.some((one) => one.id === manifest.id)) throw new Error(`duplicate venue ${manifest.id}`);
        }
        manifests.push(...batch);
        return () => {
          for (const manifest of batch) {
            const index = manifests.indexOf(manifest);
            if (index >= 0) manifests.splice(index, 1);
          }
        };
      },
      provideVenue(manifest: VenueManifest) {
        if (!insideEffect) throw new Error('provideVenue 必须在 ctx.effect 内');
        if (failIds.has(manifest.id)) throw new Error(`reject ${manifest.id}`);
        if (manifests.some((one) => one.id === manifest.id)) throw new Error(`duplicate venue ${manifest.id}`);
        let current = manifest;
        manifests.push(current);
        const handle = (() => {
          const index = manifests.indexOf(current);
          if (index >= 0) manifests.splice(index, 1);
        }) as (() => void) & { replace(next: VenueManifest): void };
        handle.replace = (next: VenueManifest) => {
          const index = manifests.indexOf(current);
          if (index >= 0) manifests[index] = next;
          current = next;
        };
        return handle;
      },
    },
  } as unknown as InvestHostCtx & CtxLike;
  return { ctx, manifests, disposers, effectLabels };
}

/** 等到发现链的微任务/下一拍结束。 */
async function flush(): Promise<void> {
  await new Promise((resolve) => { setTimeout(resolve, 0); });
}

describe('applyWith', () => {
  it('插件名与包名一致', () => {
    expect(name).toBe('dsh-invest-provider-ccxt');
  });

  it('curated 五个同步注册为 manifest,长尾在发现完成后也进 manifest', async () => {
    const { ctx, manifests } = host();
    applyWith(ctx, {
      loadExchanges: async () => ({ exchanges: ['gate', 'mexc', 'binance', 'binanceusdm', 'binancecoinm', ...CURATED_IDS] }),
    });
    // 同步阶段只有 curated manifest:发现还没回来。
    expect(manifests.map((entry) => entry.id)).toEqual([...CURATED_IDS]);
    await flush();
    expect(manifests.map((entry) => entry.id)).toEqual(expect.arrayContaining([venue('gate'), venue('mexc')]));
    // 原生 Binance 覆盖的 id 不再由 ccxt 注册：注册顺序不能决定谁缺席。
    for (const native of ['binance', 'binanceusdm', 'binancecoinm']) {
      expect(manifests.map((entry) => entry.id)).not.toContain(native);
    }
    const gate = manifests.find((entry) => entry.id === venue('gate'))!;
    expect(gate.order).toBe(100);
    // 发现回来后的 replace 不能把 curated 的归属丢掉：provider 状态表按它分组。
    for (const id of CURATED_IDS) {
      expect(manifests.find((entry) => entry.id === id)?.plugin).toBe('dsh-invest-provider-ccxt');
    }
  });


  it('可表达的长尾走 manifest；不支持 OHLCV 的留在旧表且周期为空', async () => {
    const { ctx, manifests } = host();
    applyWith(ctx, {
      loadExchanges: async () => ({
        exchanges: ['gate', 'no-ohlcv'],
        gate: class {
          readonly has = { fetchOHLCV: true };
          readonly timeframes = { '1m': 1, '1h': 1, '1d': 1 };
          readonly requiredCredentials = {};
        },
        'no-ohlcv': class {
          readonly has = { fetchOHLCV: false };
          readonly timeframes = { '1h': 1 };
          readonly requiredCredentials = {};
        },
      }),
    });
    await flush();
    expect(manifests.find((entry) => entry.id === venue('gate'))?.facets.history!.caps.timeframes)
      .toEqual(['1m', '1h', '1d']);
    const noOhlcv = manifests.find((entry) => entry.id === venue('no-ohlcv'))!;
    expect(noOhlcv.facets.catalog).toBeDefined();
    expect(noOhlcv.facets.history).toBeUndefined();
  });

  it('发现失败时只告警,curated 仍然可用', async () => {
    const { ctx, manifests } = host();
    const warnings: string[] = [];
    applyWith(ctx, {
      loadExchanges: async () => { throw new Error('ccxt 未安装'); },
      warn: (message) => warnings.push(message),
    });
    await flush();
    expect(manifests.map((entry) => entry.id)).toEqual([...CURATED_IDS]);
    expect(warnings.join('\n')).toContain('ccxt 未安装');
  });

  it('卸载后到达的发现结果不再注册', async () => {
    const { ctx, manifests, disposers } = host();
    let release: (value: unknown) => void = () => {};
    const pending = new Promise<unknown>((resolve) => { release = resolve; });
    applyWith(ctx, { loadExchanges: () => pending });
    expect(manifests.map((entry) => entry.id)).toEqual([...CURATED_IDS]);

    for (const dispose of disposers) dispose();
    release({ exchanges: ['gate'] });
    await flush();
    expect(manifests).toEqual([]);
  });

  it('注册发生在 ctx.effect 里：单条失败只让那一条缺席', async () => {
    const { ctx, manifests, effectLabels } = host({ failIds: [venue('okx'), venue('gate')] });
    applyWith(ctx, { loadExchanges: async () => ({ exchanges: ['gate', 'mexc'] }) });
    // curated：okx 被拒，其余五条仍在；每条都尝试过自己的 effect。
    expect(manifests.map((entry) => entry.id)).toEqual([
      venue('coinbase'), venue('hyperliquid'), venue('polymarket'), venue('bybit'), venue('kraken'),
    ]);
    await flush();
    expect(manifests.map((entry) => entry.id)).toEqual([
      venue('coinbase'), venue('hyperliquid'), venue('polymarket'), venue('bybit'), venue('kraken'), venue('mexc'),
    ]);
    expect(effectLabels).toEqual(expect.arrayContaining([
      `ccxt:${venue('okx')}`, `ccxt:${venue('coinbase')}`, 'ccxt:discovery', `ccxt:${venue('gate')}`,
    ]));
  });

  it('长尾逐条隔离：一条被拒不影响同批其它源', async () => {
    const { ctx, manifests } = host({ failIds: [venue('gate')] });
    applyWith(ctx, { loadExchanges: async () => ({ exchanges: ['gate', 'mexc'] }) });
    await flush();
    expect(manifests.map((entry) => entry.id)).toEqual(expect.arrayContaining([venue('mexc')]));
    expect(manifests.some((entry) => entry.id === venue('gate'))).toBe(false);
  });

  it('有 OHLCV 的交易所获得 lake 切面;无 OHLCV 的没有', async () => {
    const { ctx, manifests } = host();
    applyWith(ctx, {
      loadExchanges: async () => ({
        exchanges: ['gate', 'no-ohlcv'],
        gate: class {
          readonly has = { fetchOHLCV: true };
          readonly options = { fetchMarkets: { types: ['spot', 'linear', 'inverse'] } };
          readonly timeframes = { '1h': 1 };
          readonly requiredCredentials = {};
          readonly rateLimit = 200;
        },
        'no-ohlcv': class {
          readonly has = { fetchOHLCV: false };
          readonly timeframes = { '1h': 1 };
          readonly requiredCredentials = {};
          readonly rateLimit = 0;
        },
      }),
    });
    await flush();
    const gate = manifests.find((manifest) => manifest.id === venue('gate'))!;
    const created = gate.facets.lake!.create({ fetchJson: async () => ({ status: 200, body: {} }) });
    const driver = Array.isArray(created) ? created[0]! : created;
    expect(driver.id).toBe(venue('gate'));
    // settle 未知的 linear/inverse 不注册,湖驱动也就不再声明它们。
    expect(driver.marketTypes).toEqual(['spot']);
    expect(gate.facets.lake!.caps.markets).toEqual(['spot']);
    expect(manifests.find((manifest) => manifest.id === venue('no-ohlcv'))?.facets.lake).toBeUndefined();
  });

  it('发现后为每个交易所注册适配器(含不支持的行情能力者)', async () => {
    const { ctx, manifests } = host();
    applyWith(ctx, {
      loadExchanges: async () => ({
        exchanges: ['gate', 'no-ohlcv'],
        gate: class {
          readonly has = {
            fetchOHLCV: true,
            sandbox: true,
            createOrder: true,
            cancelOrder: true,
            fetchBalance: true,
            fetchPositions: true,
          };
          readonly options = { fetchMarkets: { types: ['spot'] } };
          readonly timeframes = { '1h': 1 };
          readonly requiredCredentials = { apiKey: true, secret: true };
          readonly rateLimit = 200;
          readonly urls = { api: 'https://gate.test/api' };
        },
        'no-ohlcv': class {
          readonly has = { fetchOHLCV: false };
          readonly timeframes = { '1h': 1 };
          readonly requiredCredentials = {};
          readonly rateLimit = 0;
        },
      }),
    });
    await flush();
    // gate 已迁到 execution facet；只有无 OHLCV 的旧长尾还直注册。
    const gate = manifests.find((manifest) => manifest.id === venue('gate'))!.facets.execution!;
    expect(gate.adapter?.id).toBe('gate');
    expect(gate.adapter?.modes).toEqual(['live', 'testnet']);
    expect(gate.adapter?.executorIds).toEqual([`paper:${venue('gate')}:spot`, `live:${venue('gate')}:spot`, `testnet:${venue('gate')}:spot`]);
    expect(gate.adapter?.credentialFields.map((field) => field.key)).toEqual(['apiKey', 'secret']);
    // methods 是「执行器实现」∩「ccxt has」,不再写死 8 个。
    expect(gate.caps.methods).toEqual(['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions']);
    expect(manifests.find((manifest) => manifest.id === venue('no-ohlcv'))?.facets.execution).toBeUndefined();
  });

  it('execution methods 随 has 变化;全 false 时不注册 execution', async () => {
    const { ctx, manifests } = host();
    const exchange = (execution: Readonly<Record<string, boolean | 'emulated'>>) => class {
      readonly has = { fetchOHLCV: true, ...execution };
      readonly options = { fetchMarkets: { types: ['spot'] } };
      readonly timeframes = { '1h': 1 };
      readonly requiredCredentials = {};
    };
    applyWith(ctx, {
      loadExchanges: async () => ({
        exchanges: ['partial', 'no-methods'],
        partial: exchange({
          createOrder: true,
          cancelOrder: 'emulated',
          fetchBalance: true,
          fetchPositions: false,
          fetchOrders: 'emulated',
          fetchMyTrades: false,
          setLeverage: false,
          setMarginMode: false,
        }),
        'no-methods': exchange({ createOrder: false, fetchBalance: false }),
      }),
    });
    await flush();
    const partial = manifests.find((manifest) => manifest.id === venue('partial'))!.facets.execution!;
    // 'emulated' 与 true 一样保留;false 的不进 caps.methods。
    // fetchOrders 虽然是 'emulated',但本执行器没有实现历史委托,不能进 caps。
    expect(partial.caps.methods).toEqual(['createOrder', 'cancelOrder', 'fetchBalance']);
    const dataOnly = manifests.find((manifest) => manifest.id === venue('no-methods'))!;
    // 行情照旧,只是没有交易切面。
    expect(dataOnly.facets.catalog).toBeDefined();
    expect(dataOnly.facets.execution).toBeUndefined();
  });

  it('执行器随 manifest 按真实市场身份 × 模式注册', async () => {
    const { ctx, manifests } = host();
    const exchange = (types: readonly string[], settle?: string, sandbox = false) => class {
      readonly has = { fetchOHLCV: true, sandbox, createOrder: true };
      readonly options = {
        fetchMarkets: { types },
        ...(settle === undefined ? {} : { defaultSettle: settle }),
      };
      readonly timeframes = { '1h': 1 };
      readonly requiredCredentials = {};
    };
    applyWith(ctx, {
      loadExchanges: async () => ({
        exchanges: ['both', 'spot-only', 'inverse-only', 'unknown'],
        both: exchange(['spot', 'linear', 'inverse'], 'USDT'),
        'spot-only': exchange(['spot']),
        'inverse-only': exchange(['inverse'], 'USD'),
        unknown: exchange([]),
      }),
    });
    await flush();
    const capsOf = (id: string) => manifests.find((manifest) => manifest.id === venue(id))?.facets.execution?.caps.markets;
    expect(capsOf('both')).toEqual(['inverse-usdt', 'linear-usdt', 'spot']);
    expect(capsOf('inverse-only')).toEqual(['inverse-usd']);
    expect(capsOf('spot-only')).toEqual(['spot']);
    expect(capsOf('unknown')).toEqual(['spot']);
    expect(manifests.some((manifest) => manifest.facets.execution?.caps.markets.includes('perp' as never))).toBe(false);
  });

  it('settle 未知的长尾连 execution 一起缺席（不猜 USDT/BTC）', async () => {
    const { ctx, manifests } = host();
    applyWith(ctx, {
      loadExchanges: async () => ({
        exchanges: ['no-settle', 'mixed'],
        'no-settle': class {
          readonly has = { fetchOHLCV: true, createOrder: true };
          readonly options = { fetchMarkets: { types: ['linear', 'inverse'] } };
          readonly timeframes = { '1h': 1 };
          readonly requiredCredentials = {};
        },
        mixed: class {
          readonly has = { fetchOHLCV: true, createOrder: true };
          readonly options = { fetchMarkets: { types: ['spot', 'linear', 'future'] } };
          readonly timeframes = { '1h': 1 };
          readonly requiredCredentials = {};
        },
      }),
    });
    await flush();
    // 一个可表达的市场都不剩:整条不注册。
    expect(manifests.some((manifest) => manifest.id === venue('no-settle'))).toBe(false);
    const mixed = manifests.find((manifest) => manifest.id === venue('mixed'))!;
    expect(mixed.markets.map((market) => market.family)).toEqual(['spot']);
    expect(mixed.facets.execution!.caps.markets).toEqual(['spot']);
  });

  it('同一 manifest 的湖 marketTypes 与执行器市场集合一致', async () => {
    const { ctx, manifests } = host();
    applyWith(ctx, {
      loadExchanges: async () => ({
        exchanges: ['gate'],
        gate: class {
          readonly has = { fetchOHLCV: true, sandbox: true, createOrder: true };
          readonly options = { fetchMarkets: { types: ['spot', 'linear', 'inverse'] }, defaultSettle: 'USDT' };
          readonly timeframes = { '1h': 1 };
          readonly requiredCredentials = {};
        },
      }),
    });
    await flush();
    const gate = manifests.find((manifest) => manifest.id === venue('gate'))!;
    const created = gate.facets.lake!.create({ fetchJson: async () => ({ status: 200, body: {} }) });
    const driver = Array.isArray(created) ? created[0]! : created;
    expect(gate.facets.execution!.caps.markets).toEqual(['inverse-usdt', 'linear-usdt', 'spot']);
    expect(gate.facets.lake!.caps.markets).toEqual(['inverse-usdt', 'linear-usdt', 'spot']);
    expect(driver.marketTypes).toEqual(['inverse-usdt', 'linear-usdt', 'spot']);
  });

  it('重复 apply 不会把长尾注册两遍（curated 由运行时按 id 去重）', async () => {
    const { ctx, manifests } = host();
    applyWith(ctx, { loadExchanges: async () => ({ exchanges: ['gate'] }) });
    applyWith(ctx, { loadExchanges: async () => ({ exchanges: ['gate'] }) });
    await flush();
    // 第二次的同 id manifest 会被运行时拒绝，但不会影响已有条目。
    expect(manifests.some((manifest) => manifest.id === venue('gate'))).toBe(true);
  });
});

describe('curated 的执行切面', () => {
  it('发现前只投影 paper：不拿 .ccxt.invalid / 手写凭据冒充 live', async () => {
    const { ctx, manifests } = host();
    applyWith(ctx, { loadExchanges: async () => { throw new Error('ccxt 未安装'); } });
    await flush();
    const okx = manifests.find((manifest) => manifest.id === venue('okx'))!;
    expect(okx.facets.history).toBeDefined();
    // 模拟盘不需要 ccxt 客户端：发现前就该有 paper，但没有 live/testnet 与 adapter。
    expect(okx.facets.execution).toBeDefined();
    expect(okx.facets.execution!.caps.modes).toEqual(['paper']);
    expect(okx.facets.execution!.adapter).toBeUndefined();
    expect(okx.facets.execution!.createIn!('paper', 'spot', {
      root: '/tmp', now: () => 0, egress: async () => { throw new Error('x'); },
      credentialStore: () => { throw new Error('x'); },
    } as never).id).toBe(`paper:${venue('okx')}:spot`);
  });
});

describe('curated 发现结果', () => {
  it('不再重复产 manifest，curated 执行器随 execution facet 注册', async () => {
    const { ctx, manifests } = host();
    applyWith(ctx, {
      loadExchanges: async () => ({
        exchanges: ['okx'],
        okx: class {
          readonly has = {
            fetchOHLCV: true,
            sandbox: true,
            createOrder: true,
            cancelOrder: true,
            fetchBalance: true,
          };
          readonly options = { fetchMarkets: { types: ['spot'] } };
          readonly timeframes = { '1h': 1 };
          readonly requiredCredentials = { apiKey: true, secret: true };
        },
      }),
    });
    await flush();
    expect(manifests.filter((manifest) => manifest.id === venue('okx'))).toHaveLength(1);
    const okx = manifests.find((manifest) => manifest.id === venue('okx'))!.facets.execution!;
    expect(okx.adapter?.id).toBe('okx');
    expect(okx.adapter?.executorIds).toEqual([`paper:${venue('okx')}:spot`, `live:${venue('okx')}:spot`, `testnet:${venue('okx')}:spot`]);
    expect(okx.caps.modes).toEqual(['paper', 'live', 'testnet']);
    expect(okx.caps.methods).toEqual(['createOrder', 'cancelOrder', 'fetchBalance']);
  });
});
