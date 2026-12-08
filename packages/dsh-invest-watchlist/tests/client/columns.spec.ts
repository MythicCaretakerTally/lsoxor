/**
 * 列合并与视图持久化。
 */

import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_COLUMN_IDS,
  builtInColumns,
  clampWidth,
  columnTitle,
  fieldCatalogColumns,
  isSortableKind,
  moveColumn,
  resolveColumns,
  syncViewColumns,
  withColumnVisibility,
  withColumnWidth,
  withSort,
} from '../../src/client/columns.ts';
import { instrumentRefKey } from 'dsh-invest/identity';
import type { WatchlistColumnContribution, WatchlistQuote, WatchlistView } from 'dsh-invest/client/service';
import { DICT_EN, interpolate } from '../../src/client/i18n.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { COLUMN_MIN_WIDTHS } from '../../src/client/grid.ts';

const t = (key: string): string => interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key);

/** 注入列。 */
function injected(id = 'alert:pe'): WatchlistColumnContribution {
  return { id, title: 'PE', width: 80, cell: () => '—' };
}

describe('内建列', () => {
  it('10 列、顺序固定、标题跟随语言', () => {
    const columns = builtInColumns(() => t);
    expect(columns.map((column) => column.id)).toEqual([...BUILT_IN_COLUMN_IDS]);
    expect(columns).toHaveLength(10);
    expect(columnTitle(columns[0]!.title)).toBe('名称 / 代码');
    expect(columnTitle(columns[0]!.title)).toBe(t('column.name'));
    // 没有行情时名字格显示条目自带的 ticker,不是整串 id。
    expect(columns[0]!.cell({ item: { id: 'i', venue: 'cn', ticker: '1', groupId: 'g', order: 0, addedAt: 1 }, t })).toBe('1');
  });

  it('资金费率列:双语文案、宽度 84、不可排序、默认隐藏', () => {
    const columns = builtInColumns(() => t);
    const funding = columns.find((column) => column.id === 'dsh-invest-watchlist:funding');
    expect(funding).toBeDefined();
    expect(columnTitle(funding!.title)).toBe(DICT_ZH['column.funding']);
    expect(DICT_ZH['column.funding']).toBe('资金费率');
    expect(DICT_EN['column.funding']).toBe('Funding');
    expect(funding!.width).toBe(84);
    expect(funding!.align).toBe('right');
    /*
     * `sortItems` 没有 funding 分支:把它标成可排序,表头会显示可点、点了却退回
     * 按 `order` 排 —— 一次静默的错误排序,比不可点更糟。
     */
    expect(isSortableKind('funding')).toBe(false);
    const resolved = resolveColumns(columns, undefined);
    expect(resolved.find((column) => column.contribution.id === 'dsh-invest-watchlist:funding')?.visible)
      .toBe(false);
  });

  it('内建列的 cell 对缺行情给出可读占位', () => {
    const columns = builtInColumns(() => t);
    const byId = new Map(columns.map((column) => [column.id, column]));
    const item = { id: 'i', venue: 'cn', ticker: '1', groupId: 'g', order: 0, addedAt: 1 };
    expect(byId.get('dsh-invest-watchlist:price')?.cell({ item, t })).toBe('—');
    expect(byId.get('dsh-invest-watchlist:spark')?.cell({ item, t })).toBe('');
    expect(byId.get('dsh-invest-watchlist:funding')?.cell({ item, t })).toBe('—');
    // 没有行情时状态列说的是「无行情」,而不是一个看起来像数据的占位符。
    expect(byId.get('dsh-invest-watchlist:status')?.cell({ item, t })).toBe(DICT_ZH['status.noQuote']);
  });

  it('资金费率格:两位小数带百分号;有行情时读 funding', () => {
    const item = { id: 'i', venue: 'cn', ticker: '1', groupId: 'g', order: 0, addedAt: 1 };
    const quote = {
      key: instrumentRefKey({ venue: 'cn', ticker: '1' }),
      price: 10,
      prevClose: 9,
      pct: 1,
      chg: 1,
      funding: 0.0123,
      providerId: 'test:x',
      asOf: 1,
      fetchedAt: 1,
      stale: false,
    } satisfies WatchlistQuote;
    const funding = builtInColumns(() => t).find((one) => one.id === 'dsh-invest-watchlist:funding');
    expect(funding?.cell({ item, quote, t })).toBe('0.01%');
  });
});

