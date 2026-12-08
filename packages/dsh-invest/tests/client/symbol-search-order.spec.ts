// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import {
  compareSymbolSearchRows,
  foldSearchText,
  matchTierOf,
  quoteRankOf,
  type SymbolOrderEntry,
  type SymbolOrderRow,
} from '../../src/client/symbol-search-order.ts';

function entry(patch: Partial<SymbolOrderEntry> & Pick<SymbolOrderEntry, 'ticker' | 'base'>): SymbolOrderEntry {
  return {
    venueLabel: 'Binance',
    quote: 'USDT',
    region: 'crypto',
    type: 'crypto',
    sourceAssetClass: 'crypto',
    sourceOrder: 0,
    ...patch,
  };
}

function row(base: string, entries: readonly SymbolOrderEntry[], name?: string): SymbolOrderRow {
  return { base, ...(name === undefined ? {} : { name }), entries };
}

const BTC = row('BTC', [entry({ ticker: 'BTC/USDT', base: 'BTC' })], 'Bitcoin');
const ETH = row('ETH', [entry({ ticker: 'ETH/USDT', base: 'ETH' })], 'Ethereum');
const ETHFI = row('ETHFI', [entry({ ticker: 'ETHFI/USDT', base: 'ETHFI' })], 'Ether.fi');
const ADA = row('ADA', [entry({ ticker: 'ADA/USDT', base: 'ADA' })], 'Cardano');
const A_SHARE = row('600519', [entry({ ticker: '600519', base: '600519', venueLabel: '腾讯行情', quote: 'CNY', region: 'cn', type: 'stock', sourceAssetClass: 'equity' })], '贵州茅台');
const US_STOCK = row('AAPL', [entry({ ticker: 'AAPL', base: 'AAPL', venueLabel: 'Alpaca', quote: 'USD', region: 'us', type: 'stock', sourceAssetClass: 'equity' })], 'Apple');
const A_SHARE_EARLY = row('000001', [entry({ ticker: '000001', base: '000001', venueLabel: '东方财富', quote: 'CNY', region: 'cn', type: 'stock', sourceAssetClass: 'equity' })], '平安银行');
const A_SHARE_ST = row('000010', [entry({ ticker: '000010', base: '000010', venueLabel: '东方财富', quote: 'CNY', region: 'cn', type: 'stock', sourceAssetClass: 'equity' })], '*ST美丽');
const HK_BLUE_CHIP = row('1.HK', [entry({ ticker: '1.HK', base: '1.HK', venueLabel: '长桥', quote: 'HKD', region: 'hk', type: 'stock', sourceAssetClass: 'equity' })], '长和');

function order(query: string, rows: readonly SymbolOrderRow[]): readonly string[] {
  return [...rows].sort((left, right) => compareSymbolSearchRows(query, left, right)).map((one) => one.base);
}

it('查询相关度：exact 在 prefix 前，prefix 在包含前', () => {
  expect(matchTierOf('ETH', ETH)).toBe(0);
  expect(matchTierOf('ETH', ETHFI)).toBe(1);
  expect(matchTierOf('ETH', BTC)).toBe(5);
  expect(order('ETH', [ETHFI, ETH, BTC])).toEqual(['ETH', 'ETHFI', 'BTC']);
});

it('归一后 exact：BTCUSDT 命中 BTC/USDT', () => {
  expect(foldSearchText('BTC/USDT')).toBe('BTCUSDT');
  expect(matchTierOf('BTCUSDT', BTC)).toBe(0);
  expect(order('BTCUSDT', [ADA, BTC, ETH])).toEqual(['BTC', 'ETH', 'ADA']);
});

it('没有行情标量时按代码兜底：股票在加密前', () => {
  expect(order('', [BTC, US_STOCK, A_SHARE])).toEqual(['600519', 'AAPL', 'BTC']);
});

it('加密里主流币优先：BTC 在 ADA 前，ADA 仍在其它币前', () => {
  expect(order('', [ADA, BTC, ETH])).toEqual(['BTC', 'ETH', 'ADA']);
});

