// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 行/分组纯函数:聚合规则、分组顺序、本地面板偏好的降级。
 */

import { describe, expect, it, vi } from 'vitest';
import {
  aggregateRows,
  assetOf,
  groupRows,
  marketOf,
  rowsOf,
  tickerKeyOf,
  venueOf,
  type VenueMetaLookup,
} from '../../src/client/grouping.ts';
import {
  DEFAULT_ROW_VIEW,
  ROW_VIEW_STORAGE_KEY,
  normalizeRowView,
  readRowView,
  writeRowView,
} from '../../src/client/rowmode.ts';
import type { WatchlistGroup, WatchlistItem } from 'dsh-invest/client/service';

/** 翻译透传:断言 key 比断言某一版文案稳。 */
const t = (key: string): string => key;

/** `venue:ticker` 或 `venue:market:ticker` → 结构化条目。 */
function refOf(text: string): { venue: string; market?: string; ticker: string } {
  const parts = text.split(':');
  if (parts.length >= 3) {
    return { venue: parts[0]!, market: parts[1]!, ticker: parts.slice(2).join(':') };
  }
  return { venue: parts[0]!, ticker: parts[1] ?? '' };
}

/** 一条 membership。 */
function item(ref: string, patch: Partial<WatchlistItem> = {}): WatchlistItem {
  return {
    id: `i-${ref}`,
    ...refOf(ref),
    groupId: 'g1',
    order: 0,
    addedAt: 1,
    ...patch,
  };
}

/** 数据源投影的替身:资产/市场类别只能来自这里,不是客户端常量。 */
const VENUES: VenueMetaLookup = new Map([
  ['binance', { assetClass: 'crypto', marketType: 'spot' }],
  ['coinbase', { assetClass: 'crypto', marketType: 'spot' }],
  ['hyperliquid', { assetClass: 'crypto', marketType: 'perp' }],
  ['fx', { assetClass: 'fx', marketType: 'fx' }],
  ['cn', { assetClass: 'equity', marketType: 'spot' }],
]);

const GROUPS: readonly WatchlistGroup[] = [
  { id: 'g1', name: '核心', parentId: null, order: 0 },
  { id: 'g2', name: '科技', parentId: null, order: 1 },
];

describe('venue / asset / market', () => {
  it('身份来自条目的 venue;资产按 venue 分类;Hyperliquid 是永续', () => {
    expect(venueOf(item('binance:BTCUSDT'))).toBe('binance');
    expect(venueOf(item('cn:600519'))).toBe('cn');
    expect(assetOf(item('binance:BTCUSDT'), VENUES)).toBe('crypto');
    expect(assetOf(item('hyperliquid:BTC'), VENUES)).toBe('crypto');
    expect(assetOf(item('fx:EURUSD'), VENUES)).toBe('fx');
    expect(assetOf(item('cn:600519'), VENUES)).toBe('stocks');
    expect(marketOf(item('hyperliquid:BTC'), VENUES)).toBe('perp');
    expect(marketOf(item('binance:BTCUSDT'), VENUES)).toBe('spot');
    // 没有源投影时不认识任何 venue,落回通用桶而不是猜交易所。
    expect(assetOf(item('binance:BTCUSDT'))).toBe('stocks');
    expect(marketOf(item('hyperliquid:BTC'))).toBe('spot');
  });

  it('条目自带的 family 优先:身份是加入时记下的,不靠 venue 投影重猜', () => {
    const perp = item('binance:BTCUSDT', { market: 'linear-usdt', family: 'perp' });
    expect(venueOf(perp)).toBe('binance');
    expect(assetOf(perp, VENUES)).toBe('crypto');
    expect(marketOf(perp, VENUES)).toBe('perp');
    // 现货条目仍按自身 family 判定。
    expect(marketOf(item('binance:BTCUSDT', { market: 'spot', family: 'spot' }), VENUES)).toBe('spot');
  });
});

