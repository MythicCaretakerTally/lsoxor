// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { ExecutorSessionEquityChart } from '../../src/client/components/session-equity-chart.tsx';
import { equityBarsOf } from '../../src/client/chart/equity-chart.ts';
import type { EquityPoint } from '../../src/shared/trading/index.ts';
import { flush, mount } from './helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string => params === undefined ? key : `${key}:${Object.values(params).join(':')}`;

const vela = vi.hoisted(() => ({
  charts: [] as Array<{
    element: HTMLElement;
    options: Record<string, unknown>;
    markets: unknown[];
    guides: Array<{ id: string; type: string; init: Record<string, unknown> }>;
    updated: string[];
    configs: unknown[];
    preset?: string;
    theme?: string;
    range: { from: number; to: number };
    ranges: Array<{ from: number; to: number }>;
    destroyed: boolean;
  }>,
  seq: 0,
}));

vi.mock('@luxalgo/vela', () => ({
  Vela: class {
    readonly element: HTMLElement;
    readonly options: Record<string, unknown>;
    readonly markets: unknown[] = [];
    readonly guides: Array<{ id: string; type: string; init: Record<string, unknown> }> = [];
    readonly updated: string[] = [];
    readonly configs: unknown[] = [];
    preset: string | undefined;
    theme?: string;
    range: { from: number; to: number } = { from: 0, to: 2 };
    readonly ranges: Array<{ from: number; to: number }> = [];
    destroyed = false;

    constructor(element: HTMLElement, options: Record<string, unknown>) {
      this.element = element;
      this.options = options;
      vela.charts.push(this);
    }

    async ready(): Promise<void> { /* 首帧立即完成 */ }

    setLocale(): void { /* 测试不关心 Vela 的界面语言 */ }

    setTheme(theme: string): void { this.theme = theme; }

    get renderer() {
      return {
        applyConfig: (config: unknown) => {
          this.configs.push(config);
          return this;
        },
      };
    }

    async setMarket(next: unknown): Promise<void> { this.markets.push(next); }

    setVisibleRangePreset(preset: string): this { this.preset = preset; return this; }

    getVisibleRange(): { from: number; to: number } | null { return this.range; }

    setVisibleRange(range: { from: number; to: number }): this {
      this.range = range;
      this.ranges.push(range);
      return this;
    }

    drawings = {
      add: (type: string, init: Record<string, unknown>): { id: string } => {
        vela.seq += 1;
        const id = `d${vela.seq}`;
        this.guides.push({ id, type, init });
        return { id };
      },
      update: (id: string): void => { this.updated.push(id); },
      remove: (id: string): void => {
        const at = this.guides.findIndex((guide) => guide.id === id);
        if (at >= 0) this.guides.splice(at, 1);
      },
    };

    destroy(): void { this.destroyed = true; }
  },
}));

const point = (at: number, equity: number): EquityPoint => ({ at, equity, cash: equity, positionsValue: 0 });

async function settle(): Promise<void> {
  await flush(() => {});
  await flush(() => {});
}

describe('equityBarsOf', () => {
  test('sorts, dedupes timestamps and refuses a one-point line', () => {
    expect(equityBarsOf([point(2, 10), point(1, 9)])).toEqual([
      { time: 1, open: 9, high: 9, low: 9, close: 9 },
      { time: 2, open: 10, high: 10, low: 10, close: 10 },
    ]);
    // 同一毫秒的两个点不能共用一个 x:后一个挪到 +1ms,不丢点。
    expect(equityBarsOf([point(1, 9), point(1, 10)]).map((bar) => bar.time)).toEqual([1, 2]);
    // 非有限点跳过;少于两个有效点画不出线。
    expect(equityBarsOf([point(1, 9), point(2, Number.NaN)])).toEqual([]);
  });
});

