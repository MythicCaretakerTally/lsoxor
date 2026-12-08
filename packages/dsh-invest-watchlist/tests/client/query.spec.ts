// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 纯查询:显示名、去重、过滤、排序、统计。
 */

import { describe, expect, it } from 'vitest';
import { instrumentRefKey } from 'dsh-invest/identity';
import {
  GROUP_ALL,
  QUOTE_DELAYED_MS,
  QUOTE_LIVE_MS,
  averagePctOf,
  dedupeAll,
  displayNameOf,
  filterItems,
  groupStats,
  quoteStatusKey,
  quoteStatusOf,
  sortItems,
} from '../../src/client/query.ts';
import type { WatchlistDocument, WatchlistItem, WatchlistQuote } from 'dsh-invest/client/service';

/** 一条 membership(结构化身份)。 */
function item(
  id: string,
  venue: string,
  ticker: string,
  group: string,
  patch: Partial<WatchlistItem> = {},
): WatchlistItem {
  return {
    id,
    venue,
    ticker,
    groupId: group,
    order: 0,
    addedAt: 1,
    ...patch,
  };
}

/** 用例里的「现在」。行情默认是这一秒的,所以状态是实时。 */
const NOW = 1_700_000_000_000;

/** 一只行情;`key` 与条目用同一个 `instrumentRefKey`。 */
function quote(
  venue: string,
  ticker: string,
  pct: number,
  name?: string,
  code?: string,
  patch: Partial<WatchlistQuote> = {},
): WatchlistQuote {
  return {
    key: instrumentRefKey({ venue, ticker }),
    venue,
    ticker,
    ...(name === undefined ? {} : { name }),
    ...(code === undefined ? {} : { code }),
    price: 10 + pct,
    prevClose: 10,
    pct,
    chg: pct,
    providerId: 'test:x',
    asOf: NOW,
    fetchedAt: NOW,
    stale: false,
    ...patch,
  };
}

const groups = [
  { id: 'g1', name: '核心', parentId: null, order: 0 },
  { id: 'g2', name: '科技', parentId: null, order: 1 },
  { id: 'g2a', name: '半导体', parentId: 'g2', order: 0 },
];

/** 一份文档。 */
function document(items: WatchlistItem[]): Pick<WatchlistDocument, 'items' | 'groups'> {
  return { items, groups };
}

describe('显示名', () => {
  it('条目名优先,行情名兜底,最后是代码', () => {
    const named = displayNameOf(
      item('i', 'cn', '600519', 'g1', { name: '贵州茅台' }),
      quote('cn', '600519', 1, '茅台', '600519'),
    );
    // 条目名是用户加入时看中的目录名,行情名不覆盖它。
    expect(named).toEqual({ name: '贵州茅台', code: '600519', market: 'CN' });

    const quoteNamed = displayNameOf(
      item('i', 'cn', '600519', 'g1'),
      quote('cn', '600519', 1, '茅台', '600519'),
    );
    expect(quoteNamed).toEqual({ name: '茅台', code: '600519', market: 'CN' });
  });

  it('行情只回代码时继续往下走,不把代码当名字', () => {
    const fromItem = displayNameOf(
      item('i', 'tencent', '300223', 'g1', { name: '北京君正' }),
      quote('tencent', '300223', 1, '300223', '300223'),
    );
    expect(fromItem.name).toBe('北京君正');

    const codeOnly = displayNameOf(
      item('i', 'tencent', '300223', 'g1'),
      quote('tencent', '300223', 1, '300223', '300223'),
    );
    expect(codeOnly).toEqual({ name: '300223', code: '300223', market: 'TENCENT' });
  });

  it('条目名等于代码时让行情名接管', () => {
    const display = displayNameOf(
      item('i', 'binance', 'BTCUSDT', 'g1', { name: 'BTCUSDT' }),
      quote('binance', 'BTCUSDT', 1, 'Bitcoin', 'BTCUSDT'),
    );
    expect(display.name).toBe('Bitcoin');
  });

  it('完全没有行情:名字与代码都是条目的 ticker,venue 进 market', () => {
    expect(displayNameOf(item('i', 'binance', 'TST0000', 'g1'), undefined))
      .toEqual({ name: 'TST0000', code: 'TST0000', market: 'BINANCE' });
  });

  it('market 以行情为准,缺省回落到条目 venue 的大写', () => {
    const withMarket = displayNameOf(
      item('i', 'binance', 'BTCUSDT', 'g1', { market: 'spot' }),
      quote('binance', 'BTCUSDT', 1, 'Bitcoin', 'BTCUSDT', { market: 'BINANCE' }),
    );
    expect(withMarket.market).toBe('BINANCE');
    expect(displayNameOf(item('i', 'binance', 'BTCUSDT', 'g1'), undefined).market).toBe('BINANCE');
  });

  it('代码优先读行情的 code,其次 ticker,最后条目 ticker', () => {
    expect(displayNameOf(
      item('i', 'tencent', '600519', 'g1'),
      quote('tencent', '600519', 1, undefined, 'SH600519'),
    ).code).toBe('SH600519');
    expect(displayNameOf(
      item('i', 'tencent', '600519', 'g1'),
      quote('tencent', '600519', 1),
    ).code).toBe('600519');
    expect(displayNameOf(item('i', 'tencent', '600519', 'g1'), undefined).code).toBe('600519');
  });
});