describe('状态列', () => {
  const item = { id: 'i', venue: 'cn', ticker: '1', groupId: 'g', order: 0, addedAt: 1 };

  /** 一只行情;`age` 是 bar 距现在多久。 */
  function quote(age: number, patch: Partial<WatchlistQuote> = {}): WatchlistQuote {
    const now = Date.now();
    return {
      key: instrumentRefKey({ venue: 'cn', ticker: '1' }),
      code: '1',
      name: '一',
      price: 10,
      prevClose: 9,
      pct: 1,
      chg: 1,
      providerId: 'test:x',
      asOf: now - age,
      fetchedAt: now,
      stale: false,
      ...patch,
    };
  }

  /** 状态列的 cell 文本。 */
  function statusOf(quoteValue: WatchlistQuote | undefined): string {
    const column = builtInColumns(() => t).find((one) => one.id === 'dsh-invest-watchlist:status');
    const props = { item, t, ...(quoteValue === undefined ? {} : { quote: quoteValue }) };
    return String(column?.cell(props) ?? '');
  }

  it('五个状态词都放得进 56px 的列宽(中英各一份)', () => {
    /*
     * 状态列是 Task 1 定死的 56px,不因为译文变宽而改档位 —— 所以译文必须短。
     * 估算按 12px 字号:中日韩字符 12px、其它 7px,加 8px 单元格内边距。
     */
    const width = COLUMN_MIN_WIDTHS['status'] ?? 0;
    const estimate = (text: string): number => {
      let total = 8;
      for (const char of text) total += /[\u3400-\u9fff]/.test(char) ? 12 : 7;
      return total;
    };
    const keys = ['status.live', 'status.delayed', 'status.stale', 'status.noQuote', 'status.simulated'] as const;
    for (const key of keys) {
      expect(estimate(DICT_ZH[key]), `zh ${key}`).toBeLessThanOrEqual(width);
      expect(estimate(DICT_EN[key]), `en ${key}`).toBeLessThanOrEqual(width);
    }
    // 英文状态词不靠缩写蒙过去:五个字符是上限(Delayed / No quote 都超了)。
    for (const key of keys) expect(DICT_EN[key].length, key).toBeLessThanOrEqual(5);
  });

  it('新鲜 / 延迟 / 过期 / 模拟 / 无行情', () => {
    expect(statusOf(quote(1_000))).toBe(DICT_ZH['status.live']);
    expect(statusOf(quote(10 * 60_000))).toBe(DICT_ZH['status.delayed']);
    expect(statusOf(quote(31 * 60_000))).toBe(DICT_ZH['status.stale']);
    expect(statusOf(quote(1_000, { providerId: 'dsh-invest:simulated' }))).toBe(DICT_ZH['status.simulated']);
    expect(statusOf(undefined)).toBe(DICT_ZH['status.noQuote']);
  });
});

describe('宽度', () => {
  it('夹到 40–600,非数回落到 120', () => {
    expect(clampWidth(Number.NaN)).toBe(120);
    expect(clampWidth(-1)).toBe(40);
    expect(clampWidth(601)).toBe(600);
    expect(clampWidth(176)).toBe(176);
  });
});

describe('合并', () => {
  it('没有 view 时按注册顺序,宽度来自贡献;注入列默认隐藏', () => {
    const resolved = resolveColumns([injected('a:a'), injected('b:b')], undefined);
    expect(resolved.map((column) => column.contribution.id)).toEqual(['a:a', 'b:b']);
    expect(resolved[0]?.width).toBe(80);
    expect(resolved[0]?.visible).toBe(false);
  });

  it('view 的 order/width/visible 生效;未知列 id 不影响渲染但会被写回保留', () => {
    const view: WatchlistView = {
      sort: { key: 'pct', dir: 'desc' },
      columns: [
        { id: 'b:b', order: 0, width: 100, visible: false },
        { id: 'a:a', order: 1, width: 10, visible: true },
        { id: 'gone:x', order: 2, width: 90, visible: true },
      ],
    };
    const resolved = resolveColumns([injected('a:a'), injected('b:b')], view);
    expect(resolved.map((column) => column.contribution.id)).toEqual(['b:b', 'a:a']);
    expect(resolved[0]).toMatchObject({ width: 100, visible: false });
    expect(resolved[1]?.width).toBe(40);
    const synced = syncViewColumns(view, resolved);
    expect(synced.map((entry) => entry.id)).toEqual(['b:b', 'a:a', 'gone:x']);
    expect(synced[2]?.width).toBe(90);
  });

  it('显示顺序相同时按 id 排,避免注册顺序不稳定', () => {
    const view: WatchlistView = {
      sort: { key: 'order', dir: 'asc' },
      columns: [
        { id: 'b:b', order: 0, width: 100, visible: true },
        { id: 'a:a', order: 0, width: 100, visible: true },
      ],
    };
    expect(resolveColumns([injected('a:a'), injected('b:b')], view).map((column) => column.contribution.id))
      .toEqual(['a:a', 'b:b']);
  });
});