describe('ExecutorSessionEquityChart', () => {
  test('shows the account value, the range change and the four facts', async () => {
    vela.charts.length = 0;
    const view = mount(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010)]} />);
    await settle();
    expect(view.text()).toContain('$1,010.00');
    expect(view.text()).toContain('+$10.00');
    expect(view.text()).toContain('+1.00%');
    expect(view.text()).toContain('trading.session.equity.rangeStartLabel');
    expect(view.text()).toContain('trading.session.equity.cash');
    expect(view.text()).toContain('trading.session.equity.positions');
    expect(view.text()).toContain('trading.session.equity.rangeExtremes');
    expect(view.text()).toContain('$1,010.00 / $1,000.00');
    view.unmount();
  });

  test('uses a host Menu for the account filter and hides it with a single account', async () => {
    vela.charts.length = 0;
    const single = mount(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010)]} accounts={[{ accountId: 'a1', label: 'Binance' }]} />);
    await settle();
    expect(single.query('[data-testid="session-equity-account"]')).toBeNull();
    single.unmount();

    const onAccountChange = vi.fn();
    const view = mount(
      <ExecutorSessionEquityChart
        t={t}
        points={[point(1, 1000), point(2, 1010)]}
        accounts={[{ accountId: 'a1', label: 'Binance' }, { accountId: 'a2', label: 'OKX' }]}
        account="a1"
        onAccountChange={onAccountChange}
      />,
    );
    await settle();
    expect(view.text()).toContain('Binance');
    await flush(() => { (view.query('[data-testid="session-equity-account"]') as HTMLButtonElement).click(); });
    const all = [...document.querySelectorAll('[role="menuitem"]')]
      .find((item) => item.textContent?.includes('trading.session.equity.allAccounts')) as HTMLButtonElement | undefined;
    expect(all).toBeDefined();
    await flush(() => { all!.click(); });
    expect(onAccountChange).toHaveBeenCalledWith('');
    view.unmount();
  });

  test('mounts one Vela chart and updates it in place as points arrive', async () => {
    vela.charts.length = 0;
    const view = mount(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010)]} />);
    await settle();
    expect(vela.charts).toHaveLength(1);
    expect(vela.charts[0]!.options['priceStyle']).toBe('area');
    expect(vela.charts[0]!.options['volume']).toBe(false);
    expect(vela.charts[0]!.options['drawings']).toBe(false);
    expect(vela.charts[0]!.configs[0]).toMatchObject({
      priceScale: { currentPriceLine: true, priceLabel: true, countdown: false },
      grid: { vertLines: { visible: false } },
      area: { lineColor: '#4c8dff', width: 1.5 },
      series: { style: 'area' },
      margins: { right: 1 },
      timeScale: { timezone: expect.any(String) },
    });
    expect((vela.charts[0]!.options['data'] as unknown[])).toHaveLength(2);
    expect(view.query('[data-testid="session-equity-canvas"]')).not.toBeNull();
    // 首帧就框住全部采样点;右上角按钮再手动还原一次。
    expect(vela.charts[0]!.preset).toBe('ALL');
    await flush(() => { (view.query('[data-testid="session-equity-fit"]') as HTMLButtonElement).click(); });
    expect(vela.charts[0]!.preset).toBe('ALL');

    view.rerender(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010), point(3, 1020)]} />);
    await flush(() => {});
    // 轮询更新不重建实例,只换数据。
    expect(vela.charts).toHaveLength(1);
    expect(vela.charts[0]!.markets.at(-1)).toMatchObject({ data: [{ time: 1 }, { time: 2 }, { time: 3 }] });
    view.unmount();
    expect(vela.charts[0]!.destroyed).toBe(true);
  });

  test('filters the curve to the picked range and fits it again', async () => {
    vela.charts.length = 0;
    const now = Date.now();
    const points = [point(now - 3 * 86_400_000, 900), point(now - 2 * 86_400_000, 950), point(now - 3_600_000, 1000), point(now, 1010)];
    const view = mount(<ExecutorSessionEquityChart t={t} points={points} />);
    await settle();
    expect((vela.charts[0]!.options['data'] as unknown[])).toHaveLength(4);
    await flush(() => { (view.query('[data-testid="session-equity-range-1d"]') as HTMLButtonElement).click(); });
    await settle();
    const last = vela.charts[0]!.markets.at(-1) as { data: unknown[] };
    expect(last.data).toHaveLength(2);
    expect(vela.charts[0]!.preset).toBe('ALL');
    view.unmount();
  });

  test('shows an actionable note when the picked range has fewer than two samples', async () => {
    vela.charts.length = 0;
    const now = Date.now();
    const view = mount(<ExecutorSessionEquityChart t={t} points={[point(now - 13 * 86_400_000, 900), point(now - 11 * 86_400_000, 950)]} />);
    await settle();
    await flush(() => { (view.query('[data-testid="session-equity-range-1d"]') as HTMLButtonElement).click(); });
    await settle();
    expect(view.text()).toContain('trading.session.equity.emptyRange');
    expect(view.query('[data-testid="session-equity-canvas"]')).toBeNull();
    const all = [...view.queryAll('button')].find((button) => button.textContent === 'trading.session.equity.range.all') as HTMLButtonElement | undefined;
    await flush(() => { all!.click(); });
    await settle();
    expect(view.query('[data-testid="session-equity-canvas"]')).not.toBeNull();
    view.unmount();
  });

  test('reports live, stale and stopped from the session status', async () => {
    vela.charts.length = 0;
    const now = Date.now();
    const live = mount(<ExecutorSessionEquityChart t={t} status="running" points={[point(now - 1_000, 1000), point(now, 1010)]} />);
    await settle();
    expect(live.query('[data-testid="session-equity-status"]')?.getAttribute('data-state')).toBe('live');
    expect(live.text()).toContain('trading.session.equity.updatedAt');
    live.rerender(<ExecutorSessionEquityChart t={t} status="stopped" points={[point(now - 1_000, 1000), point(now, 1010)]} />);
    await settle();
    expect(live.query('[data-testid="session-equity-status"]')?.getAttribute('data-state')).toBe('stopped');
    live.rerender(<ExecutorSessionEquityChart t={t} status="running" points={[point(1, 1000), point(2, 1010)]} />);
    await settle();
    expect(live.query('[data-testid="session-equity-status"]')?.getAttribute('data-state')).toBe('stale');
    live.unmount();
  });

  test('follows the latest point only when the viewport is already at the right edge', async () => {
    vela.charts.length = 0;
    const view = mount(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010)]} />);
    await settle();
    const chart = vela.charts[0]!;
    // 用户点过图:视口从此归用户，不再自动框全部。
    view.query('[data-testid="session-equity-canvas"]')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    // 视口贴着最新点(且不是「看全部」):新点到达后平移同样的宽度。
    chart.range = { from: 1.5, to: 2 };
    view.rerender(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010), point(3, 1020)]} />);
    await flush(() => {});
    expect(chart.ranges.at(-1)).toEqual({ from: 2.5, to: 3 });

    // 用户拖到中间看历史:新点不能把视口拽走。
    const before = chart.ranges.length;
    chart.range = { from: 0.5, to: 1.2 };
    view.rerender(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010), point(3, 1020), point(4, 1030)]} />);
    await flush(() => {});
    expect(chart.ranges).toHaveLength(before);
    view.unmount();
  });

  test('asks for older history when panned to the left edge', async () => {
    vela.charts.length = 0;
    const onLoadOlder = vi.fn();
    const view = mount(<ExecutorSessionEquityChart t={t} points={[point(10, 1000), point(20, 1010)]} hasOlder onLoadOlder={onLoadOlder} />);
    await settle();
    const chart = vela.charts[0]!;
    const canvas = view.query('[data-testid="session-equity-canvas"]')!;
    canvas.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    chart.range = { from: 10, to: 12 };
    canvas.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('keeps the viewport when older points are prepended', async () => {
    vela.charts.length = 0;
    const view = mount(<ExecutorSessionEquityChart t={t} points={[point(10, 1000), point(20, 1010)]} />);
    await settle();
    const chart = vela.charts[0]!;
    view.query('[data-testid="session-equity-canvas"]')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    chart.range = { from: 15, to: 20 };
    view.rerender(<ExecutorSessionEquityChart t={t} points={[point(5, 990), point(10, 1000), point(20, 1010)]} />);
    await flush(() => {});
    expect(chart.ranges).toEqual([]);
    expect(chart.range).toEqual({ from: 15, to: 20 });
    view.unmount();
  });

  test('refits when backfill adds older points while the viewport covered the old oldest', async () => {
    vela.charts.length = 0;
    const view = mount(<ExecutorSessionEquityChart t={t} points={[point(10, 1000), point(20, 1010)]} />);
    await settle();
    const chart = vela.charts[0]!;
    // 用户此刻看到的是「从 10 到现在」的全部。
    chart.range = { from: 10, to: 20 };
    chart.preset = undefined;
    // 更早的点 5 到达:视口应从 5 重新框住,而不是留在 10..20。
    view.rerender(<ExecutorSessionEquityChart t={t} points={[point(5, 990), point(10, 1000), point(20, 1010)]} />);
    await flush(() => {});
    expect(chart.preset).toBe('ALL');
    view.unmount();
  });

  test('draws initial capital and break-even guides, and updates them in place', async () => {
    vela.charts.length = 0;
    vela.seq = 0;
    const view = mount(
      <ExecutorSessionEquityChart
        t={t}
        points={[point(1, 1000), point(2, 1010)]}
        accounts={[{ accountId: 'a1', label: 'Paper', initialCash: 1000, fees: 2 }]}
      />,
    );
    await settle();
    const chart = vela.charts[0]!;
    expect(chart.guides).toHaveLength(2);
    expect(chart.guides.map((guide) => (guide.init['anchors'] as Array<{ price: number }>)[0]!.price)).toEqual([1000, 1002]);
    expect(chart.guides.every((guide) => guide.type === 'hline')).toBe(true);
    // 标签不进图（左下角是 Vela 的署名），走卡片底部的图例。
    expect(chart.guides.every((guide) => guide.init['text'] === undefined)).toBe(true);
    expect(view.text()).toContain('trading.session.equity.startingLine:$1,000.00');
    expect(view.text()).toContain('trading.session.equity.breakEven:$1,002.00');
    // 两条参考线都被锁定:用户不能把「初始资金」拖到别的价格。
    expect(chart.updated).toHaveLength(2);
    expect(view.text()).toContain('trading.session.equity.startingLineLabel');
    expect(view.text()).toContain('$1,000.00');

    // 手续费变了 → 旧线移除、新线重画,不会越叠越多。
    view.rerender(
      <ExecutorSessionEquityChart
        t={t}
        points={[point(1, 1000), point(2, 1010)]}
        accounts={[{ accountId: 'a1', label: 'Paper', initialCash: 1000, fees: 5 }]}
      />,
    );
    await flush(() => {});
    expect(chart.guides).toHaveLength(2);
    expect(chart.guides.map((guide) => (guide.init['anchors'] as Array<{ price: number }>)[0]!.price)).toEqual([1000, 1005]);

    // 没有出生资金时用第一帧作为「区间起点」,不编造 0。
    view.rerender(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010)]} />);
    await flush(() => {});
    expect(chart.guides).toHaveLength(1);
    // 没有出生资金时不画图例（区间起点已经在底部事实条里）。
    expect(view.query('[data-testid="session-equity-guides"]')).toBeNull();
    expect(view.text()).toContain('trading.session.equity.rangeStartLabel');
    view.unmount();
  });

  test('follows the host dark theme without rebuilding the chart', async () => {
    vela.charts.length = 0;
    const view = mount(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010)]} />);
    await settle();
    const chart = vela.charts[0]!;
    document.body.setAttribute('data-ds-dark-theme', '');
    await flush(async () => { await Promise.resolve(); });
    expect(chart.theme).toBe('dark');
    expect(vela.charts).toHaveLength(1);
    document.body.removeAttribute('data-ds-dark-theme');
    await flush(async () => { await Promise.resolve(); });
    expect(chart.theme).toBe('light');
    view.unmount();
  });

  test('shows the host-style backfill status while older pages load', async () => {
    vela.charts.length = 0;
    const view = mount(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010)]} backfilling />);
    await flush(() => {});
    expect(view.text()).toContain('trading.session.equity.backfilling');
    view.rerender(<ExecutorSessionEquityChart t={t} points={[point(1, 1000), point(2, 1010)]} />);
    await flush(() => {});
    expect(view.text()).not.toContain('trading.session.equity.backfilling');
    view.unmount();
  });

  test('explains why it cannot draw instead of drawing an empty canvas', async () => {
    vela.charts.length = 0;
    const empty = mount(<ExecutorSessionEquityChart t={t} points={[point(1, 1000)]} />);
    expect(empty.text()).toContain('trading.session.equity.empty');
    expect(empty.query('[data-testid="session-equity-canvas"]')).toBeNull();
    expect(vela.charts).toHaveLength(0);
    empty.unmount();

    const loading = mount(<ExecutorSessionEquityChart t={t} points={[]} loading />);
    expect(loading.text()).toContain('trading.session.equity.loading');
    loading.unmount();

    const onRetry = vi.fn();
    const failed = mount(<ExecutorSessionEquityChart t={t} points={[]} error="offline" onRetry={onRetry} />);
    expect(failed.text()).toContain('trading.session.equity.error:offline');
    (failed.query('[data-testid="session-equity-retry"]') as HTMLButtonElement).click();
    expect(onRetry).toHaveBeenCalledTimes(1);
    failed.unmount();
  });
});
