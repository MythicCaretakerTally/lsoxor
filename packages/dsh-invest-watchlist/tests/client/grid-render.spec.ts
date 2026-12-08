// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 单元格渲染:数字/名称/走势/分组标题,以及空走势的占位。
 */

import { describe, expect, it } from 'vitest';
import { cellOf, paletteFrom, sparkRenderer, type WatchlistCustomCell } from '../../src/client/grid-render.ts';
import type { ResolvedColumn } from '../../src/client/columns.ts';

const palette = paletteFrom(null);

function column(id: string): ResolvedColumn {
  return { contribution: { id }, width: 90, visible: true } as unknown as ResolvedColumn;
}

describe('cellOf', () => {
  it('走势列少于两点时给占位符', () => {
    const cell = cellOf(column('dsh-invest-watchlist:spark'), '', 0, false, palette, undefined);
    expect(cell.kind).toBe('text');
    expect((cell as { displayData: string }).displayData).toBe('—');
  });

  it('走势列有数据时是自定义 cell', () => {
    const cell = cellOf(column('dsh-invest-watchlist:spark'), '1,2,3', 0, false, palette, undefined);
    expect(cell.kind).toBe('custom');
    expect((cell as unknown as { data: { values: number[] } }).data.values).toEqual([1, 2, 3]);
  });

  it('AI 格带单行刷新态时仍按两行画,并保留刷新按钮标记', () => {
    const cell = cellOf(
      column('dsh-invest-watchlist:ai.col-1'),
      { lines: [{ text: '世界 · 逆位', tone: 'none' }, { text: '这轮还没走完', tone: 'none' }], refreshing: true },
      0,
      false,
      palette,
      undefined,
    );
    expect(cell.kind).toBe('custom');
    const data = (cell as unknown as {
      data: { lines: readonly unknown[]; aiRefreshable?: boolean; aiRefreshing?: boolean };
    }).data;
    expect(data.lines).toHaveLength(2);
    expect(data.aiRefreshable).toBe(true);
    expect(data.aiRefreshing).toBe(true);
  });

  it('走势列的第三段是每个点的横坐标;缺席时按点数铺满', () => {
    const cell = cellOf(column('dsh-invest-watchlist:spark'), '1,2,3;;x:0,250,500', 0, false, palette, undefined);
    expect((cell as unknown as { data: { xs?: unknown } }).data.xs).toEqual([0, 0.25, 0.5]);
    const plain = cellOf(column('dsh-invest-watchlist:spark'), '1,2,3', 0, false, palette, undefined);
    expect((plain as unknown as { data: { xs?: unknown } }).data.xs).toBeUndefined();
  });

  it('走势方向取最后一点对零点,不是首点', () => {
    const withZero = cellOf(column('dsh-invest-watchlist:spark'), '12,11,11.5;;;z:11', 0, false, palette, undefined);
    expect((withZero as unknown as { data: { up: boolean } }).data.up).toBe(true);
    const firstOnly = cellOf(column('dsh-invest-watchlist:spark'), '12,11,11.5', 0, false, palette, undefined);
    expect((firstOnly as unknown as { data: { up: boolean } }).data.up).toBe(false);
  });

  it('股票名称做标题,代码与交易所标签退到副行', () => {
    const cell = cellOf(column('dsh-invest-watchlist:name'), '贵州茅台\u0000600519\u0000SH\u0000实时', 0, false, palette, undefined);
    expect(cell.kind).toBe('custom');
    expect((cell as unknown as { data: unknown }).data).toMatchObject({
      kind: 'name',
      text: '贵州茅台',
      sub: '600519',
      chips: [{ tone: 'venue', label: 'SH' }],
    });
  });

  it('第七段的板块与交收做成带色调的标签', () => {
    const cell = cellOf(
      column('dsh-invest-watchlist:name'),
      '贵州茅台\u0000600519\u0000TENCENT\u0000实时\u0000\u0000\u0000main:主板,t1:T+1',
      0,
      false,
      palette,
      undefined,
    );
    expect((cell as unknown as { data: unknown }).data).toMatchObject({
      kind: 'name',
      text: '贵州茅台',
      sub: '600519',
      chips: [
        { tone: 'venue', label: 'TENCENT' },
        { tone: 'main', label: '主板' },
        { tone: 't1', label: 'T+1' },
      ],
    });
    expect((cell as unknown as { copyData: string }).copyData).toBe('贵州茅台 600519 TENCENT 主板 T+1');
  });

  it('A 股的 stock 市场段不把标题换成代码', () => {
    const cell = cellOf(
      column('dsh-invest-watchlist:name'),
      '贵州茅台\u0000600519\u0000TENCENT\u0000实时\u0000\u0000stock',
      0,
      false,
      palette,
      undefined,
    );
    expect((cell as unknown as { data: unknown }).data).toMatchObject({
      kind: 'name',
      text: '贵州茅台',
      sub: '600519',
      chips: [{ tone: 'venue', label: 'TENCENT' }],
    });
  });

  it('加密货币用代码做标题,交易类型与市场都是标签(旧形态带 spot: 前缀)', () => {
    const cell = cellOf(column('dsh-invest-watchlist:name'), 'spot:BTC/USDT\u0000BTC/USDT\u0000BINANCE\u0000live', 0, false, palette, undefined);
    expect((cell as unknown as { data: unknown }).data).toMatchObject({
      kind: 'name',
      text: 'BTC/USDT',
      sub: '',
      chips: [
        { tone: 'kind', label: '现货' },
        { tone: 'venue', label: 'BINANCE' },
      ],
    });
  });

  it('数字列的涨跌色进 themeOverride', () => {
    const cell = cellOf(
      column('dsh-invest-watchlist:pct'),
      1.2,
      0,
      false,
      palette,
      (() => '+1.2%') as never,
      (() => ({ color: 'var(--wl-up)' })) as never,
    );
    expect((cell as unknown as { themeOverride?: { textDark?: string } }).themeOverride?.textDark).toBe(palette.up);
  });

  it('价格列合并涨幅(主)与最新价(副)', () => {
    const cell = cellOf(
      column('dsh-invest-watchlist:price'),
      1507.96,
      0,
      false,
      palette,
      undefined,
      undefined,
      { 'dsh-invest-watchlist:pct': 1.55 },
    );
    expect((cell as unknown as { data: unknown }).data).toMatchObject({
      kind: 'quote',
      text: '+1.55%',
      sub: '1,507.96',
    });
  });

  it('解析期拆掉前缀后,交易类型来自第六段', () => {
    const cell = cellOf(column('dsh-invest-watchlist:name'), 'BTC/USDT\u0000BTC/USDT\u0000BINANCE\u0000live\u0000\u0000spot', 0, false, palette, undefined);
    expect((cell as unknown as { data: unknown }).data).toMatchObject({
      kind: 'name',
      text: 'BTC/USDT',
      sub: '',
      chips: [
        { tone: 'kind', label: '现货' },
        { tone: 'venue', label: 'BINANCE' },
      ],
    });
  });

  it('分组标题行是 section cell', () => {
    const cell = cellOf(column('dsh-invest-watchlist:name'), '股票\u000021', 0, true, palette, undefined);
    expect(cell.kind).toBe('custom');
    expect((cell as unknown as { data: unknown }).data).toMatchObject({ kind: 'section', text: '股票', sub: '21' });
  });
});

