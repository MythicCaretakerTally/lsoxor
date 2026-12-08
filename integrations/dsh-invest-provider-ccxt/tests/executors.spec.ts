// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { EgressFetch, ExecutorScope, OrderIntent, RestingOrder, TradingAccount } from 'dsh-invest';
import type { CcxtExchangeInfo } from '../src/host/discovery.ts';
import { ccxtExecutorMarkets, createCcxtExecutor, createCcxtExecutorFactory } from '../src/host/executors.ts';
import type { CcxtExchangeLike, CcxtFetch } from '../src/host/venue.ts';

const NOW = 1_700_000_000_000;
const INFO: CcxtExchangeInfo = {
  id: 'gate',
  timeframes: ['1h'],
  hasFetchOHLCV: true,
  sandbox: true,
  marketTypes: ['inverse-usd', 'linear-usdt', 'spot'],
  spot: true,
  perp: true,
  has: {
    createOrder: true,
    createStopOrder: true,
    createStopLimitOrder: true,
    createStopMarketOrder: true,
    createTakeProfitOrder: true,
    createTrailingPercentOrder: true,
    createPostOnlyOrder: true,
    cancelOrder: true,
    fetchBalance: true,
    fetchPositions: true,
    fetchOrders: true,
    fetchMyTrades: true,
    setLeverage: true,
    setMarginMode: true,
  },
  requiredCredentials: ['apiKey', 'secret'],
  rateLimitMs: 200,
  apiUrl: 'https://gate.test/api',
};

const egress: EgressFetch = async () => ({
  ok: true,
  status: 200,
  json: async () => ({}),
  text: async () => '',
});

const ACCOUNT = {
  id: 'acc-1',
  mode: 'live',
  connectionId: 'conn-1',
  market: 'spot',
} as unknown as TradingAccount;

function scope(accountMode: 'live' | 'testnet' = 'live'): ExecutorScope {
  return {
    root: '/tmp/ccxt-exec',
    egress: async () => egress,
    now: () => NOW,
    credentialStore: () => { throw new Error('paper executor should not read credentials'); },
    // 账户模式由 executor 自己读,这里只用于构造 testnet 账户。
    ...(accountMode === 'testnet' ? {} : {}),
  };
}

function fakeExchange(overrides: Partial<CcxtExchangeLike> = {}): CcxtExchangeLike {
  return {
    markets: {
      'BTC/USDT': { symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true },
      'BTC/USDT:USDT': { symbol: 'BTC/USDT:USDT', base: 'BTC', quote: 'USDT', swap: true, linear: true, settle: 'USDT', contractSize: 1 },
    },
    async loadMarkets() { return this.markets; },
    async fetchOHLCV() { return []; },
    async createOrder() {
      return { id: 'v1', clientOrderId: 'c1', status: 'open', amount: 1, filled: 0, cost: 0 };
    },
    async fetchOrder() {
      return { id: 'v1', status: 'closed', filled: 1, cost: 100, fee: { cost: 0.1, currency: 'USDT' } };
    },
    async fetchOpenOrders() {
      return [{ id: 'v1', clientOrderId: 'c1', symbol: 'BTC/USDT', side: 'buy', amount: 2, price: 100, filled: 0.5 }];
    },
    async cancelOrder() { return {}; },
    async fetchBalance() { return { total: { USDT: 100, BTC: 0.5 } }; },
    async fetchTicker() { return { last: 20_000 }; },
    async fetchPositions() {
      return [{
        symbol: 'BTC/USDT:USDT', contracts: 2, contractSize: 1, side: 'short',
        entryPrice: 100, markPrice: 110, notional: 220, liquidationPrice: 150,
        leverage: 5, marginMode: 'cross',
      }];
    },
    async fetchFundingRate() {
      return { fundingRate: 0.0001, markPrice: 100, nextFundingTime: NOW + 3_600_000 };
    },
    setSandboxMode: vi.fn(),
    amountToPrecision: (_symbol, amount) => String(amount),
    priceToPrecision: (_symbol, price) => String(price),
    ...overrides,
  };
}

