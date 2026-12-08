/**
 * 逐标的杠杆：策略写、账户兜底、交易所档位最后收敛。
 *
 * 这里只钉「谁来定这个数」—— 真正发给交易所的收敛在 binance-futures.spec 里。
 * @module tests/host/trading/leverage
 */

import { describe, expect, it } from 'vitest';
import { leverageFor, parseOrderIntent, parseStrategy } from '../../../src/shared/trading/index.ts';

function strategy(symbolLeverage?: Record<string, { leverage?: number; maxLeverage?: number }>) {
  const parsed = parseStrategy({
    id: 's1', name: 'S', slug: 'abc',
    ...(symbolLeverage === undefined ? {} : { symbolLeverage }),
  });
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.value;
}

describe('逐标的杠杆', () => {
  it('策略没写这个标的时用账户建议值', () => {
    expect(leverageFor(strategy({ 'BTC/USDT': { leverage: 20 } }), 'ETH/USDT', 5)).toBe(5);
    expect(leverageFor(strategy(), 'BTC/USDT', 5)).toBe(5);
    expect(leverageFor(strategy(), 'BTC/USDT')).toBeUndefined();
  });

  it('策略写了就覆盖账户建议值', () => {
    expect(leverageFor(strategy({ 'BTC/USDT': { leverage: 20 } }), 'BTC/USDT', 5)).toBe(20);
  });

  it('只写 maxLeverage 时压住账户建议值，不会把杠杆抬上去', () => {
    expect(leverageFor(strategy({ 'ETH/USDT': { maxLeverage: 5 } }), 'ETH/USDT', 10)).toBe(5);
    expect(leverageFor(strategy({ 'ETH/USDT': { maxLeverage: 20 } }), 'ETH/USDT', 10)).toBe(10);
  });

  it('leverage 超过 maxLeverage 在解析期就拒，而不是静默取小', () => {
    expect(parseStrategy({
      id: 's1', name: 'S', slug: 'abc',
      symbolLeverage: { 'BTC/USDT': { leverage: 40, maxLeverage: 30 } },
    })).toMatchObject({ ok: false });
    expect(parseStrategy({
      id: 's1', name: 'S', slug: 'abc',
      symbolLeverage: { 'BTC/USDT': { leverage: 200 } },
    })).toMatchObject({ ok: false });
    expect(parseStrategy({
      id: 's1', name: 'S', slug: 'abc',
      symbolLeverage: { 'BTC/USDT': {} },
    })).toMatchObject({ ok: false });
    expect(parseStrategy({
      id: 's1', name: 'S', slug: 'abc',
      symbolLeverage: 'nope',
    })).toMatchObject({ ok: false });
  });

  it('订单意图可以自带杠杆，越界被拒', () => {
    const base = {
      clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy', type: 'limit', qty: 0.01, limitPrice: 60000,
    };
    expect(parseOrderIntent({ ...base, leverage: 20 })).toMatchObject({ ok: true, value: { leverage: 20 } });
    expect(parseOrderIntent({ ...base, leverage: 200 })).toMatchObject({ ok: false });
  });
});