it('股票默认按代码浏览：A 股 000001 在 600519 前，港股蓝筹 1.HK 在字母代码前', () => {
  expect(order('', [A_SHARE, A_SHARE_EARLY])).toEqual(['000001', '600519']);
  const HK_LATE = row('9999.HK', [entry({ ticker: '9999.HK', base: '9999.HK', region: 'hk', type: 'stock', sourceAssetClass: 'equity' })], '网易');
  expect(order('', [HK_LATE, HK_BLUE_CHIP])).toEqual(['1.HK', '9999.HK']);
});

it('浏览按市值降级：有市值先、缺市值落到成交额、再落到最新价、最后按代码', () => {
  const withCap = (base: string, marketCap: number): SymbolOrderRow => row(base, [
    entry({ ticker: base, base, region: 'cn', type: 'stock', sourceAssetClass: 'equity', marketCap }),
  ]);
  const withTurnover = row('000004', [
    entry({ ticker: '000004', base: '000004', region: 'cn', type: 'stock', sourceAssetClass: 'equity', turnover: 5e8 }),
  ], '世纪星源');
  const withPrice = row('000005', [
    entry({ ticker: '000005', base: '000005', region: 'cn', type: 'stock', sourceAssetClass: 'equity', price: 100 }),
  ], '深振业A');
  const bare = row('000006', [
    entry({ ticker: '000006', base: '000006', region: 'cn', type: 'stock', sourceAssetClass: 'equity' }),
  ], '神州高铁');
  expect(order('', [bare, withPrice, withTurnover, withCap('000003', 1e12), withCap('000002', 9e12)]))
    .toEqual(['000002', '000003', '000004', '000005', '000006']);
});

it('同一代码在多个源里出现时取最大的市值', () => {
  const merged = row('600519', [
    entry({ ticker: '600519', base: '600519', region: 'cn', type: 'stock', sourceAssetClass: 'equity', marketCap: 1e12 }),
    entry({ ticker: 'sh600519', base: 'sh600519', region: 'cn', type: 'stock', sourceAssetClass: 'equity', marketCap: 2e12 }),
  ], '贵州茅台');
  const other = row('000001', [
    entry({ ticker: '000001', base: '000001', region: 'cn', type: 'stock', sourceAssetClass: 'equity', marketCap: 1.5e12 }),
  ], '平安银行');
  expect(order('', [other, merged])).toEqual(['600519', '000001']);
});

it('A 股的 *ST / ST / PT / 退市名垫底，不占默认列表的开头', () => {
  const stNamed = row('000002', [entry({ ticker: '000002', base: '000002', region: 'cn', type: 'stock', sourceAssetClass: 'equity' })], 'ST星源');
  const pt = row('000003', [entry({ ticker: '000003', base: '000003', region: 'cn', type: 'stock', sourceAssetClass: 'equity' })], 'PT金田A');
  const delisted = row('000004', [entry({ ticker: '000004', base: '000004', region: 'cn', type: 'stock', sourceAssetClass: 'equity' })], '退市海润');
  expect(order('', [A_SHARE_ST, pt, delisted, stNamed, A_SHARE_EARLY]))
    .toEqual(['000001', '000002', '000003', '000004', '000010']);
});

it('同名的不同源按源声明顺序', () => {
  const later = row('ABC', [entry({ ticker: 'ABC/USDT', base: 'ABC', venueLabel: 'Coinbase', sourceOrder: 5 })], 'Alpha');
  const earlier = row('ABD', [entry({ ticker: 'ABD/USDT', base: 'ABD', venueLabel: 'Binance', sourceOrder: 0 })], 'Alpha');
  expect(order('', [later, earlier])).toEqual(['ABD', 'ABC']);
});

it('计价币优先级：USDT 在 USDC 前，未知币垫底', () => {
  expect(quoteRankOf('USDT')).toBeLessThan(quoteRankOf('USDC'));
  expect(quoteRankOf('USDC')).toBeLessThan(quoteRankOf('TRY'));
  expect(quoteRankOf(undefined)).toBe(quoteRankOf('TRY'));
});
