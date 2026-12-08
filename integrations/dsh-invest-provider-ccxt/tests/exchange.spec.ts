// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressFetch, ExchangeCapabilitySettings, ExchangeSourceSettings } from 'dsh-invest';
import { createCcxtExchangeAdapter, executorIdFor } from '../src/host/exchange.ts';
import type { CcxtExchangeInfo } from '../src/host/discovery.ts';
import type { CcxtExchangeLike } from '../src/host/venue.ts';

const INFO: CcxtExchangeInfo = {
  id: 'gate',
  timeframes: ['1m', '1h', '1d'],
  hasFetchOHLCV: true,
  sandbox: true,
  marketTypes: ['inverse-usdt', 'linear-usdt', 'spot'],
  spot: true,
  perp: true,
  has: {
    createOrder: true,
    createStopOrder: false,
    createStopLimitOrder: false,
    createStopMarketOrder: false,
    createTakeProfitOrder: false,
    createTrailingPercentOrder: false,
    createPostOnlyOrder: false,
    cancelOrder: true,
    fetchBalance: true,
    fetchPositions: true,
    fetchOrders: true,
    fetchMyTrades: true,
    setLeverage: true,
    setMarginMode: true,
  },
  requiredCredentials: ['apiKey', 'secret', 'password'],
  rateLimitMs: 200,
  apiUrl: 'https://gate.test/api',
};

/** 核心出站面替身:适配器只应把它转给 ccxt,不自己发请求。 */
const egress: EgressFetch = async () => ({
  ok: true,
  status: 200,
  json: async () => ({}),
  text: async () => '',
});

function fakeExchange(overrides: Partial<CcxtExchangeLike> = {}): CcxtExchangeLike {
  return {
    has: { fetchOHLCV: true, sandbox: true },
    markets: {
      'BTC/USDT': { symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true, active: true },
      'ETH/USDT:USDT': { symbol: 'ETH/USDT:USDT', base: 'ETH', quote: 'USDT', spot: false, contract: true, swap: true, active: true },
    },
    async loadMarkets() { return this.markets; },
    async fetchOHLCV() { return []; },
    async fetchBalance() { return { total: {} }; },
    setSandboxMode: vi.fn(),
    ...overrides,
  };
}

function probeInput(overrides: Partial<Parameters<ReturnType<typeof createCcxtExchangeAdapter>['probe']>[0]> = {}) {
  return {
    mode: 'live' as const,
    credentials: {},
    fetch: egress,
    proxy: { enabled: false, url: '' },
    now: () => 0,
    ...overrides,
  };
}

/** 把 probe 结果并进目录,模拟核心的 mergeCapabilities。 */
function merged(
  adapter: ReturnType<typeof createCcxtExchangeAdapter>,
  probe: Awaited<ReturnType<typeof adapter.probe>>,
): ExchangeCapabilitySettings[] {
  return adapter.capabilities.map((capability) => {
    const hit = probe.capabilities.find((one) => one.id === capability.id);
    return {
      ...capability,
      available: hit?.available ?? false,
      ...(hit?.state === undefined ? {} : { state: hit.state }),
      ...(hit?.message === undefined ? {} : { message: hit.message }),
    };
  });
}

describe('适配器目录', () => {
  it('id/label/模式/执行器/凭据字段/能力目录', () => {
    const adapter = createCcxtExchangeAdapter(INFO, { load: async () => fakeExchange() });
    expect(adapter.id).toBe('gate');
    expect(adapter.label).toBe('Gate');
    expect(adapter.modes).toEqual(['live', 'testnet']);
    expect(adapter.executorIds).toEqual([
      'paper:ccxt.gate:inverse-usdt',
      'live:ccxt.gate:inverse-usdt',
      'testnet:ccxt.gate:inverse-usdt',
      'paper:ccxt.gate:linear-usdt',
      'live:ccxt.gate:linear-usdt',
      'testnet:ccxt.gate:linear-usdt',
      'paper:ccxt.gate:spot',
      'live:ccxt.gate:spot',
      'testnet:ccxt.gate:spot',
    ]);
    expect(adapter.credentialFields.map((field) => [field.key, field.required, field.secret])).toEqual([
      ['apiKey', true, false],
      ['secret', true, true],
      ['password', true, true],
    ]);
    expect(adapter.capabilities.map((capability) => capability.id)).toEqual([
      'spot-data', 'perp-data', 'spot-account', 'perp-account',
    ]);
  });

  it('不支持 testnet 时只有 live', () => {
    const adapter = createCcxtExchangeAdapter({ ...INFO, sandbox: false }, { load: async () => fakeExchange() });
    expect(adapter.modes).toEqual(['live']);
  });

  it('执行器 id 与 M4 共用同一个拼法', () => {
    expect(executorIdFor('okx', 'linear-usdt', 'live')).toBe('live:ccxt.okx:linear-usdt');
    expect(executorIdFor('okx', 'linear-usdt', 'testnet')).toBe('testnet:ccxt.okx:linear-usdt');
  });
});

