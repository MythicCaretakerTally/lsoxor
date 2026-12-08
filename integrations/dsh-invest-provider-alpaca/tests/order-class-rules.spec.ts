// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { OrderIntent, ProviderCredentials, RestingOrder, TradingAccount } from 'dsh-invest';
import { alpacaOrderBody, createAlpacaExecutor, type AlpacaFetch } from '../src/host/executor.ts';
import { approved } from './preflight.ts';

const intent = (overrides: Partial<OrderIntent>): OrderIntent => ({
  clientOrderId: 'co-1', executorSessionId: 's', accountId: 'acc-1',
  instrument: { venue: 'alpaca', ticker: 'AAPL', market: 'stock' },
  side: 'buy', qty: 2, basis: 'test', type: 'limit', limitPrice: 100,
  ...overrides,
} as OrderIntent);

describe('条件单组腿价的合法性', () => {
  it('止盈必须优于止损：买份止盈在上、卖单反之', () => {
    expect(alpacaOrderBody(intent({ orderClass: 'bracket', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 } }), 'AAPL'))
      .toMatchObject({ order_class: 'bracket' });
    expect(alpacaOrderBody(intent({
      side: 'sell', orderClass: 'bracket', takeProfit: { limitPrice: 90 }, stopLoss: { stopPrice: 110 },
    }), 'AAPL')).toMatchObject({ order_class: 'bracket' });
    expect(() => alpacaOrderBody(intent({
      orderClass: 'bracket', takeProfit: { limitPrice: 90 }, stopLoss: { stopPrice: 110 },
    }), 'AAPL')).toThrowError(/take-profit-stop-order-invalid/);
    expect(() => alpacaOrderBody(intent({
      side: 'sell', orderClass: 'bracket', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90 },
    }), 'AAPL')).toThrowError(/take-profit-stop-order-invalid/);
  });

  it('止损限价要在触发价正确一侧；止损离限价至少 0.01', () => {
    expect(alpacaOrderBody(intent({
      orderClass: 'bracket', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90, limitPrice: 89 },
    }), 'AAPL')['stop_loss']).toEqual({ stop_price: '90', limit_price: '89' });
    expect(() => alpacaOrderBody(intent({
      orderClass: 'bracket', takeProfit: { limitPrice: 110 }, stopLoss: { stopPrice: 90, limitPrice: 91 },
    }), 'AAPL')).toThrowError(/stop-limit-order-invalid/);
    expect(alpacaOrderBody(intent({
      limitPrice: 0.5, orderClass: 'bracket', takeProfit: { limitPrice: 0.8 }, stopLoss: { stopPrice: 0.49 },
    }), 'AAPL')['stop_loss']).toEqual({ stop_price: '0.49' });
    expect(() => alpacaOrderBody(intent({
      limitPrice: 0.5, orderClass: 'bracket', takeProfit: { limitPrice: 0.8 }, stopLoss: { stopPrice: 0.495 },
    }), 'AAPL')).toThrowError(/stop-loss-threshold/);
  });

  it('OCO 的顶层单本身是出场方向：卖 OCO 止盈在上，买 OCO 止盈在下', () => {
    expect(alpacaOrderBody(intent({
      side: 'sell', limitPrice: 301, orderClass: 'oco', takeProfit: { limitPrice: 301 }, stopLoss: { stopPrice: 299 },
    }), 'AAPL')).toMatchObject({ order_class: 'oco', take_profit: { limit_price: '301' }, stop_loss: { stop_price: '299' } });
    expect(alpacaOrderBody(intent({
      side: 'buy', limitPrice: 298, orderClass: 'oco', takeProfit: { limitPrice: 298 }, stopLoss: { stopPrice: 299 },
    }), 'AAPL')).toMatchObject({ order_class: 'oco' });
    expect(() => alpacaOrderBody(intent({
      side: 'sell', limitPrice: 301, orderClass: 'oco', takeProfit: { limitPrice: 301 }, stopLoss: { stopPrice: 310 },
    }), 'AAPL')).toThrowError(/take-profit-stop-order-invalid/);
  });

  it('追踪止损的激活价 Alpaca 不支持，不再静默丢弃', () => {
    expect(() => alpacaOrderBody(intent({
      type: 'market', referencePrice: 100, trailingStop: { percent: 5, activationPrice: 105 },
    }), 'AAPL')).toThrowError(/trailing-activation-unsupported/);
  });
});