function limitIntent(): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 'session-1', accountId: 'acc-1', instrument: { venue: 'gate', ticker: 'BTC/USDT' },
    side: 'buy', qty: 1, basis: 'test', type: 'limit', limitPrice: 100,
  } as OrderIntent;
}

function marketIntent(): OrderIntent {
  return {
    clientOrderId: 'c2', executorSessionId: 'session-1', accountId: 'acc-1', instrument: { venue: 'gate', ticker: 'BTC/USDT' },
    side: 'buy', qty: 1, basis: 'test', type: 'market', referencePrice: 100,
  } as OrderIntent;
}

const credentials = { apiKey: 'key', secret: 'secret' };

/** 测试里的凭据面：值固定，不落盘。 */
function credentialStore(values: Record<string, string> = credentials) {
  return {
    async read() { return values; },
    async write() { /* no-op */ },
    async remove() { /* no-op */ },
  };
}

describe('执行器工厂', () => {
  it('id 带 mode 与真实 marketType,venue 指回交易所', () => {
    const factory = createCcxtExecutorFactory(INFO, 'linear-usdt', 'live', { load: async () => fakeExchange(), credentials: credentialStore() });
    expect(factory.id).toBe('live:ccxt.gate:linear-usdt');
    expect(factory.venue).toBe('ccxt.gate');
    const executor = factory.create(scope());
    expect(executor.id).toBe('live:ccxt.gate:linear-usdt');
    expect(executor.venue).toBe('ccxt.gate');
    expect(executor.market).toBe('perp');
    expect(executor.mode).toBe('live');
    expect(executor.modes).toEqual(['live']);
    expect(executor).toMatchObject({
      accountKind: 'derivative', supportsLeverage: true, supportsShort: true, settleCurrency: 'USDT',
    });
  });

  it('同一实现的 live 与 testnet 是两个 id;testnet 出厂即沙箱', async () => {
    const load = vi.fn(async (_id: string, _fetch: unknown, _config?: unknown) => fakeExchange({
      setSandboxMode: vi.fn(),
      createOrder: async () => ({ id: 'v5', status: 'closed', filled: 1, amount: 1, cost: 100 }),
    }));
    const live = createCcxtExecutorFactory(INFO, 'spot', 'live', { load, credentials: credentialStore() });
    const testnet = createCcxtExecutorFactory(INFO, 'spot', 'testnet', { load, credentials: credentialStore() });
    expect(live.id).not.toBe(testnet.id);
    expect(live.id).toBe('live:ccxt.gate:spot');
    expect(testnet.id).toBe('testnet:ccxt.gate:spot');
    expect(live.create(scope()).modes).toEqual(['live']);
    expect(testnet.create(scope()).modes).toEqual(['testnet']);

    const executor = testnet.create(scope());
    expect(executor.venue).toBe('ccxt.gate');
    await executor.place(limitIntent(), { ...ACCOUNT, mode: 'testnet' } as TradingAccount);
    expect(load.mock.calls[0]?.[2]).toMatchObject({ sandbox: true });
  });
});

describe('ccxtExecutorMarkets:真实市场身份', () => {
  it('只支持 spot 的交易所只有 spot', () => {
    expect(ccxtExecutorMarkets({ ...INFO, marketTypes: ['spot'] })).toEqual(['spot']);
  });

  it('只有反向永续的交易所只有 inverse-<settle>', () => {
    expect(ccxtExecutorMarkets({ ...INFO, marketTypes: ['inverse-usd'] })).toEqual(['inverse-usd']);
  });

  it('spot + linear + inverse 三条都在', () => {
    expect(ccxtExecutorMarkets(INFO)).toEqual(['inverse-usd', 'linear-usdt', 'spot']);
  });

  it('没有市场证据时一条都不注册', () => {
    expect(ccxtExecutorMarkets({ ...INFO, marketTypes: [] })).toEqual([]);
  });
});