describe('sparkRenderer', () => {
  /** 只记折线顶点的 2D 上下文替身。 */
  function recordingContext(points: { x: number; y: number }[]): CanvasRenderingContext2D {
    return {
      save() {},
      restore() {},
      beginPath() {},
      rect() {},
      clip() {},
      moveTo(x: number, y: number) { points.push({ x, y }); },
      lineTo(x: number, y: number) { points.push({ x, y }); },
      stroke() {},
      setLineDash() {},
      strokeStyle: '',
      lineWidth: 0,
      globalAlpha: 1,
    } as unknown as CanvasRenderingContext2D;
  }

  it('零点横虚线画在昨收上', () => {
    const dashes: number[][] = [];
    const points: { x: number; y: number }[] = [];
    const ctx = {
      ...recordingContext(points),
      setLineDash(dash: number[]) { dashes.push([...dash]); },
    } as unknown as CanvasRenderingContext2D;
    const cell = cellOf(
      column('dsh-invest-watchlist:spark'),
      '1,2,3;;;z:2',
      0,
      false,
      palette,
      undefined,
    ) as WatchlistCustomCell;
    sparkRenderer.draw({
      ctx,
      rect: { x: 0, y: 0, width: 64, height: 24 },
      theme: {},
    } as never, cell);
    expect(points[0]).toEqual({ x: 0, y: 12 });
    expect(points[1]).toEqual({ x: 64, y: 12 });
    expect(dashes).toContainEqual([3, 3]);
  });

  it('按每个点的横坐标摆点:盘中只占左边,没有才铺满', () => {
    const draw = (raw: string): { x: number; y: number }[] => {
      const points: { x: number; y: number }[] = [];
      const cell = cellOf(
        column('dsh-invest-watchlist:spark'),
        raw,
        0,
        false,
        palette,
        undefined,
      ) as WatchlistCustomCell;
      sparkRenderer.draw({
        ctx: recordingContext(points),
        rect: { x: 0, y: 0, width: 64, height: 24 },
        theme: {},
      } as never, cell);
      return points;
    };
    expect(draw('1,2,3;;x:0,250,500').at(-1)!.x).toBeCloseTo(64 * 0.5, 5);
    // 没有横坐标时仍是按点数铺满。
    expect(draw('1,2,3').at(-1)!.x).toBeCloseTo(64, 5);
  });
});
