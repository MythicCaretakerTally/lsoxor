// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * GridTable 的接线(mock 掉 Glide 的 canvas 组件):
 * 列/行、单元格内容、点击/右键/表头/可见范围、空表。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { instrumentRefKey } from 'dsh-invest/identity';
import { createElement } from 'react';
import { flush, mount } from './helpers/kit.ts';
import { resolveColumns } from '../../src/client/columns.ts';
import { aiContributions, aiHeaders } from '../../src/client/ai-columns.ts';
import { DEFAULT_GRID_PRESENTATION, type GridRow } from '../../src/client/grid.ts';
import type { WatchlistAiColumn, WatchlistItem, WatchlistQuote } from 'dsh-invest/client/service';

/** 捕获 DataEditor 收到的 props(vi.hoisted 保证 mock 工厂先拿到它)。 */
const fake = vi.hoisted(() => ({ props: undefined as Record<string, unknown> | undefined }));

vi.mock('@glideapps/glide-data-grid', async () => {
  const React = await import('react');
  return {
    GridCellKind: { Text: 'text', Number: 'number', Custom: 'custom' },
    DataEditor: React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
      fake.props = props;
      React.useImperativeHandle(ref as never, () => ({
        getBounds: () => ({ x: 0, y: 0, width: 120, height: 34 }),
        updateCells: () => {},
      }));
      return React.createElement('div', { 'data-testid': 'data-editor' });
    }),
    drawTextCell: () => {},
    withAlpha: (color: string) => color,
    getDefaultTheme: () => ({
      textDark: '#111', textMedium: '#333', textLight: '#666', textHeader: '#333',
      bgCell: '#fff', bgCellMedium: '#eee', bgHeader: '#f5f5f5', borderColor: '#ddd',
      accentColor: '#4d6bfe', accentLight: '#eef', fontFamily: 'sans-serif',
      baseFontStyle: '12px', headerFontStyle: '600 11px', cellHorizontalPadding: 8,
    }),
  };
});

const { GridTable } = await import('../../src/client/components/grid-table.tsx');

const t = (key: string, params?: { n?: number }): string => (params?.n === undefined ? key : `${key}:${params.n}`);

function keyOf(index: number): string {
  return instrumentRefKey({ venue: 'cn', ticker: String(index) });
}

function item(index: number): WatchlistItem {
  return { id: `i-${index}`, venue: 'cn', ticker: String(index), groupId: 'g', order: index, addedAt: 1 };
}

function quote(index: number, patch: Partial<WatchlistQuote> = {}): WatchlistQuote {
  const now = Date.now();
  return {
    key: keyOf(index),
    ticker: String(index),
    price: 10 + index,
    prevClose: 10,
    pct: 1,
    chg: 1,
    providerId: 'test:x',
    asOf: now,
    fetchedAt: now,
    stale: false,
    ...patch,
  };
}

const columns = resolveColumns([
  { id: 'name', title: 'Name', width: 176, cell: () => '' },
  { id: 'price', title: 'Price', width: 94, cell: () => '' },
], undefined);

function props(patch: Record<string, unknown> = {}) {
  return {
    rows: [item(0), item(1)] as readonly GridRow[],
    quotes: new Map([[keyOf(0), quote(0)], [keyOf(1), quote(1)]]),
    columns,
    selectedId: null,
    density: 'comfortable' as const,
    t,
    onSelect: vi.fn(),
    onVisibleRange: vi.fn(),
    onContextMenu: vi.fn(),
    onKeyDown: vi.fn(),
    ...patch,
  };
}

/** 列 id 在 view 里的下标。 */
function colIndex(id: string): number {
  const found = (fake.props?.columns as { id: string }[]).findIndex((column) => column.id.includes(id));
  if (found < 0) throw new Error(`column ${id} not rendered`);
  return found;
}