describe('probe', () => {
  it('无凭据:行情可用,账户需要 Key', async () => {
    const adapter = createCcxtExchangeAdapter(INFO, { load: async () => fakeExchange() });
    const result = await adapter.probe(probeInput());
    const byId = Object.fromEntries(result.capabilities.map((one) => [one.id, one]));
    expect(byId['spot-data']?.available).toBe(true);
    expect(byId['perp-data']?.available).toBe(true);
    expect(byId['spot-account']).toMatchObject({ available: false, state: 'unauthorized' });
    expect(byId['perp-account']).toMatchObject({ available: false, state: 'unauthorized' });
    expect(result.meta).toEqual({ spot: true, perp: true });
  });

  it('有凭据且 fetchBalance 成功:账户 connected', async () => {
    const fetchBalance = vi.fn(async () => ({ total: { USDT: 1 } }));
    const adapter = createCcxtExchangeAdapter(INFO, {
      load: async () => fakeExchange({ fetchBalance }),
    });
    const result = await adapter.probe(probeInput({ credentials: { apiKey: 'k', secret: 's', password: 'p' } }));
    expect(fetchBalance).toHaveBeenCalledTimes(1);
    expect(result.capabilities.filter((one) => one.id.endsWith('-account')).map((one) => one.state))
      .toEqual(['connected', 'connected']);
  });

  it('Key 被拒:账户 unauthorized;网络错:unreachable', async () => {
    const load = async () => fakeExchange({
      async fetchBalance() { throw new Error('Invalid API-key, please check'); },
    });
    const denied = await createCcxtExchangeAdapter(INFO, { load }).probe(probeInput({ credentials: { apiKey: 'k', secret: 's', password: 'p' } }));
    expect(denied.capabilities.find((one) => one.id === 'spot-account')?.state).toBe('unauthorized');

    const network = await createCcxtExchangeAdapter(INFO, {
      load: async () => fakeExchange({ async fetchBalance() { throw new Error('ETIMEDOUT'); } }),
    }).probe(probeInput({ credentials: { apiKey: 'k', secret: 's', password: 'p' } }));
    expect(network.capabilities.find((one) => one.id === 'spot-account')?.state).toBe('unreachable');
  });

  it('testnet 切沙箱并带 sandbox 配置', async () => {
    const setSandboxMode = vi.fn();
    const load = vi.fn(async (_id: string, _fetch: unknown, _config?: unknown) => fakeExchange({ setSandboxMode }));
    const adapter = createCcxtExchangeAdapter(INFO, { load });
    await adapter.probe(probeInput({ mode: 'testnet' }));
    expect(setSandboxMode).toHaveBeenCalledWith(true);
    expect(load.mock.calls[0]?.[2]).toMatchObject({ sandbox: true });
  });

  it('加载失败/目录失败都不抛,折进能力', async () => {
    const broken = createCcxtExchangeAdapter(INFO, { load: async () => { throw new Error('没有 ccxt'); } });
    const failed = await broken.probe(probeInput());
    expect(failed.capabilities.every((one) => !one.available)).toBe(true);
    expect(failed.capabilities[0]?.message).toContain('没有 ccxt');

    const noMarkets = createCcxtExchangeAdapter(INFO, {
      load: async () => fakeExchange({ markets: undefined, async loadMarkets() { throw new Error('目录 500'); } }),
    });
    const noData = await noMarkets.probe(probeInput());
    expect(noData.capabilities.every((one) => !one.available)).toBe(true);
    expect(noData.capabilities.find((one) => one.id === 'spot-account')?.state).toBe('unreachable');
  });
});