describe('place', () => {
  it('限价未成交 → RestingOrder;参数带 clientOrderId', async () => {
    const createOrder = vi.fn(async () => ({ id: 'v1', status: 'open', amount: 1, filled: 0 }));
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange({ createOrder }) });
    const result = await executor.place(limitIntent(), ACCOUNT) as RestingOrder;
    expect(result).toMatchObject({
      resting: true, type: 'limit', clientOrderId: 'c1', accountId: 'acc-1',
      instrument: { venue: 'gate', ticker: 'BTC/USDT' }, side: 'buy', qty: 1, price: 100, filledQty: 0, venueOrderId: 'v1',
    });
    expect(createOrder).toHaveBeenCalledWith('BTC/USDT', 'limit', 'buy', 1, 100, { clientOrderId: 'c1' });
  });

  it('限价成交 → 成交流水(含手续费)', async () => {
    const createOrder = vi.fn(async () => ({
      id: 'v9', status: 'closed', amount: 1, filled: 1, average: 100, cost: 100, fee: { cost: 0.1, currency: 'USDT' },
    }));
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange({ createOrder }) });
    const result = await executor.place(limitIntent(), ACCOUNT);
    expect(result).toMatchObject({
      clientOrderId: 'c1', accountId: 'acc-1', instrument: { venue: 'gate', ticker: 'BTC/USDT' }, side: 'buy',
      qty: 1, price: 100, notional: 100, feeNotional: 0.1, venueOrderId: 'v9', at: NOW,
    });
  });

  it('市价部分成交 → 按已成交部分入账,不返回挂单', async () => {
    const createOrder = vi.fn(async () => ({ id: 'v2', status: 'open', amount: 1, filled: 0.4, cost: 40, average: 100 }));
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange({ createOrder }) });
    const result = await executor.place(marketIntent(), ACCOUNT);
    expect(result).toMatchObject({ qty: 0.4, price: 100, notional: 40 });
  });

  it('限价止损带 stopPrice;perp 会先设杠杆', async () => {
    const createOrder = vi.fn(async () => ({ id: 'v3', status: 'open', amount: 1, filled: 0 }));
    const setLeverage = vi.fn(async () => ({}));
    const executor = createCcxtExecutor({ credentials: credentialStore(),
      info: INFO, market: 'linear-usdt', mode: 'live', scope: scope(),
      load: async () => fakeExchange({ createOrder, setLeverage }),
    });
    const intent = { ...limitIntent(), instrument: { venue: 'ccxt.gate', ticker: 'BTC/USDT:USDT' }, stopPrice: 95, leverage: 5 } as OrderIntent;
    await executor.place(intent, ACCOUNT);
    expect(setLeverage).toHaveBeenCalledWith(5, 'BTC/USDT:USDT');
    expect(createOrder).toHaveBeenCalledWith('BTC/USDT:USDT', 'limit', 'buy', 1, 100, { clientOrderId: 'c1', stopLossPrice: 95 });
  });

  it('条件市价单保持挂单，并把 trigger/trailing 放进 params', async () => {
    const createOrder = vi.fn(async () => ({ id: 'v4', status: 'open', amount: 1, filled: 0 }));
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'linear-usdt', mode: 'live', scope: scope(), load: async () => fakeExchange({ createOrder }) });
    const stop = await executor.place({
      ...marketIntent(), instrument: { venue: 'ccxt.gate', ticker: 'BTC/USDT:USDT' }, stopPrice: 95, stopKind: 'stop',
    } as OrderIntent, ACCOUNT) as { resting?: boolean; entryType?: string };
    expect(createOrder).toHaveBeenLastCalledWith('BTC/USDT:USDT', 'market', 'buy', 1, undefined, { clientOrderId: 'c2', stopLossPrice: 95 });
    expect(stop).toMatchObject({ resting: true, entryType: 'stop-market' });

    const trail = await executor.place({
      ...marketIntent(), instrument: { venue: 'ccxt.gate', ticker: 'BTC/USDT:USDT' }, trailingStop: { percent: 1.5, activationPrice: 110 },
    } as OrderIntent, ACCOUNT) as { resting?: boolean; entryType?: string };
    expect(createOrder).toHaveBeenLastCalledWith('BTC/USDT:USDT', 'market', 'buy', 1, undefined, {
      clientOrderId: 'c2', trailingPercent: 1.5, trailingTriggerPrice: 110,
    });
    expect(trail).toMatchObject({ resting: true, entryType: 'trailing-stop' });
  });

  it('缺少必需凭据时拒绝，并带 unauthorized 封闭码', async () => {
    const executor = createCcxtExecutor({
      credentials: credentialStore({ apiKey: 'key' }),
      info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange(),
    });
    await expect(executor.place(limitIntent(), ACCOUNT))
      .rejects.toMatchObject({ code: 'unauthorized', message: 'ccxt-credentials-missing' });
  });

  it('执行器没有实现的方法/未成交/坏响应都带封闭码', async () => {
    const noCreate = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange({ createOrder: undefined }) });
    await expect(noCreate.place(limitIntent(), ACCOUNT))
      .rejects.toMatchObject({ code: 'not-covered' });

    const unfilled = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange() });
    await expect(unfilled.place(marketIntent(), ACCOUNT))
      .rejects.toMatchObject({ code: 'rejected', message: 'ccxt-order-not-filled' });

    const noFetchOrder = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange({ fetchOrder: undefined }) });
    await expect(noFetchOrder.orderStatus!(ACCOUNT, { clientOrderId: 'c1', venueOrderId: 'v1' } as never))
      .rejects.toMatchObject({ code: 'not-covered' });

    const noBalance = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange({ fetchBalance: undefined }) });
    await expect(noBalance.snapshot!(ACCOUNT))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('testnet:加载配置带 sandbox,并切沙箱', async () => {
    const setSandboxMode = vi.fn();
    const load = vi.fn(async (_id: string, _fetch: unknown, _config?: unknown) => fakeExchange({
      setSandboxMode,
      createOrder: async () => ({ id: 'v4', status: 'closed', filled: 1, amount: 1, cost: 100 }),
    }));
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'testnet', scope: scope('testnet'), load });
    const account = { ...ACCOUNT, mode: 'testnet' } as TradingAccount;
    await executor.place(limitIntent(), account);
    expect(load.mock.calls[0]?.[2]).toMatchObject({ sandbox: true });
    expect(setSandboxMode).toHaveBeenCalledWith(true);
  });

  it('缓存的客户端不钉死第一次解析出来的出站面', async () => {
    const seen: string[] = [];
    let current = 'A';
    const load = vi.fn(async (_id: string, fetchImpl: CcxtFetch) => fakeExchange({
      async createOrder() {
        await fetchImpl('https://gate.test/order');
        return { id: 'v1', status: 'closed', filled: 1, amount: 1, cost: 100 };
      },
    }));
    const executor = createCcxtExecutor({ credentials: credentialStore(),
      info: INFO,
      market: 'spot',
      mode: 'live',
      scope: {
        root: '/tmp/ccxt-exec',
        egress: async (): Promise<EgressFetch> => async () => {
          seen.push(current);
          return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
        },
        now: () => NOW,
        credentialStore: () => { throw new Error('paper executor should not read credentials'); },
      },
      load,
    });

    await executor.place(limitIntent(), ACCOUNT);
    // 用户在这两单之间改了代理:下一单必须走新端口,不能沿用加载时那一条。
    current = 'B';
    await executor.place(limitIntent(), ACCOUNT);

    expect(load).toHaveBeenCalledTimes(1); // 客户端按账户复用(不是每单重建)
    expect(seen).toEqual(['A', 'B']); // 但出站面每单现解析
  });
});

