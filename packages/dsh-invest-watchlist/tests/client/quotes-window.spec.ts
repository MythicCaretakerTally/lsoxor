/**
 * 可见窗口 → 报价订阅面:字段并集与规范化后的推送面。
 *
 * `quotesWindowOf` / `quotesRowsOf` 与旧的 `subscribe(ids)` 回退都已删除;
 * 这里只钉剩下的两条纯函数与「没有 `subscribeRows` 就不订阅」。
 */

import { describe, expect, it, vi } from 'vitest';
import type { WatchlistColumnContribution } from 'dsh-invest/client/service';
import type { WatchlistRowKey } from '../../src/client/store.ts';
import { quotesFieldsOf, quotesStreamOf } from '../../src/client/quotes-window.ts';
import type { ResolvedColumn } from '../../src/client/columns.ts';

function column(id: string, data?: readonly string[]): ResolvedColumn {
  return {
    contribution: {
      id,
      title: id,
      width: 80,
      ...(data === undefined ? {} : { data }),
      cell: () => null,
    } as WatchlistColumnContribution,
    width: 80,
    visible: true,
    order: 0,
  };
}

const ROWS: readonly WatchlistRowKey[] = [
  { venue: 'binance', market: 'spot', ticker: 'BTCUSDT' },
  { venue: 'tencent', ticker: '600519' },
];

describe('quotesFieldsOf', () => {
  it('只并可见列声明的字段', () => {
    const columns = [
      column('dsh-invest-watchlist:price', ['price']),
      column('tencent:open', ['open']),
      column('dsh-invest-watchlist:name'),
      column('x:price', ['price']),
    ];
    expect(quotesFieldsOf(columns)).toEqual(['open', 'price']);
  });

  it('没有字段时给空数组', () => {
    expect(quotesFieldsOf([column('dsh-invest-watchlist:name')])).toEqual([]);
  });
});

describe('quotesStreamOf', () => {
  it('没有 face 或不支持 subscribeRows 时返回 undefined(不再回退 ids)', () => {
    expect(quotesStreamOf(undefined)).toBeUndefined();
    expect(quotesStreamOf({ subscribe: vi.fn() } as never)).toBeUndefined();
  });

  it('能力清单没有 quoteFields 时不走订阅面', () => {
    const subscribeRows = vi.fn(() => () => undefined);
    expect(quotesStreamOf({ subscribeRows } as never, ['watchlist'])).toBeUndefined();
    expect(subscribeRows).not.toHaveBeenCalled();
  });

  it('subscribeRows 原样收结构化窗口', () => {
    const subscribeRows = vi.fn(() => () => undefined);
    const stream = quotesStreamOf({ subscribeRows } as never);
    expect(stream).toBeDefined();
    const window = { rows: ROWS, fields: ['pe'], refreshSec: 5 };
    const stop = stream!.subscribe(window, () => {});
    expect(subscribeRows).toHaveBeenCalledWith(window, expect.any(Object));
    expect(typeof stop).toBe('function');
  });

  it('tableDelta 能力把 delta 透传给宿主,并接上 onQuotesDelta', () => {
    const subscribeRows = vi.fn(() => () => undefined);
    const stream = quotesStreamOf({ subscribeRows } as never, ['quoteFields', 'tableDelta']);
    const onQuotes = vi.fn();
    const onDelta = vi.fn();
    stream!.subscribe({ rows: ROWS, fields: [], refreshSec: 5 }, onQuotes, undefined, undefined, onDelta);
    const [window, handlers] = subscribeRows.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(window).toMatchObject({ delta: true });
    expect(handlers['onQuotes']).toBe(onQuotes);
    expect(typeof handlers['onQuotesDelta']).toBe('function');
  });

  it('没有 tableDelta 时不发 delta,也不挂 onQuotesDelta', () => {
    const subscribeRows = vi.fn(() => () => undefined);
    const stream = quotesStreamOf({ subscribeRows } as never, ['quoteFields']);
    stream!.subscribe({ rows: ROWS, fields: [], refreshSec: 5 }, () => {}, undefined, undefined, vi.fn());
    const [window, handlers] = subscribeRows.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(window).not.toHaveProperty('delta');
    expect(handlers).not.toHaveProperty('onQuotesDelta');
  });
});
