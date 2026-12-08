// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股指数卡：分时缺失只少一条曲线。
 *
 * @module dsh-invest-market/tests/client/modules/index-board
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { IndexBoard } from '../../../src/client/components/modules/index-board.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { IndexQuote, TrendsPayload } from '../../../src/client/market-data.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 英文文案：按字典 key 取并插值（与真实 Translate 同形）。 */
const translate = (key: string, params?: Record<string, string | number>): string =>
  interpolate((DICT_EN as Record<string, string>)[key] ?? key, params);

/** 一条指数报价。 */
function quote(id: 'sse' | 'szse' | 'chinext' | 'star50', price: number, changePct: number): IndexQuote {
  return {
    id, ticker: 'sh000001', price, previousClose: price - 1, open: price, high: price, low: price,
    change: 1, changePct, amount: 650_000_000_000, marketTime: '2026-11-20 15:00:00',
  };
}

/** 一条分时。 */
function trends(ids: readonly string[]): TrendsPayload {
  return {
    series: ids.map((id) => ({
      id,
      previousClose: 100,
      points: [
        { time: '09:30', price: 101, averagePrice: 101 },
        { time: '09:31', price: 99, averagePrice: 100 },
      ],
    })),
    unavailable: [],
  };
}

/** 挂四个指数卡。 */
function mountBoard(options: {
  quotes?: readonly IndexQuote[];
  unavailable?: readonly IndexQuote['id'][];
  trends?: TrendsPayload;
  trendsLoading?: boolean;
  onOpen?: (id: IndexQuote['id'], quote: IndexQuote) => void;
} = {}): Mounted {
  const quotes = options.quotes ?? [
    quote('sse', 3534.83, 1.2), quote('szse', 10280.7, -2.8),
    quote('chinext', 2219.45, -3.2), quote('star50', 1350.58, -5.1),
  ];
  return mount(createElement(IndexBoard, {
    quotes,
    unavailable: options.unavailable ?? [],
    trends: options.trends,
    trendsLoading: options.trendsLoading ?? false,
    t: translate,
    locale: 'en',
    ...(options.onOpen === undefined ? {} : { onOpen: options.onOpen }),
  }));
}

describe('IndexBoard', () => {
  it('四张卡都在，价格 / 涨跌额 / 涨跌幅 / 成交额可读', () => {
    mounted = mountBoard();
    expect(mounted.queryAll('.dsh-invest-market-index')).toHaveLength(4);
    expect(mounted.text()).toContain('3,534.83');
    expect(mounted.text()).toContain('+1.20%');
    expect(mounted.text()).toContain('-5.10%');
    expect(mounted.text()).toContain('+1.00');
    expect(mounted.text()).toContain('650.00B');
  });

  it('卡片 title 带今开 / 最高 / 最低 / 昨收', () => {
    mounted = mountBoard();
    const tile = mounted.queryAll('.dsh-invest-market-index')[0] as HTMLElement | undefined;
    expect(tile?.title).toContain('Open');
    expect(tile?.title).toContain('Prev close');
  });

  it('只有拿到分时的卡才画曲线；加载中是占位，确定缺失才写「分时不可用」', () => {
    mounted = mountBoard({ trends: trends(['sse']), trendsLoading: false });
    expect(mounted.queryAll('.dsh-invest-market-index-spark svg')).toHaveLength(1);
    expect(mounted.queryAll('.dsh-invest-market-index-spark-empty')).toHaveLength(3);
    expect(mounted.text()).toContain(DICT_EN['trends.unavailable']);

    mounted.unmount();
    mounted = mountBoard({ trends: undefined, trendsLoading: true });
    expect(mounted.queryAll('.dsh-invest-market-index-spark svg')).toHaveLength(0);
    expect(mounted.queryAll('.dsh-invest-market-index-spark-pending')).toHaveLength(4);
    expect(mounted.text()).not.toContain(DICT_EN['trends.unavailable']);
  });

  it('声明不可用的指数标「暂不可用」并变灰，已有报价不丢', () => {
    mounted = mountBoard({ unavailable: ['chinext'] });
    const tile = mounted.queryAll('.dsh-invest-market-index')[2];
    expect(tile?.textContent).toContain(DICT_EN['state.unavailable']);
    expect(tile?.className).toContain('is-unavailable');
    // 报价还在：这一帧声明了不可用，不代表把上一帧的数字抹掉。
    expect(tile?.querySelector('.dsh-invest-market-index-price')?.textContent).toBe('2,219.45');
  });

  it('可点的卡把 id 与报价交给打开动作；不可用卡不可点', async () => {
    const onOpen = vi.fn();
    mounted = mountBoard({ unavailable: ['star50'], onOpen });
    const clickable = mounted.queryAll('.dsh-invest-market-index.is-clickable') as HTMLElement[];
    expect(clickable).toHaveLength(3);
    await flush(() => { clickable[0]?.click(); });
    expect(onOpen).toHaveBeenCalledWith('sse', expect.objectContaining({ price: 3534.83 }));
    expect(
      (mounted.queryAll('.dsh-invest-market-index')[3] as HTMLElement | undefined)?.className,
    ).not.toContain('is-clickable');
  });

  it('没有打开动作时四张卡都不可点（旧宿主）', () => {
    mounted = mountBoard();
    expect(mounted.queryAll('.dsh-invest-market-index.is-clickable')).toHaveLength(0);
  });
});