describe('订单同步', () => {
  it('orderStatus 映射成交状态', async () => {
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange() });
    const order: RestingOrder = {
      resting: true, clientOrderId: 'c1', accountId: 'acc-1', instrument: { venue: 'gate', ticker: 'BTC/USDT' },
      side: 'buy', type: 'limit', qty: 1, price: 100, filledQty: 0, createdAt: NOW, venueOrderId: 'v1',
    };
    await expect(executor.orderStatus!(ACCOUNT, order)).resolves.toEqual({
      status: 'filled', filledQty: 1, filledNotional: 100, feeNotional: 0.1, venueOrderId: 'v1',
    });
  });

  it('openOrders 映射成核心能读的形状', async () => {
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange() });
    await expect(executor.openOrders!(ACCOUNT)).resolves.toEqual([{
      id: 'v1', orderId: 'v1', venueOrderId: 'v1', clientOrderId: 'c1', side: 'buy', qty: 2, price: 100, filledQty: 0.5,
      instrument: { venue: 'ccxt.gate', ticker: 'BTC/USDT', market: 'spot' },
    }]);
  });

  it('cancel 按 clientOrderId 找到交易所订单', async () => {
    const cancelOrder = vi.fn(async () => ({ status: 'canceled' }));
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange({ cancelOrder }) });
    await expect(executor.cancel!(ACCOUNT, 'c1')).resolves.toBe(true);
    expect(cancelOrder).toHaveBeenCalledWith('v1', 'BTC/USDT');
    await expect(executor.cancel!(ACCOUNT, 'nope')).resolves.toBe(false);
  });
});