describe('视图写回', () => {
  const view: WatchlistView = {
    sort: { key: 'pct', dir: 'desc' },
    columns: [{ id: 'a:a', order: 0, width: 80, visible: true }],
  };
  const columns = resolveColumns([injected('a:a'), injected('b:b')], view);

  it('改显隐', () => {
    const next = withColumnVisibility(view, columns, 'b:b', false);
    expect(next.sort).toEqual(view.sort);
    expect(next.columns.find((entry) => entry.id === 'b:b')?.visible).toBe(false);
  });

  it('改宽度(夹住)', () => {
    expect(withColumnWidth(view, columns, 'a:a', 999).columns.find((entry) => entry.id === 'a:a')?.width).toBe(600);
    expect(withColumnWidth(undefined, columns, 'a:a', 100).columns[0]?.width).toBe(100);
  });

  it('上移/下移;边界与不存在 id 时原样写回', () => {
    expect(moveColumn(view, columns, 'b:b', -1).columns.map((entry) => entry.id)).toEqual(['b:b', 'a:a']);
    expect(moveColumn(view, columns, 'a:a', -1).columns.map((entry) => entry.id)).toEqual(['a:a', 'b:b']);
    expect(moveColumn(view, columns, 'nope', 1).columns.map((entry) => entry.id)).toEqual(['a:a', 'b:b']);
    expect(moveColumn(undefined, [], 'nope', 1).sort).toEqual({ key: 'order', dir: 'asc' });
  });

  it('改排序保留未知列', () => {
    const withUnknown: WatchlistView = {
      sort: { key: 'order', dir: 'asc' },
      columns: [{ id: 'gone:x', order: 9, width: 90, visible: true }],
    };
    expect(withSort(withUnknown, 'price', 'desc')).toEqual({
      sort: { key: 'price', dir: 'desc' },
      columns: withUnknown.columns,
    });
    expect(withSort(undefined, 'pct', 'asc')).toEqual({ sort: { key: 'pct', dir: 'asc' }, columns: [] });
  });
});

describe('注入列默认隐藏', () => {
  it('内建可见、注入默认隐藏', () => {
    const price = builtInColumns(() => t).find((column) => column.id === 'dsh-invest-watchlist:price')!;
    expect(resolveColumns([price], undefined)[0]?.visible).toBe(true);
    expect(resolveColumns([injected('tencent:open')], undefined)[0]?.visible).toBe(false);
  });
});

describe('字段目录列', () => {
  it('单字段列按 id 后缀去重；组合列不抑制', () => {
    const existing = [injected('tencent:open'), injected('sina:range')];
    const columns = fieldCatalogColumns([
      { id: 'open', kind: 'price' },
      { id: 'high', kind: 'price' },
      { id: 'pe', kind: 'ratio' },
    ], existing, () => t, 'zh');
    expect(columns.map((column) => column.id)).toEqual([
      'dsh-invest-watchlist:field.high',
      'dsh-invest-watchlist:field.pe',
    ]);
    expect((columns[0]!.title as () => string)()).toBe('最高价');
    expect(columns[0]!.data).toEqual(['high']);
  });

  it('目录列默认隐藏', () => {
    const columns = fieldCatalogColumns([{ id: 'high', kind: 'price' }], [], () => t, 'zh');
    const resolved = resolveColumns(columns, undefined);
    expect(resolved[0]?.visible).toBe(false);
  });

  it('cell 格式化，有字段时间戳时挂 title', () => {
    const [column] = fieldCatalogColumns([{ id: 'pe', kind: 'ratio' }], [], () => t, 'zh');
    expect(column!.cell({
      item: {} as never,
      quote: { cells: { pe: 22.123 }, fieldAsOf: { pe: 1_700_000_000_000 } } as never,
      t,
    })).toMatchObject({ props: { title: expect.any(String) } });
  });
});