describe('「全部」去重', () => {
  it('同一结构化标的只留一条;pinned 取任一为真;note 取第一条', () => {
    const deduped = dedupeAll([
      item('a', 'cn', '1', 'g1', { note: '第一条' }),
      item('b', 'cn', '1', 'g2', { pinned: true, note: '第二条' }),
      item('c', 'cn', '2', 'g1'),
    ]);
    expect(deduped.map((one) => one.id)).toEqual(['a', 'c']);
    expect(deduped[0]?.pinned).toBe(true);
    expect(deduped[0]?.note).toBe('第一条');
  });

  it('market 参与身份:同 venue/ticker 的现货与永续不是一条', () => {
    const deduped = dedupeAll([
      item('a', 'binance', 'BTCUSDT', 'g1', { market: 'spot' }),
      item('b', 'binance', 'BTCUSDT', 'g1', { market: 'linear-usdt' }),
    ]);
    expect(deduped.map((one) => one.id)).toEqual(['a', 'b']);
  });

  it('市场缺席折进同一 venue/ticker 唯一声明的市场', () => {
    // 手工加入/TradingView 导入没有市场键,动态分组写下的同一条票带 `stock`。
    const deduped = dedupeAll([
      item('a', 'tencent', '600519', 'g1', { note: '手动' }),
      item('b', 'tencent', '600519', 'g2', { market: 'stock', pinned: true }),
    ]);
    expect(deduped.map((one) => one.id)).toEqual(['a']);
    expect(deduped[0]?.pinned).toBe(true);
    expect(deduped[0]?.note).toBe('手动');
  });

  it('声明过多个市场时不为缺席的那条猜市场', () => {
    const deduped = dedupeAll([
      item('a', 'binance', 'BTCUSDT', 'g1', { market: 'spot' }),
      item('b', 'binance', 'BTCUSDT', 'g1', { market: 'linear-usdt' }),
      item('c', 'binance', 'BTCUSDT', 'g2'),
      item('d', 'binance', 'BTCUSDT', 'g1'),
    ]);
    expect(deduped.map((one) => one.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('过滤', () => {
  it('「全部」按标的去重;组视图保留 membership 并含直接子组', () => {
    const doc = document([
      item('a', 'cn', '1', 'g1'),
      item('b', 'cn', '1', 'g2a'),
      item('c', 'cn', '2', 'g2'),
    ]);
    expect(filterItems(doc, { q: '', groupId: GROUP_ALL }).map((one) => one.id)).toEqual(['a', 'c']);
    expect(filterItems(doc, { q: '', groupId: 'g2' }).map((one) => one.id)).toEqual(['b', 'c']);
    expect(filterItems(doc, { q: '', groupId: 'g2a' }).map((one) => one.id)).toEqual(['b']);
    // 不存在的分组不抛,返回空(界面会回落到「全部」)。
    expect(filterItems(doc, { q: '', groupId: 'nope' })).toEqual([]);
  });

  it('「全部」把市场缺席与已声明市场的同一条票合成一条', () => {
    const doc = document([
      item('a', 'tencent', '600519', 'g1'),
      item('b', 'tencent', '600519', 'g2', { market: 'stock' }),
      item('c', 'tencent', '000001', 'g2', { market: 'stock' }),
    ]);
    expect(filterItems(doc, { q: '', groupId: GROUP_ALL }).map((one) => one.id)).toEqual(['a', 'c']);
    // 组视图仍按 membership,不去重。
    expect(filterItems(doc, { q: '', groupId: 'g2' }).map((one) => one.id)).toEqual(['b', 'c']);
  });

  it('搜索命中名称/代码/条目 ticker/venue/备注/标签', () => {
    const doc = document([
      item('a', 'cn', '600519', 'g1', { name: '贵州茅台', note: '长期跟踪', tags: ['白酒'] }),
      item('b', 'us', '000001', 'g1'),
    ]);
    expect(filterItems(doc, { q: '茅台', groupId: GROUP_ALL }).map((one) => one.id)).toEqual(['a']);
    expect(filterItems(doc, { q: '600519', groupId: GROUP_ALL }).map((one) => one.id)).toEqual(['a']);
    expect(filterItems(doc, { q: '长期', groupId: GROUP_ALL }).map((one) => one.id)).toEqual(['a']);
    expect(filterItems(doc, { q: '白酒', groupId: GROUP_ALL }).map((one) => one.id)).toEqual(['a']);
    expect(filterItems(doc, { q: 'CN', groupId: GROUP_ALL }).map((one) => one.id)).toEqual(['a']);
    expect(filterItems(doc, { q: '没有', groupId: GROUP_ALL })).toEqual([]);
  });

  it('行情里的名称也参与搜索', () => {
    const doc = document([item('a', 'cn', '1', 'g1')]);
    const quotes = new Map([[instrumentRefKey({ venue: 'cn', ticker: '1' }), quote('cn', '1', 0, '行情名', '999999')]]);
    expect(filterItems(doc, { q: '行情名', groupId: GROUP_ALL }, quotes).map((one) => one.id)).toEqual(['a']);
  });
});

describe('排序', () => {
  const items = [
    item('a', 'cn', '1', 'g1', { order: 2 }),
    item('b', 'cn', '2', 'g1', { order: 1 }),
    item('c', 'cn', '3', 'g1', { order: 1 }),
  ];
  const quotes = new Map([
    [instrumentRefKey({ venue: 'cn', ticker: '1' }), quote('cn', '1', 2)],
    [instrumentRefKey({ venue: 'cn', ticker: '2' }), quote('cn', '2', -1)],
  ]);

  it('order 升/降序;相同值按原顺序(稳定)', () => {
    expect(sortItems(items, quotes, 'order', 'asc').map((one) => one.id)).toEqual(['b', 'c', 'a']);
    expect(sortItems(items, quotes, 'order', 'desc').map((one) => one.id)).toEqual(['a', 'b', 'c']);
  });

  it('pct/price 等行情列:没有行情的排在最后', () => {
    expect(sortItems(items, quotes, 'pct', 'asc').map((one) => one.id)).toEqual(['b', 'a', 'c']);
    expect(sortItems(items, quotes, 'pct', 'desc').map((one) => one.id)).toEqual(['a', 'b', 'c']);
  });

  it('价格列按涨幅排,不按最新价排', () => {
    // 涨幅高的反而最新价低:按最新价排会得到 a、b,c 的顺序就区分不出来。
    const crossed = new Map([
      [instrumentRefKey({ venue: 'cn', ticker: '1' }), quote('cn', '1', 2, undefined, undefined, { price: 8 })],
      [instrumentRefKey({ venue: 'cn', ticker: '2' }), quote('cn', '2', -1, undefined, undefined, { price: 100 })],
    ]);
    expect(sortItems(items, crossed, 'price', 'desc').map((one) => one.id)).toEqual(['a', 'b', 'c']);
    expect(sortItems(items, crossed, 'price', 'asc').map((one) => one.id)).toEqual(['b', 'a', 'c']);
  });

  it('外部取值(AI 列):按数值排序,缺失值永远在最后', () => {
    const values = new Map([['a', 72], ['b', -12]]);
    const valueOf = (one: WatchlistItem): number | undefined => values.get(one.id);
    expect(sortItems(items, quotes, 'dsh-invest-watchlist:ai.col-1', 'desc', valueOf).map((one) => one.id))
      .toEqual(['a', 'b', 'c']);
    expect(sortItems(items, quotes, 'dsh-invest-watchlist:ai.col-1', 'asc', valueOf).map((one) => one.id))
      .toEqual(['b', 'a', 'c']);
  });

  it('name / amount / turnover / vr / pinned / 未知 key', () => {
    const quoted = new Map([
      [instrumentRefKey({ venue: 'cn', ticker: '1' }), { ...quote('cn', '1', 1, 'B'), amount: 2, turnover: 1, vr: 3 }],
      [instrumentRefKey({ venue: 'cn', ticker: '2' }), { ...quote('cn', '2', 1, 'A'), amount: 1, turnover: 2, vr: 1 }],
    ]);
    // cn:3 没有行情:回落显示 ticker「3」,按名字升序排在 A/B 前面。
    expect(sortItems(items, quoted, 'name', 'asc')[0]?.id).toBe('c');
    expect(sortItems(items, quoted, 'amount', 'asc')[0]?.id).toBe('b');
    expect(sortItems(items, quoted, 'turnover', 'desc')[0]?.id).toBe('b');
    expect(sortItems(items, quoted, 'vr', 'desc')[0]?.id).toBe('a');
    expect(sortItems(
      [item('x', 'cn', '1', 'g1', { pinned: true }), item('y', 'cn', '2', 'g1')],
      new Map(),
      'pinned',
      'desc',
    )[0]?.id).toBe('x');
    expect(sortItems(items, quoted, 'nope', 'asc').map((one) => one.id)).toEqual(['b', 'c', 'a']);
  });
});

describe('分组统计', () => {
  it('计数、均值(没有行情时不给均值)、父组包含子组、全部去重', () => {
    const doc = document([
      item('a', 'cn', '1', 'g1'),
      item('b', 'cn', '2', 'g2'),
      item('c', 'cn', '3', 'g2a'),
      item('d', 'cn', '1', 'g2a'),
    ]);
    const quotes = new Map([
      [instrumentRefKey({ venue: 'cn', ticker: '1' }), quote('cn', '1', 2)],
      [instrumentRefKey({ venue: 'cn', ticker: '2' }), quote('cn', '2', -2)],
    ]);
    const stats = groupStats(doc, quotes, NOW);
    expect(stats.get('g1')).toEqual({ count: 1, avgPct: 2 });
    expect(stats.get('g2a')).toEqual({ count: 2, avgPct: 2 });
    // 父组 g2:自己 1 条 + 子组 2 条;均值只算有行情的 1 + 2 条。
    expect(stats.get('g2')?.count).toBe(3);
    expect(stats.get('g2')?.avgPct).toBe(0);
    expect(stats.get(GROUP_ALL)?.count).toBe(3);
    expect(stats.get(GROUP_ALL)?.avgPct).toBe(0);
  });

  it('没有行情的组只有计数;空文档时「全部」为 0', () => {
    const stats = groupStats(document([]), new Map(), NOW);
    expect(stats.get(GROUP_ALL)).toEqual({ count: 0 });
    expect(stats.get('g1')).toEqual({ count: 0 });
  });

  it('过期行情不进均值,计数照旧', () => {
    const doc = document([
      item('a', 'cn', '1', 'g1'),
      item('b', 'cn', '2', 'g1'),
    ]);
    const quotes = new Map([
      [instrumentRefKey({ venue: 'cn', ticker: '1' }), quote('cn', '1', 2)],
      [instrumentRefKey({ venue: 'cn', ticker: '2' }), { ...quote('cn', '2', 100), asOf: NOW - QUOTE_DELAYED_MS - 1 }],
    ]);
    const stats = groupStats(doc, quotes, NOW);
    // 两只都在计数里,均值只算新鲜的那只。
    expect(stats.get('g1')).toEqual({ count: 2, avgPct: 2 });
    expect(stats.get(GROUP_ALL)).toEqual({ count: 2, avgPct: 2 });
  });

  it('includeStale 让过期行情也进均值(与表格里看到的那一列同口径)', () => {
    const doc = document([
      item('a', 'cn', '1', 'g1'),
      item('b', 'cn', '2', 'g1'),
    ]);
    const quotes = new Map([
      [instrumentRefKey({ venue: 'cn', ticker: '1' }), quote('cn', '1', 2)],
      [instrumentRefKey({ venue: 'cn', ticker: '2' }), { ...quote('cn', '2', 100), asOf: NOW - QUOTE_DELAYED_MS - 1 }],
    ]);
    const stats = groupStats(doc, quotes, NOW, { includeStale: true });
    expect(stats.get('g1')).toEqual({ count: 2, avgPct: 51 });
    expect(stats.get(GROUP_ALL)).toEqual({ count: 2, avgPct: 51 });
    // 默认仍是「过期不进均值」。
    expect(groupStats(doc, quotes, NOW).get('g1')).toEqual({ count: 2, avgPct: 2 });
  });

  it('非有限的 pct 不参与均值', () => {
    const doc = document([item('a', 'cn', '1', 'g1'), item('b', 'cn', '2', 'g1')]);
    const quotes = new Map([
      [instrumentRefKey({ venue: 'cn', ticker: '1' }), quote('cn', '1', 4)],
      [instrumentRefKey({ venue: 'cn', ticker: '2' }), { ...quote('cn', '2', Number.NaN) }],
    ]);
    expect(groupStats(doc, quotes, NOW).get('g1')).toEqual({ count: 2, avgPct: 4 });
  });
});

describe('行情状态', () => {
  it('实时 / 延迟 / 过期 / 无行情 按 bar 年龄与阈值分组', () => {
    const fresh = quote('cn', '1', 1);
    expect(quoteStatusOf(undefined, NOW)).toBe('noQuote');
    expect(quoteStatusOf(fresh, NOW)).toBe('live');
    expect(quoteStatusOf(fresh, NOW + QUOTE_LIVE_MS)).toBe('live');
    expect(quoteStatusOf(fresh, NOW + QUOTE_LIVE_MS + 1)).toBe('delayed');
    expect(quoteStatusOf(fresh, NOW + QUOTE_DELAYED_MS)).toBe('delayed');
    expect(quoteStatusOf(fresh, NOW + QUOTE_DELAYED_MS + 1)).toBe('stale');
    // 时钟比 bar 慢(上游时间略微超前)时仍然是实时,不因为负年龄炸成过期。
    expect(quoteStatusOf(fresh, NOW - 60_000)).toBe('live');
    // asOf 不是有限数时按过期处理:宁可说旧,也不要给一个没有时间的价格盖章。
    expect(quoteStatusOf({ ...fresh, asOf: Number.NaN }, NOW)).toBe('stale');
  });

  it('模拟来源盖过实时;但过期优先于模拟', () => {
    const simulated = { ...quote('cn', '1', 1), providerId: 'dsh-invest:simulated' };
    expect(quoteStatusOf(simulated, NOW)).toBe('simulated');
    expect(quoteStatusOf(simulated, NOW + QUOTE_DELAYED_MS + 1)).toBe('stale');
    expect(quoteStatusKey(quoteStatusOf(simulated, NOW))).toBe('status.simulated');
  });

  it('5m 走势的新鲜度按周期放宽', () => {
    const five = quote('cn', '1', 1, undefined, undefined, { sparkInterval: '5m' });
    const slack = 4 * 60_000;
    expect(quoteStatusOf(five, NOW + QUOTE_LIVE_MS + slack)).toBe('live');
    expect(quoteStatusOf(five, NOW + QUOTE_LIVE_MS + slack + 1)).toBe('delayed');
    expect(quoteStatusOf(five, NOW + QUOTE_DELAYED_MS + slack)).toBe('delayed');
    expect(quoteStatusOf(five, NOW + QUOTE_DELAYED_MS + slack + 1)).toBe('stale');
  });

  it('averagePctOf:过期/无行情/非有限值都不参与平均', () => {
    const fresh = quote('cn', '1', 3);
    expect(averagePctOf(fresh, NOW)).toBe(3);
    expect(averagePctOf(undefined, NOW)).toBeUndefined();
    expect(averagePctOf({ ...fresh, pct: Number.POSITIVE_INFINITY }, NOW)).toBeUndefined();
    expect(averagePctOf(fresh, NOW + QUOTE_DELAYED_MS + 1)).toBeUndefined();
  });
});