describe('snapshot / funding / probe / reconcile', () => {
  it('现货:稳定币算现金,其它资产按 ticker 估值', async () => {
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange() });
    await expect(executor.snapshot!(ACCOUNT)).resolves.toEqual({
      cash: 100,
      positions: [{ instrument: { venue: 'ccxt.gate', ticker: 'BTC/USDT', market: 'spot' }, qty: 0.5, avgPrice: 20_000, markPrice: 20_000, notional: 10_000 }],
    });
  });

  it('fetchBalance 给了 free/used 时映射为 availableCash / frozenCash', async () => {
    const executor = createCcxtExecutor({
      credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(),
      load: async () => fakeExchange({
        async fetchBalance() { return { total: { USDT: 100 }, free: { USDT: 70 }, used: { USDT: 30 } }; },
      }),
    });
    await expect(executor.snapshot!(ACCOUNT)).resolves.toMatchObject({
      cash: 100, availableCash: 70, frozenCash: 30,
    });
  });

  it('永续:持仓取 fetchPositions，未报权益时保留缺省', async () => {
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'linear-usdt', mode: 'live', scope: scope(), load: async () => fakeExchange() });
    await expect(executor.snapshot!(ACCOUNT)).resolves.toEqual({
      cash: 100,
      positions: [{
        instrument: { venue: 'ccxt.gate', ticker: 'BTC/USDT:USDT', market: 'linear-usdt' }, qty: -2, avgPrice: 100, markPrice: 110, notional: 220,
        liquidationPrice: 150, leverage: 5, marginMode: 'cross',
      }],
    });
  });


  it('probe:成功 connected,Key 错 unauthorized,网络错 unreachable', async () => {
    const ok = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange() });
    await expect(ok.probe!(ACCOUNT)).resolves.toEqual({ state: 'connected' });

    const denied = createCcxtExecutor({ credentials: credentialStore(),
      info: INFO, market: 'spot', mode: 'live', scope: scope(),
      load: async () => fakeExchange({ async fetchBalance() { throw new Error('Invalid API-key'); } }),
    });
    await expect(denied.probe!(ACCOUNT)).resolves.toMatchObject({ state: 'unauthorized' });

    const network = createCcxtExecutor({ credentials: credentialStore(),
      info: INFO, market: 'spot', mode: 'live', scope: scope(),
      load: async () => fakeExchange({ async fetchBalance() { throw new Error('ETIMEDOUT'); } }),
    });
    await expect(network.probe!(ACCOUNT)).resolves.toMatchObject({ state: 'unreachable' });
  });

  it('reconcile 失败不抛,折成 ok:false', async () => {
    const executor = createCcxtExecutor({ credentials: credentialStore(),
      info: INFO, market: 'spot', mode: 'live', scope: scope(),
      load: async () => fakeExchange({ async fetchBalance() { throw new Error('boom'); } }),
    });
    await expect(executor.reconcile!(ACCOUNT)).resolves.toMatchObject({ ok: false });
  });
});