describe('聚合规则', () => {
  it('crypto 去掉计价后缀;外汇的 USD 是身份的一部分', () => {
    expect(tickerKeyOf(item('binance:BTCUSDT'), VENUES)).toBe('BTC');
    expect(tickerKeyOf(item('hyperliquid:BTC'), VENUES)).toBe('BTC');
    expect(tickerKeyOf(item('coinbase:ETH-USD'), VENUES)).toBe('ETH');
    expect(tickerKeyOf(item('fx:EURUSD'), VENUES)).toBe('EURUSD');
    expect(tickerKeyOf(item('cn:600519'), VENUES)).toBe('600519');
    // 没有源投影就不去后缀:客户端不按前缀猜哪家是 crypto。
    expect(tickerKeyOf(item('binance:BTCUSDT'))).toBe('BTCUSDT');
    // 条目自带 ticker 时不再拆字符串（ticker 里还可能带市场段）。
    expect(tickerKeyOf(item('BINANCE:linear-usdt:BTC/USDT', { ticker: 'BTC/USDT' }), VENUES)).toBe('BTC/USDT');
    // 去后缀后什么都不剩时不清成空串。
    expect(tickerKeyOf(item('binance:USDT'), VENUES)).toBe('USDT');
  });

  it('同一代码跨场所折成一行;代表取视图里第一条;场所计数去重', () => {
    const rows = aggregateRows([
      item('binance:BTCUSDT', { id: 'a', order: 0 }),
      item('hyperliquid:BTC', { id: 'b', order: 1 }),
      item('binance:SOLUSDT', { id: 'c', order: 2 }),
      item('binance:BTCUSDT', { id: 'd', order: 3 }),
    ], VENUES);
    expect(rows.map((row) => row.item.id)).toEqual(['a', 'c']);
    expect(rows[0]?.venues).toEqual(['binance', 'hyperliquid']);
    expect(rows[1]?.venues).toEqual(['binance']);
  });

  it('平表不聚合,每条 membership 一行', () => {
    const rows = rowsOf([item('binance:BTCUSDT'), item('hyperliquid:BTC')]);
    expect(rows.map((row) => row.item.ticker)).toEqual(['BTCUSDT', 'BTC']);
    expect(rows[0]?.venues).toEqual(['binance']);
  });

  it('外汇/股票不跟 crypto 合并(USDT 与 USD 不是同一个代码)', () => {
    const rows = aggregateRows([item('binance:EURUSDT'), item('fx:EURUSD')], VENUES);
    expect(rows).toHaveLength(2);
  });
});

describe('分组', () => {
  const rows = rowsOf([
    item('hyperliquid:BTC', { id: 'hl' }),
    item('binance:BTCUSDT', { id: 'bn' }),
    item('cn:600519', { id: 'cn' }),
    item('fx:EURUSD', { id: 'fx' }),
  ]);

  it('不分组:一个无标题段,组内保持视图顺序', () => {
    const sections = groupRows(rows, 'none', { groups: GROUPS, t, venues: VENUES });
    expect(sections).toHaveLength(1);
    expect(sections[0]?.label).toBe('');
    expect(sections[0]?.rows.map((row) => row.item.id)).toEqual(['hl', 'bn', 'cn', 'fx']);
  });

  it('空视图没有组', () => {
    expect(groupRows([], 'venue', { groups: GROUPS, t, venues: VENUES })).toEqual([]);
  });

  it('venue:按 venue 名称排序,组内保持视图顺序', () => {
    const sections = groupRows(rows, 'venue', { groups: GROUPS, t, venues: VENUES });
    expect(sections.map((section) => section.label)).toEqual(['BINANCE', 'CN', 'FX', 'HYPERLIQUID']);
    expect(sections[0]?.rows.map((row) => row.item.id)).toEqual(['bn']);
    expect(sections[3]?.rows.map((row) => row.item.id)).toEqual(['hl']);
  });

  it('asset:固定 crypto→stocks→fx 顺序(不是译名字典序)', () => {
    const sections = groupRows(rows, 'asset', { groups: GROUPS, t, venues: VENUES });
    expect(sections.map((section) => section.label))
      .toEqual(['filter.crypto', 'filter.stocks', 'filter.fx']);
  });

  it('market:spot 在 perp 前', () => {
    const sections = groupRows(rows, 'market', { groups: GROUPS, t, venues: VENUES });
    expect(sections.map((section) => section.label)).toEqual(['filter.spot', 'filter.perp']);
  });

  it('section/sector:provider 没有元数据,只有一个未分类桶', () => {
    for (const mode of ['section', 'sector'] as const) {
      const sections = groupRows(rows, mode, { groups: GROUPS, t, venues: VENUES });
      expect(sections).toHaveLength(1);
      expect(sections[0]?.label).toBe('rowMode.unclassified');
      expect(sections[0]?.rows).toHaveLength(4);
    }
  });

  it('manual:按文档分组顺序;文档里没有的 groupId 显示原 id 排在最后', () => {
    const mixed = rowsOf([
      item('binance:BTCUSDT', { id: 'g2-1', groupId: 'g2' }),
      item('binance:ETHUSDT', { id: 'ghost', groupId: 'ghost' }),
      item('binance:SOLUSDT', { id: 'g1-1', groupId: 'g1' }),
    ]);
    const sections = groupRows(mixed, 'manual', { groups: GROUPS, t, venues: VENUES });
    expect(sections.map((section) => section.label)).toEqual(['核心', '科技', 'ghost']);
    expect(sections[0]?.rows.map((row) => row.item.id)).toEqual(['g1-1']);
    // 没有 groupId 的行落到「未分类」,不显示一个空标题。
    const orphan = groupRows(rowsOf([item('binance:BTCUSDT', { groupId: '' })]), 'manual', { groups: GROUPS, t, venues: VENUES });
    expect(orphan[0]?.label).toBe('rowMode.unclassified');
  });
});