describe('cards', () => {
  it('可用能力 → 账户卡 + 数据源卡;baseUrl 来自发现', async () => {
    const adapter = createCcxtExchangeAdapter(INFO, { load: async () => fakeExchange() });
    const probe = await adapter.probe(probeInput({ credentials: { apiKey: 'k', secret: 's', password: 'p' } }));
    const cards = adapter.cards({
      connectionId: 'conn', label: 'My Gate', mode: 'live',
      capabilities: merged(adapter, probe), probeMeta: probe.meta,
    });
    expect(cards.accounts).toEqual([
      { market: 'spot', label: 'My Gate · Spot', executorId: 'live:ccxt.gate:spot', state: 'connected' },
      { market: 'perp', label: 'My Gate · Perp', executorId: 'live:ccxt.gate:linear-usdt', state: 'connected' },
    ]);
    expect(cards.sources).toEqual([
      { market: 'spot', label: 'My Gate · Spot', baseUrl: 'https://gate.test/api' },
      { market: 'perp', label: 'My Gate · Perp', baseUrl: 'https://gate.test/api' },
    ]);
  });

  it('meta 说没有 perp 时不出 perp 卡', async () => {
    const adapter = createCcxtExchangeAdapter(INFO, {
      load: async () => fakeExchange({
        markets: { 'BTC/USDT': { symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true, active: true } },
      }),
    });
    const probe = await adapter.probe(probeInput({ credentials: { apiKey: 'k', secret: 's', password: 'p' } }));
    const cards = adapter.cards({
      connectionId: 'conn', label: 'My Gate', mode: 'live',
      capabilities: merged(adapter, probe), probeMeta: probe.meta,
    });
    expect(cards.accounts.map((one) => one.market)).toEqual(['spot']);
    expect(cards.sources.map((one) => one.market)).toEqual(['spot']);
  });
});

describe('venue', () => {
  it('派生源 id 与 ccxt 交易所 id 分开', () => {
    const adapter = createCcxtExchangeAdapter(INFO);
    const source: ExchangeSourceSettings = {
      id: 'gate_perp_abc', label: 'My Gate · Perp', baseUrl: 'https://gate.test/api',
      enabled: true, proxy: { mode: 'global', url: '' }, connectionId: 'abc',
      exchangeId: 'gate', market: 'perp',
    };
    const venue = adapter.venue(source);
    expect(venue?.id).toBe('gate_perp_abc');
    // provider 段也是公共身份(命名空间里的 venue id),不泄漏上游 id。
    expect(venue?.provider).toBe('gate_perp_abc');
    expect(venue?.maxLimit).toBe(1000);
  });
});

describe('CCXT 环境隔离', () => {
  it.each([undefined, () => { throw new Error('secret-in-error'); }])('沙盒切换缺失或抛错时不发送探针', async (setSandboxMode) => {
    const loadMarkets = vi.fn();
    const fetchBalance = vi.fn();
    const close = vi.fn();
    const adapter = createCcxtExchangeAdapter(INFO, {
      load: async () => fakeExchange({ markets: undefined, setSandboxMode, loadMarkets, fetchBalance, close }),
    });
    const result = await adapter.probe(probeInput({ mode: 'testnet', credentials: { apiKey: 'k', secret: 's', password: 'p' } }));
    expect(result.capabilities.every((cap) => !cap.available)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('secret-in-error');
    expect(loadMarkets).not.toHaveBeenCalled();
    expect(fetchBalance).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it('同名连接按交易所与环境隔离，删除单个目标只影响本记录', async () => {
    const db = new Map<string, Readonly<Record<string, string>>>();
    const store = (id: string) => createCcxtExchangeAdapter({ ...INFO, id }, {
      credentialStore: ({ idOf }) => ({
        async read(target) { return db.get(idOf!(target)); },
        async write(target, values) { db.set(idOf!(target), values); },
        async remove(target) { db.delete(idOf!(target)); },
      }),
    }).credentials!;
    const gate = store('gate');
    const live = { id: 'abc', mode: 'live' } as const;
    const testnet = { id: 'abc', mode: 'testnet' } as const;
    await gate.write(live, { apiKey: 'first' });
    await gate.write(testnet, { apiKey: 'second' });
    expect(await store('okx').read(live)).toBeUndefined();
    expect(await gate.read({ ...live, connectionId: 'abc', id: 'managed' })).toEqual({ apiKey: 'first' });
    await gate.remove(live);
    expect(await gate.read(live)).toBeUndefined();
    expect(await gate.read(testnet)).toEqual({ apiKey: 'second' });
  });
});