describe('CCXT 账户边界', () => {
  it('账户模式与执行器不匹配或沙盒失效均不发单', async () => {
    const createOrder = vi.fn();
    const load = vi.fn(async () => fakeExchange({ createOrder, setSandboxMode: undefined }));
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'testnet', scope: scope(), load });
    await expect(executor.place(limitIntent(), ACCOUNT)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(load).not.toHaveBeenCalled();
    await expect(executor.place(limitIntent(), { ...ACCOUNT, mode: 'testnet' })).rejects.toMatchObject({ message: 'ccxt-sandbox-unavailable' });
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('换密钥或连接时重建客户端，旧密钥尾号相同也不复用', async () => {
    const values = { ...credentials };
    const load = vi.fn(async () => fakeExchange());
    const executor = createCcxtExecutor({ credentials: credentialStore(values), info: INFO, market: 'spot', mode: 'live', scope: scope(), load });
    await executor.snapshot!(ACCOUNT);
    values.secret = 'rotated';
    await executor.snapshot!(ACCOUNT);
    await executor.snapshot!({ ...ACCOUNT, connectionId: 'conn-2' });
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe('合约金额与快照', () => {
  it.each([
    { market: 'linear-usdt', ticker: 'BTC/USDT:USDT', quote: 'USDT', settle: 'USDT', size: 0.001, expected: 100 },
    { market: 'inverse-btc', ticker: 'BTC/USD:BTC', quote: 'USD', settle: 'BTC', size: 100, expected: 200 },
  ])('$market 按张下单并按报价币计名义金额', async ({ market, ticker, quote, settle, size, expected }) => {
    const inverse = market.startsWith('inverse');
    const createOrder = vi.fn(async () => ({
      id: 'v1', status: 'closed', filled: 2, average: 50000, cost: inverse ? 0.004 : 100,
      fee: { cost: 0.00001, currency: 'BTC' },
    }));
    const exchange = fakeExchange({
      markets: { [ticker]: {
        symbol: ticker, base: 'BTC', quote, settle, swap: true, inverse, linear: !inverse,
        contractSize: size, limits: { amount: { min: 1, max: 10 } },
      } },
      createOrder,
      fetchBalance: async () => ({ total: { BTC: 0.1, USDT: 400 }, free: { BTC: 0.08, USDT: 300 } }),
      fetchPositions: async () => [{ symbol: ticker, side: 'short', contracts: 2, contractSize: size, markPrice: 50000, entryPrice: 40000 }],
    });
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market, mode: 'live', scope: scope(), load: async () => exchange });
    const intent = { ...marketIntent(), qty: 2, referencePrice: 50000, instrument: { venue: 'ccxt.gate', market, ticker } } as OrderIntent;
    expect(await executor.orderForm!({ account: ACCOUNT, ticker })).toMatchObject({
      currency: quote, quantity: { unit: 'contract', contractSize: size, inverse }, settlement: { currency: settle },
    });
    expect(await executor.riskNotional!(ticker, 'sell', 2, 50000, ACCOUNT)).toBe(expected);
    expect(await executor.previewOrder!(intent, ACCOUNT)).toMatchObject({ qty: 2, notional: expected });
    expect(await executor.place(intent, ACCOUNT)).toMatchObject({ qty: 2, notional: expected, price: 50000, feeNotional: 0.5 });
    const snapshot = await executor.snapshot!(ACCOUNT);
    expect(snapshot).toMatchObject({
      cash: inverse ? 0.1 : 400, availableCash: inverse ? 0.08 : 300, positions: [{ qty: -2, notional: expected }],
    });
    expect(snapshot).not.toHaveProperty('equity');
    expect(snapshot).not.toHaveProperty('frozenCash');
    await expect(executor.place({ ...intent, qty: 11 }, ACCOUNT)).rejects.toMatchObject({ message: 'order-too-large' });
    expect(createOrder).toHaveBeenCalledOnce();
  });

  it('不同稳定币按市场汇率估值，不把外币余额直接累加', async () => {
    const exchange = fakeExchange({
      fetchBalance: async () => ({ total: { USDT: 10, USDC: 100 } }),
      fetchTicker: async () => ({ last: 0.95 }),
    });
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => exchange });
    expect(await executor.snapshot!(ACCOUNT)).toMatchObject({ cash: 10, positions: [{ qty: 100, notional: 95 }] });
  });

  it('撤单回执未确认且查单显示已成交时，不报告撤销成功', async () => {
    const executor = createCcxtExecutor({ credentials: credentialStore(), info: INFO, market: 'spot', mode: 'live', scope: scope(), load: async () => fakeExchange() });
    expect(await executor.cancel!(ACCOUNT, 'c1')).toBe(false);
  });
});