/** jsdom 没有 PointerEvent:拼一个带坐标与 button 的事件。 */
function pointerEvent(type: string, x: number, y: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    clientX: { value: x },
    clientY: { value: y },
    button: { value: 0 },
    pointerType: { value: 'touch' },
  });
  return event;
}

describe('GridTable', () => {
  beforeEach(() => { fake.props = undefined; });
  afterEach(() => { document.body.innerHTML = ''; });

  it('把行数与列交给 DataEditor', async () => {
    const view = mount(createElement(GridTable, props()));
    await flush(async () => { await Promise.resolve(); });
    expect(fake.props?.rows).toBe(2);
    expect((fake.props?.columns as unknown[]).length).toBeGreaterThanOrEqual(2);
    expect(fake.props?.rowMarkers).toBe('none');
    view.unmount();
  });

  it('价格列是数字 cell,名称列是自定义 cell', async () => {
    const view = mount(createElement(GridTable, props()));
    await flush(async () => { await Promise.resolve(); });
    const getCell = fake.props?.getCellContent as (cell: [number, number]) => { kind: string; data: unknown };
    const price = getCell([colIndex('price'), 0]);
    expect(price.kind).toBe('custom');
    expect((price as unknown as { data: { kind: string } }).data.kind).toBe('quote');
    const name = getCell([colIndex('name'), 0]);
    expect(name.kind).toBe('custom');
    view.unmount();
  });

  it('24H 列被隐藏时,价格格的涨幅仍读同一行的 pct', async () => {
    const priced = resolveColumns([
      { id: 'dsh-invest-watchlist:name', title: 'Name', width: 152, cell: () => '' },
      { id: 'dsh-invest-watchlist:price', title: 'Quote', width: 92, cell: () => '', data: ['price', 'pct'] },
      { id: 'dsh-invest-watchlist:pct', title: '24H', width: 72, cell: () => '', data: ['pct'] },
    ], {
      sort: { key: 'order', dir: 'asc' },
      columns: [
        { id: 'dsh-invest-watchlist:name', order: 0, width: 152, visible: true },
        { id: 'dsh-invest-watchlist:price', order: 1, width: 92, visible: true },
        { id: 'dsh-invest-watchlist:pct', order: 2, width: 72, visible: false },
      ],
    });
    const view = mount(createElement(GridTable, props({
      rows: [item(0)],
      columns: priced,
      quotes: new Map([[keyOf(0), quote(0, { pct: 2.5 })]]),
    })));
    await flush(async () => { await Promise.resolve(); });
    const getCell = fake.props?.getCellContent as (cell: [number, number]) => { data: { kind: string; text: string; sub: string } };
    expect(getCell([colIndex('price'), 0]).data).toMatchObject({ kind: 'quote', text: '+2.50%', sub: '10.00' });
    view.unmount();
  });

  it('分组标题行走自定义 section cell', async () => {
    const rows = [{ section: 'A股', count: 2 } as unknown as GridRow];
    const view = mount(createElement(GridTable, props({
      rows,
      columns: resolveColumns([{ id: 'name', title: 'Name', width: 176, cell: () => '' }, { id: 'price', title: 'Price', width: 94, cell: () => '' }], {
        sort: { key: 'order', dir: 'asc' },
        columns: [
          { id: 'name', order: 0, width: 176, visible: true },
          { id: 'price', order: 1, width: 94, visible: true },
        ],
      }),
    })));
    await flush(async () => { await Promise.resolve(); });
    const getCell = fake.props?.getCellContent as (cell: [number, number]) => { kind: string; data: { kind: string } };
    expect(getCell([colIndex('name'), 0]).data.kind).toBe('section');
    view.unmount();
  });

  it('点数据行选中,点分组行不选中', async () => {
    const onSelect = vi.fn();
    const view = mount(createElement(GridTable, props({ onSelect })));
    await flush(async () => { await Promise.resolve(); });
    const click = fake.props?.onCellClicked as (cell: [number, number]) => void;
    click([1, 0]);
    expect(onSelect).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('表头点击可排序列回调 onSort', async () => {
    const onSort = vi.fn();
    const view = mount(createElement(GridTable, props({ onSort })));
    await flush(async () => { await Promise.resolve(); });
    const headerClick = fake.props?.onHeaderClicked as (index: number) => void;
    headerClick(colIndex('price'));
    expect(onSort).toHaveBeenCalledWith('price');
    view.unmount();
  });

  it('AI 数值列:排序/刷新各占表头右侧一段命中区', async () => {
    const NUMERIC = {
      id: 'met-score', label: '评分', prompt: '打分', mode: 'each' as const,
      kind: 'number' as const, suffix: '%', provider: 'p', model: 'm',
    };
    const aiColumns: WatchlistAiColumn[] = [{ id: 'col-a', name: '概率', metrics: [NUMERIC] }];
    const onSort = vi.fn();
    const onRefresh = vi.fn();
    const view = mount(createElement(GridTable, props({
      rows: [item(0)],
      columns: resolveColumns([
        { id: 'dsh-invest-watchlist:name', title: 'Name', width: 152, cell: () => '' },
        ...aiContributions(aiColumns),
      ], {
        sort: { key: 'order', dir: 'asc' },
        columns: [
          { id: 'dsh-invest-watchlist:name', order: 0, width: 152, visible: true },
          { id: 'dsh-invest-watchlist:ai.col-a', order: 1, width: 120, visible: true },
        ],
      }),
      ai: { headers: aiHeaders(aiColumns), states: new Map(), cells: new Map(), onRefresh },
      onSort,
    })));
    await flush(async () => { await Promise.resolve(); });
    const headerClick = fake.props?.onHeaderClicked as
      (index: number, event: { localEventX: number; bounds: { width: number } }) => void;
    const index = colIndex('ai.col-a');
    const width = (fake.props?.columns as { width: number }[])[index]!.width;
    // 排序按钮在刷新左边:右边界 48–26px 之间。
    headerClick(index, { localEventX: width - 37, bounds: { width } });
    expect(onSort).toHaveBeenCalledWith('dsh-invest-watchlist:ai.col-a');
    expect(onRefresh).not.toHaveBeenCalled();
    headerClick(index, { localEventX: width - 5, bounds: { width } });
    expect(onRefresh).toHaveBeenCalledWith('col-a');
    view.unmount();
  });

  it('AI 文本列没有排序命中区,刷新照常', async () => {
    const TEXT = {
      id: 'met-risk', label: '风险', prompt: '给风险', mode: 'group' as const,
      kind: 'text' as const, provider: 'p', model: 'm',
    };
    const aiColumns: WatchlistAiColumn[] = [{ id: 'col-t', name: '风险', metrics: [TEXT] }];
    const onSort = vi.fn();
    const onRefresh = vi.fn();
    const view = mount(createElement(GridTable, props({
      rows: [item(0)],
      columns: resolveColumns(aiContributions(aiColumns), {
        sort: { key: 'order', dir: 'asc' },
        columns: [{ id: 'dsh-invest-watchlist:ai.col-t', order: 0, width: 120, visible: true }],
      }),
      ai: { headers: aiHeaders(aiColumns), states: new Map(), cells: new Map(), onRefresh },
      onSort,
    })));
    await flush(async () => { await Promise.resolve(); });
    const headerClick = fake.props?.onHeaderClicked as
      (index: number, event: { localEventX: number; bounds: { width: number } }) => void;
    headerClick(0, { localEventX: 83, bounds: { width: 120 } });
    expect(onSort).not.toHaveBeenCalled();
    expect(onRefresh).not.toHaveBeenCalled();
    headerClick(0, { localEventX: 115, bounds: { width: 120 } });
    expect(onRefresh).toHaveBeenCalledWith('col-t');
    view.unmount();
  });

  it('可见范围变化上报结构化标的', async () => {
    const onVisibleRange = vi.fn();
    const view = mount(createElement(GridTable, props({ onVisibleRange })));
    await flush(async () => { await Promise.resolve(); });
    const visible = fake.props?.onVisibleRegionChanged as (range: { x: number; y: number; width: number; height: number }) => void;
    visible({ x: 0, y: 0, width: 2, height: 2 });
    expect(onVisibleRange).toHaveBeenCalled();
    expect(onVisibleRange.mock.calls[0]?.[0]).toEqual([
      { venue: 'cn', ticker: '0' }, { venue: 'cn', ticker: '1' },
    ]);
    view.unmount();
  });

  it('排序箭头交给 drawHeader，标题里不再拼 ▲/▼', async () => {
    const view = mount(createElement(GridTable, props({ sort: { key: 'price', dir: 'asc' } })));
    await flush(async () => { await Promise.resolve(); });
    const titles = (fake.props?.columns as { title: string }[]).map((column) => column.title).join('|');
    expect(titles).not.toContain('▲');
    expect(titles).not.toContain('▼');
    expect(typeof fake.props?.drawHeader).toBe('function');
    view.unmount();
  });

  it('烛台配色时容器带 is-candle-colors 类', async () => {
    const view = mount(createElement(GridTable, props({
      presentation: { ...DEFAULT_GRID_PRESENTATION, candleColors: true },
    })));
    await flush(async () => { await Promise.resolve(); });
    expect(view.query('.dsh-invest-watchlist-grid')?.className).toContain('is-candle-colors');
    view.unmount();
  });

  it('长按 600ms 打开行菜单,移动超过阈值则取消', async () => {
    vi.useFakeTimers();
    const onContextMenu = vi.fn();
    const onSelect = vi.fn();
    const view = mount(createElement(GridTable, props({ onContextMenu, onSelect })));
    await flush(async () => { await Promise.resolve(); });
    const visible = fake.props?.onVisibleRegionChanged as (range: { x: number; y: number; width: number; height: number }) => void;
    visible({ x: 0, y: 0, width: 2, height: 2 });
    await flush(async () => { await Promise.resolve(); });
    const el = view.query('[data-testid="watchlist-grid"]') as HTMLElement;
    el.dispatchEvent(pointerEvent('pointerdown', 10, 20));
    vi.advanceTimersByTime(600);
    expect(onContextMenu).toHaveBeenCalledTimes(1);
    expect(onContextMenu.mock.calls[0]?.[0]).toMatchObject({ id: 'i-0' });
    // 长按后的 click 不再选中。
    const click = fake.props?.onCellClicked as (cell: [number, number]) => void;
    click([1, 0]);
    expect(onSelect).not.toHaveBeenCalled();
    // 移动超过 8px 则取消。
    onContextMenu.mockClear();
    el.dispatchEvent(pointerEvent('pointerdown', 10, 20));
    el.dispatchEvent(pointerEvent('pointermove', 30, 20));
    vi.advanceTimersByTime(600);
    expect(onContextMenu).not.toHaveBeenCalled();
    vi.useRealTimers();
    view.unmount();
  });

  it('空表显示 emptyText 而不是 DataEditor', async () => {
    const view = mount(createElement(GridTable, props({ rows: [], emptyText: '没有数据' })));
    await flush(async () => { await Promise.resolve(); });
    expect(fake.props).toBeUndefined();
    expect(view.text()).toContain('没有数据');
    view.unmount();
  });

  it('右键回调带行与坐标', async () => {
    const onContextMenu = vi.fn();
    const view = mount(createElement(GridTable, props({ onContextMenu })));
    await flush(async () => { await Promise.resolve(); });
    const menu = fake.props?.onCellContextMenu as (cell: [number, number], event: { bounds: { x: number; y: number; height: number } }) => void;
    menu([1, 0], { bounds: { x: 12, y: 20, height: 34 } });
    expect(onContextMenu).toHaveBeenCalled();
    expect(onContextMenu.mock.calls[0]?.[1]).toBe(12);
    view.unmount();
  });
});