const credentials: ProviderCredentials = {
  async read() { return { apiKey: 'k', apiSecret: 's' }; },
  async write() {},
  async remove() {},
};
const account: TradingAccount = {
  id: 'acc-1', label: 'Alpaca', executorId: 'testnet:alpaca:stock', mode: 'testnet',
  defaultRiskRuleId: 'r', createdAt: 1, updatedAt: 2,
};
const resting = (overrides: Partial<RestingOrder> = {}): RestingOrder => ({
  resting: true, clientOrderId: 'co-1', accountId: 'acc-1',
  instrument: { venue: 'alpaca', ticker: 'AAPL', market: 'stock' },
  side: 'sell', type: 'limit', qty: 2, price: 110, filledQty: 0, createdAt: 1,
  ...overrides,
});

function fetchWithOrder(orderOverrides: Record<string, unknown>) {
  const fetch: AlpacaFetch = async (url, init) => {
    const method = init?.method ?? 'GET';
    const body = method === 'PATCH' ? { message: 'should not be called' } : {
      id: 'leg-1', client_order_id: 'co-1', symbol: 'AAPL', side: 'sell', type: 'limit', status: 'new',
      qty: '2', filled_qty: '0', filled_avg_price: null, limit_price: '110', time_in_force: 'day',
      created_at: '2026-12-22T10:00:00Z', ...orderOverrides,
    };
    return { status: 200, text: async () => JSON.stringify(body) };
  };
  return approved(fetch);
}

describe('条件单组的改单边界', () => {
  it('OTO 暂不支持改单', async () => {
    const executor = createAlpacaExecutor({ credentials, fetch: fetchWithOrder({ order_class: 'oto' }), now: () => 1 });
    await expect(executor.modify!(account, resting(), { price: 111 }))
      .rejects.toMatchObject({ code: 'not-covered', message: /alpaca-modify-order-class-unsupported/ });
  });

  it('bracket / OCO 只允许改价（limit_price / stop_price），改数量或时效力拒绝', async () => {
    const executor = createAlpacaExecutor({ credentials, fetch: fetchWithOrder({ order_class: 'bracket' }), now: () => 1 });
    await expect(executor.modify!(account, resting(), { qty: 3 }))
      .rejects.toMatchObject({ code: 'not-covered', message: /alpaca-modify-order-class-price-only/ });
    await expect(executor.modify!(account, resting(), { timeInForce: 'GTC' }))
      .rejects.toMatchObject({ code: 'not-covered', message: /alpaca-modify-order-class-price-only/ });
  });
});


describe('bracket 腿单改价', () => {
  it('按腿单的 clientOrderId 找到挂单，只 PATCH limit_price', async () => {
    const raw = {
      id: 'leg-tp', client_order_id: 'leg-tp-client', symbol: 'AAPL', side: 'sell', type: 'limit', status: 'new',
      qty: '2', filled_qty: '0', filled_avg_price: null, limit_price: '110', time_in_force: 'day',
      order_class: 'bracket', group_role: 'take_profit', created_at: '2026-12-22T10:00:00Z',
    };
    const calls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const fetch: AlpacaFetch = async (url, init) => {
      const method = init?.method ?? 'GET';
      if (method === 'PATCH') {
        calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
        return {
          status: 200,
          text: async () => JSON.stringify({ ...raw, id: 'leg-tp-new', client_order_id: 'leg-tp-upstream-new', limit_price: '111' }),
        };
      }
      return { status: 200, text: async () => JSON.stringify(raw) };
    };
    const executor = createAlpacaExecutor({ credentials, fetch: approved(fetch), now: () => 123 });
    const view = await executor.modify!(
      account,
      resting({ clientOrderId: 'leg-tp-client', venueOrderId: 'leg-tp', price: 110 }),
      { price: 111 },
    );
    expect(view.status).toBe('open');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://paper-api.alpaca.markets/v2/orders/leg-tp');
    expect(calls[0]!.body).toEqual({ limit_price: '111' });
  });
});
