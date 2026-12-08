// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it, vi } from 'vitest';
import type { ExecutorScope, OrderIntent, RestingOrder, TradingAccount } from 'dsh-invest';
import { createInvestHub } from '../../../dsh-invest/src/host/invest/hub/index.ts';
import { createPaperOrderFlow } from '../../../dsh-invest/src/host/trading/paper-order-flow.ts';
import { kalshiManifests } from '../../../../integrations/dsh-invest-provider-kalshi/src/shared/manifest.ts';
import { binanceManifests } from '../../../../integrations/dsh-invest-provider-binance/src/shared/manifest.ts';
import { createBinanceSpotPaperExecutor } from '../../../../integrations/dsh-invest-provider-binance/src/host/binance-spot-paper.ts';

const account: TradingAccount = {
  id: 'a', label: 'a', executorId: 'paper:binance:spot', mode: 'paper', balance: 100_000,
  defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1,
};

it('Binance 盘口和 aggTrade 共用真实 Hub，迟到成交、重复帧与同一笔内的部分成交', async () => {
  vi.useFakeTimers();
  const facet = binanceManifests()[0]!.facets.stream!;
  const messages: ((data: string) => void)[] = [];
  const hub = createInvestHub({
    streamOf: () => facet,
    port: { async fetchJson() { throw new Error('unexpected HTTP'); } },
    openSocket: () => ({
      onOpen(cb) { cb(); }, onMessage(cb) { messages.push(cb); }, onClose() {}, onError() {}, send() {}, close() {},
    }),
    schedule(fn, ms) { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
  });
  const tape = createPaperOrderFlow(hub, () => facet.caps.channels);
  try {
    const query = { venue: 'binance', marketType: 'spot', ticker: 'BTCUSDT', exchange: 'binance' };
    const scope: ExecutorScope = {
      root: '.', now: Date.now, egress: async () => { throw new Error('unexpected egress'); },
      credentialStore: () => { throw new Error('unexpected credentials'); },
      paper: { orderFlow: (q) => tape.read('.', q), bar: async () => undefined, instrument: async () => undefined, funding: async () => [] },
    };
    const executor = createBinanceSpotPaperExecutor({ scope, id: account.executorId, venue: 'binance', now: Date.now });
    const first = tape.read('.', query);
    await vi.advanceTimersByTimeAsync(0);
    const send = async (frame: unknown) => {
      for (const cb of messages) cb(JSON.stringify(frame));
      await vi.advanceTimersByTimeAsync(0);
    };
    const depth = { stream: 'btcusdt@depth20@1000ms', data: { bids: [['100', '3']], asks: [['101', '4']] } };
    await send(depth);
    expect((await first)?.depth?.bids[0]?.volume).toBe(3);
    const intent: OrderIntent = { type: 'limit', clientOrderId: '1', executorSessionId: 's', accountId: 'a', side: 'buy',
      instrument: { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' }, qty: 2, limitPrice: 100, basis: 'test' };
    const order = await executor.place(intent, account) as RestingOrder;
    expect(order.resting).toBe(true);
    const now = Date.now();
    await vi.advanceTimersByTimeAsync(5);
    const trade = { stream: 'btcusdt@aggTrade', data: { p: '100', q: '4', T: Date.now(), a: 2, m: true } };
    await send({ ...trade, data: { ...trade.data, a: 1, T: now - 5 } });
    await send(trade);
    await send(trade);
    expect(await executor.orderStatus(account, order)).toMatchObject({ status: 'partial', filledQty: 1, filledNotional: 100 });
    expect(await executor.orderStatus(account, order)).toMatchObject({ status: 'partial', filledQty: 1 });
    await send({ ...trade, data: { ...trade.data, a: 3, q: '1' } });
    expect(await executor.orderStatus(account, order)).toMatchObject({ status: 'filled', filledQty: 2 });
  } finally {
    tape.dispose();
    await hub.dispose();
    vi.useRealTimers();
  }
});

it('Kalshi 公开接口经真实 Hub 将 NO 买价转成 YES 卖价，排除大宗并按主动方向推进', async () => {
  vi.useFakeTimers();
  const ticker = 'KXBTCD-26NOV2817-T58999.99';
  const manifest = kalshiManifests()[0]!;
  const facet = manifest.facets.stream!;
  const trades: unknown[] = [];
  const hub = createInvestHub({
    streamOf: () => facet,
    port: {
      async fetchJson(url) {
        if (url.includes('/orderbook?')) return { status: 200, body: {
          orderbook_fp: { yes_dollars: [['0.3', '100'], ['0.4', '3']], no_dollars: [['0.45', '5']] },
        } };
        return { status: 200, body: { trades } };
      },
    },
    schedule(fn, ms) { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); },
  });
  const tape = createPaperOrderFlow(hub, () => facet.caps.channels);
  try {
    const query = { venue: manifest.id, marketType: 'prediction', ticker, exchange: manifest.id };
    const first = tape.read('.', query);
    await vi.advanceTimersByTimeAsync(0);
    expect((await first)?.depth).toMatchObject({
      bids: [{ price: 0.4, volume: 3 }, { price: 0.3, volume: 100 }], asks: [{ price: 0.55, volume: 5 }],
    });
    const row = { trade_id: 'id', ticker, yes_price_dollars: '0.4', count_fp: '4', created_time: new Date().toISOString(), taker_outcome_side: 'no' };
    trades.push(row, { ...row, trade_id: 'block', is_block_trade: true });
    await vi.advanceTimersByTimeAsync(6001);
    expect((await tape.read('.', query))?.trades).toMatchObject([{ price: 0.4, side: 'sell', amount: 4, id: 'id' }]);
  } finally {
    tape.dispose();
    await hub.dispose();
    vi.useRealTimers();
  }
});
