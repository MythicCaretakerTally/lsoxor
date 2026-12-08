// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { ticketInstrumentsOf } from '../../src/client/executor-instruments.ts';

/** 只看交给票据的 symbol；结构化字段另有断言。 */
function symbolsOf(rows: Parameters<typeof ticketInstrumentsOf>[0]): readonly string[] {
  return ticketInstrumentsOf(rows).map((entry) => entry.symbol);
}

const ROWS = [
  { ticker: '0G/BNB', market: 'spot', quote: 'BNB', status: 'halted' },
  { ticker: '0G/TRY', market: 'spot', quote: 'TRY', status: 'trading' },
  { ticker: '0G/USDT', market: 'spot', quote: 'USDT', status: 'trading' },
  { ticker: '0G/USDT:USDT', market: 'linear-usdt', quote: 'USDT', status: 'trading' },
  { ticker: 'BTC/USDT:USDT', market: 'linear-usdt', quote: 'USDT', status: 'trading' },
];

it('只保留执行器本市场的标的，主流币排在字母序前面', () => {
  expect(symbolsOf({ venue: 'binance', rows: ROWS, marketType: 'linear-usdt' })).toEqual(['BTC/USDT:USDT', '0G/USDT:USDT']);
});

it('停牌对不进清单：默认标的不该是等不到盘口的那一只', () => {
  expect(symbolsOf({ venue: 'binance', rows: ROWS, marketType: 'spot', settleCurrency: 'BNB' })).not.toContain('0G/BNB');
});

it('记账币相同的交易对排在前面', () => {
  expect(symbolsOf({ venue: 'binance', rows: ROWS, marketType: 'spot', settleCurrency: 'USDT' })).toEqual(['0G/USDT', '0G/TRY']);
});

it('记账币未知时按目录里最常见的计价币兜底', () => {
  const list = ticketInstrumentsOf({
    venue: 'binance',
    rows: [
      { ticker: 'A/TRY', market: 'spot', quote: 'TRY', status: 'trading' },
      { ticker: 'B/USDT', market: 'spot', quote: 'USDT', status: 'trading' },
      { ticker: 'C/USDT', market: 'spot', quote: 'USDT', status: 'trading' },
    ],
    marketType: 'spot',
  });
  expect(list.map((entry) => entry.symbol)).toEqual(['B/USDT', 'C/USDT', 'A/TRY']);
});

it('市场过滤后一条不剩时退回未收窄的目录', () => {
  expect(symbolsOf({ venue: 'binance', rows: [{ ticker: 'BTC/USDT' }, { ticker: 'ETH/USDT' }], marketType: 'linear-usdt' }))
    .toEqual(['BTC/USDT', 'ETH/USDT']);
});

it('清单带结构化身份，不做字符串反解', () => {
  const list = ticketInstrumentsOf({ venue: 'binance', rows: ROWS, marketType: 'linear-usdt' });
  expect(list[1]).toEqual({
    symbol: '0G/USDT:USDT',
    venue: 'binance',
    market: 'linear-usdt',
    ticker: '0G/USDT:USDT',
  });
});

it('主流标的按金融语义排序：BTC、ETH 在自造币前面', () => {
  const list = ticketInstrumentsOf({
    venue: 'binance',
    marketType: 'spot',
    settleCurrency: 'USDT',
    rows: [
      { ticker: '0G/USDT', market: 'spot', quote: 'USDT', status: 'trading' },
      { ticker: 'SOL/USDT', market: 'spot', quote: 'USDT', status: 'trading' },
      { ticker: 'ETH/USDT', market: 'spot', quote: 'USDT', status: 'trading' },
      { ticker: 'BTC/USDT', market: 'spot', quote: 'USDT', status: 'trading' },
    ],
  });
  expect(list.map((entry) => entry.symbol)).toEqual(['BTC/USDT', 'ETH/USDT', 'SOL/USDT', '0G/USDT']);
});

it('上次选中的标的排到第一，默认就选它', () => {
  const list = ticketInstrumentsOf({
    venue: 'binance',
    rows: ROWS,
    marketType: 'spot',
    restore: { venue: 'binance', market: 'spot', ticker: '0G/TRY' },
  });
  expect(list[0]?.symbol).toBe('0G/TRY');
});

it('恢复的标的不在这一页目录里时仍然放回第一', () => {
  const list = ticketInstrumentsOf({
    venue: 'binance',
    rows: ROWS,
    marketType: 'linear-usdt',
    restore: { venue: 'binance', market: 'linear-usdt', ticker: 'NVDA/USDT:USDT' },
  });
  expect(list[0]).toEqual({ symbol: 'NVDA/USDT:USDT', venue: 'binance', market: 'linear-usdt', ticker: 'NVDA/USDT:USDT' });
});

it('去重并保留目录给的展示名', () => {
  const list = ticketInstrumentsOf({
    venue: 'binance',
    rows: [
      { ticker: 'BTC/USDT', market: 'spot', description: 'BTC / USDT', status: 'trading' },
      { ticker: 'spot:BTC/USDT', market: 'spot', name: 'BTC / USDT' },
    ],
    marketType: 'spot',
  });
  expect(list).toEqual([{
    symbol: 'BTC/USDT',
    label: 'BTC / USDT',
    venue: 'binance',
    market: 'spot',
    ticker: 'BTC/USDT',
  }]);
});

it('出生名单排在最前：目录冷启动时票据仍默认本市场的标的', () => {
  /*
   * 目录没索引时 rows 是空的（真实页面会退化成整份 venue 代码表，混着别的市场）。
   * 账户出生名单是唯一保证属于本执行器市场的名单，默认标的必须从它来 ——
   * 否则合约票据会默选一只本市场没有盘口的标的。
   */
  const list = ticketInstrumentsOf({
    venue: 'binance',
    rows: [],
    marketType: 'linear-usdt',
    preferred: [{ venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' }],
  });
  expect(list.map((entry) => entry.symbol)).toEqual(['BTC/USDT']);
  expect(list[0]).toMatchObject({ venue: 'binance', market: 'linear-usdt' });
});

it('出生名单已在目录里时复用它那一行，不重复', () => {
  const list = ticketInstrumentsOf({
    venue: 'binance',
    rows: ROWS,
    marketType: 'linear-usdt',
    preferred: [{ venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' }],
  });
  expect(list[0]).toMatchObject({ symbol: 'BTC/USDT:USDT', market: 'linear-usdt' });
  expect(list.filter((entry) => entry.symbol === 'BTC/USDT:USDT')).toHaveLength(1);
});