/** 一个内存 Storage(不依赖 jsdom 全局)。 */
function fakeStorage(initial: Record<string, string> = {}, throwOnWrite = false): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    clear: () => { map.clear(); },
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => { map.delete(key); },
    setItem: (key: string, value: string) => {
      if (throwOnWrite) throw new Error('quota');
      map.set(key, value);
    },
  } as Storage;
}

describe('行模式偏好', () => {
  it('坏值降级到默认;未知枚举逐字段回退', () => {
    expect(normalizeRowView(null)).toEqual(DEFAULT_ROW_VIEW);
    expect(normalizeRowView('x')).toEqual(DEFAULT_ROW_VIEW);
    expect(normalizeRowView({ mode: 'nope', group: 'venue' }))
      .toEqual({ mode: 'normal', group: 'venue' });
    expect(normalizeRowView({ mode: 'aggregated', group: 'nope' }))
      .toEqual({ mode: 'aggregated', group: 'none' });
  });

  it('写入后读回;坏 JSON 与空值都退回默认', () => {
    const storage = fakeStorage();
    writeRowView({ mode: 'aggregated', group: 'venue' }, storage);
    expect(readRowView(storage)).toEqual({ mode: 'aggregated', group: 'venue' });
    expect(storage.getItem(ROW_VIEW_STORAGE_KEY)).toContain('aggregated');
    expect(readRowView(fakeStorage({ [ROW_VIEW_STORAGE_KEY]: '{' }))).toEqual(DEFAULT_ROW_VIEW);
    expect(readRowView(fakeStorage({ [ROW_VIEW_STORAGE_KEY]: '' }))).toEqual(DEFAULT_ROW_VIEW);
  });

  it('没有存储/存储抛错时失败开放', () => {
    expect(readRowView(null)).toEqual(DEFAULT_ROW_VIEW);
    expect(() => writeRowView(DEFAULT_ROW_VIEW, null)).not.toThrow();
    const throwing = fakeStorage({}, true);
    // getItem 正常但 setItem 抛:不能把「存不下」升级成界面错误。
    expect(() => writeRowView({ mode: 'aggregated', group: 'none' }, throwing)).not.toThrow();
    expect(readRowView(throwing)).toEqual(DEFAULT_ROW_VIEW);
  });

  it('localStorage 的读取本身抛错时也退到默认(不把隐私模式当错误)', () => {
    const getter = vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(readRowView()).toEqual(DEFAULT_ROW_VIEW);
    expect(() => writeRowView(DEFAULT_ROW_VIEW)).not.toThrow();
    getter.mockRestore();
  });
});
