// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import {
  CANDLE_OVERLAY_TYPE,
  CANDLE_OVERLAY_DEFAULTS,
  alignOverlayBars,
  candleOverlayDescriptor,
  candleOverlayStatsOf,
  isPriceCandleCandidate,
  mountCandleOverlayPanel,
  overlayCandleColors,
  overlayColorOf,
  overlayInstrumentKey,
  overlaySeriesId,
  overlayStatsOf,
  readCandleOverlayConfig,
  type CandleOverlayIndicatorLike,
  type CandleOverlayPickRequest,
} from '../../../src/client/chart/candle-overlay.ts';
import { registerHostVenue } from '../../../src/client/chart/host-provider.ts';
import { instrumentRefKey } from '../../../src/shared/invest/identity.ts';

const BAR = (time: number, close: number) => ({ time, open: close, high: close, low: close, close });

describe('叠加 K 线的兼容判据', () => {
  it('宏观不是价格 K 线；预测市场与事件 outcome 可以叠', () => {
    expect(isPriceCandleCandidate({ venue: 'polymarket', sourceAssetClass: 'prediction', ticker: '1' })).toBe(true);
    expect(isPriceCandleCandidate({ venue: 'x', market: 'prediction', ticker: '1' })).toBe(true);
    expect(isPriceCandleCandidate({ venue: 'x', sourceAssetClass: 'macro', ticker: '1' })).toBe(false);
    expect(isPriceCandleCandidate({ venue: 'x', ticker: '1', eventId: 'e' })).toBe(true);
  });

  it('股票/ETF/加密/外汇与未知来源都算价格 K 线', () => {
    expect(isPriceCandleCandidate({ venue: 'tencent', sourceAssetClass: 'equity', ticker: '600519' })).toBe(true);
    expect(isPriceCandleCandidate({ venue: 'eastmoney', sourceAssetClass: 'etf', ticker: '510300' })).toBe(true);
    expect(isPriceCandleCandidate({ venue: 'binance', sourceAssetClass: 'crypto', ticker: 'BTCUSDT' })).toBe(true);
    expect(isPriceCandleCandidate({ venue: 'ecb', sourceAssetClass: 'fx', ticker: 'EURUSD' })).toBe(true);
    expect(isPriceCandleCandidate({ venue: 'custom', ticker: 'ABC' })).toBe(true);
  });

  it('规范键直接由结构字段生成：venue 小写、ticker 大写', () => {
    expect(overlayInstrumentKey({ venue: 'Tencent', ticker: '600519' }))
      .toBe(instrumentRefKey({ venue: 'tencent', ticker: '600519' }));
    expect(overlayInstrumentKey({ venue: ' tencent ', ticker: '510300', market: 'stock' }))
      .toBe(instrumentRefKey({ venue: 'tencent', market: 'stock', ticker: '510300' }));
    expect(overlayInstrumentKey({ venue: 'BINANCE', ticker: 'BTC/USDT', market: 'spot' }))
      .toBe(instrumentRefKey({ venue: 'binance', market: 'spot', ticker: 'BTC/USDT' }));
    expect(overlayInstrumentKey({ venue: 'ccxt.binance', ticker: 'BTC/USDT:USDT' }))
      .toBe(instrumentRefKey({ venue: 'ccxt.binance', ticker: 'BTC/USDT:USDT' }));
    expect(overlayInstrumentKey({ venue: '', ticker: '600519' })).toBe('');
    expect(overlayInstrumentKey({ venue: 'tencent', ticker: '   ' })).toBe('');
  });

  it('同 ticker 不同 market 是不同键', () => {
    expect(overlayInstrumentKey({ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' }))
      .not.toBe(overlayInstrumentKey({ venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt' }));
    expect(overlayInstrumentKey({ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' }))
      .not.toBe(overlayInstrumentKey({ venue: 'binance', ticker: 'BTCUSDT' }));
  });

});

describe('叠加序列对齐与配色', () => {
  it('取不晚于槽位的最后一根，槽位等长', () => {
    const aligned = alignOverlayBars(
      [{ time: 10 }, { time: 20 }, { time: 30 }],
      [BAR(5, 1), BAR(20, 2)],
    );
    expect(aligned.map((bar) => bar?.close ?? null)).toEqual([1, 2, 2]);
    expect(alignOverlayBars([{ time: 10 }], []).every((bar) => bar === null)).toBe(true);
    expect(alignOverlayBars([{ time: 1 }], [BAR(5, 1)])[0]).toBeNull();
  });

  it('同一只标的每次拿到同一个颜色', () => {
    expect(overlayColorOf({ venue: 'tencent', ticker: '600519' }))
      .toBe(overlayColorOf({ venue: 'TENCENT', ticker: '600519' }));
    expect(overlayColorOf({ venue: 'tencent', ticker: '600519' })).toMatch(/^#[0-9a-f]{6}$/i);
    expect(overlayCandleColors({ venue: 'tencent', ticker: '600519' }).up)
      .not.toBe(overlayCandleColors({ venue: 'tencent', ticker: '600519' }).down);
  });

  it('配置色优先于色板，非法色回退', () => {
    const parts = { venue: 'tencent', ticker: '600519' };
    expect(overlayColorOf(parts, '#123ABC')).toBe('#123abc');
    expect(overlayColorOf(parts, '#abc')).toBe('#aabbcc');
    expect(overlayColorOf(parts, 'not-a-color')).toBe(overlayColorOf(parts));
    const colors = overlayCandleColors(parts, { color: '#123abc', opacity: 0.4 });
    expect(colors.up).toBe('rgba(18, 58, 188, 0.4)');
    expect(colors.down).toBe('rgba(18, 58, 188, 0.2)');
  });

  it('序列 id 含 market，现货与永续不会串成同一条', () => {
    const spot = overlaySeriesId({ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' });
    const linear = overlaySeriesId({ venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt' });
    expect(spot).not.toBe(linear);
    expect(spot).toBe(`${CANDLE_OVERLAY_TYPE}:binance:spot:BTCUSDT`);
    expect(overlaySeriesId({ venue: 'binance', ticker: 'BTC/USDT:USDT' }))
      .toBe(`${CANDLE_OVERLAY_TYPE}:binance::BTC%2FUSDT%3AUSDT`);
    expect(overlaySeriesId({ venue: 'tencent', ticker: '600519' }))
      .toBe(overlaySeriesId({ venue: 'TENCENT', ticker: '600519' }));
  });
});

describe('叠加的配置读写', () => {
  it('缺字段全部落回默认值', () => {
    expect(readCandleOverlayConfig({})).toEqual(CANDLE_OVERLAY_DEFAULTS);
    expect(readCandleOverlayConfig({ style: 'bogus', scale: 'bogus', opacity: 'NaN' })).toEqual(CANDLE_OVERLAY_DEFAULTS);
  });

  it('合法值被采用，透明度与线宽被夹到范围内', () => {
    const config = readCandleOverlayConfig({
      color: '#00FF00',
      style: 'line',
      scale: 'base',
      opacity: 2,
      axisLabel: false,
      label: '  对比  ',
      lineWidth: 9,
    });
    expect(config).toEqual({
      color: '#00ff00',
      style: 'line',
      scale: 'base',
      opacity: 1,
      axisLabel: false,
      label: '对比',
      lineWidth: 4,
    });
    expect(readCandleOverlayConfig({ opacity: 0 }).opacity).toBe(0.1);
  });
});

describe('叠加读数', () => {
  it('窗口涨跌、相对强弱、覆盖率与迷你走势', () => {
    const chart = [
      BAR(10, 100), BAR(20, 101), BAR(30, 103), BAR(40, 102), BAR(50, 104), BAR(60, 106),
    ];
    const overlay = [
      BAR(10, 3.5), BAR(20, 3.6), BAR(30, 3.7), BAR(40, 3.65), BAR(50, 3.8), BAR(60, 3.85),
    ];
    const stats = overlayStatsOf(chart, overlay, 1);
    expect(stats?.slots).toBe(6);
    expect(stats?.bars).toBe(6);
    expect(stats?.coverage).toBe(1);
    expect(stats?.firstClose).toBe(3.5);
    expect(stats?.lastClose).toBe(3.85);
    expect(stats?.changePct).toBeCloseTo(10, 5);
    expect(stats?.baseChangePct).toBeCloseTo(6, 5);
    expect(stats?.relativePct).toBeCloseTo(4, 5);
    expect(stats?.correlation).toBeGreaterThan(0);
    expect(stats?.spark?.overlay[0]).toBe(0);
    expect(stats?.spark?.base[0]).toBe(0);
    expect(stats?.updatedAt).toBe(1);
  });

  it('主图有数据但叠加没有重叠时段时 bars 为 0', () => {
    const stats = overlayStatsOf([BAR(10, 100), BAR(20, 101)], [BAR(500, 3.5)]);
    expect(stats).toMatchObject({ slots: 2, bars: 0, coverage: 0 });
    expect(stats?.lastClose).toBeUndefined();
  });

  it('叠加比主图多一根时不把未来 bar 算进读数', () => {
    const stats = overlayStatsOf(
      [BAR(10, 100), BAR(20, 101)],
      [BAR(10, 3.5), BAR(20, 3.6), BAR(30, 9.9)],
    );
    expect(stats?.bars).toBe(2);
    expect(stats?.lastClose).toBe(3.6);
  });

  it('主图还没有 bar 时没有读数', () => {
    expect(overlayStatsOf([], [BAR(10, 3.5)])).toBeUndefined();
  });

  it('样本太少或收益没有波动时不给相关系数', () => {
    const flat = overlayStatsOf(
      [BAR(10, 100), BAR(20, 100), BAR(30, 100)],
      [BAR(10, 3.5), BAR(20, 3.6), BAR(30, 3.7)],
    );
    expect(flat?.correlation).toBeUndefined();
  });
});

describe('candleOverlayDescriptor', () => {
  it('是隐藏图例、可多实例、不进指标目录的叠加指标', () => {
    expect(candleOverlayDescriptor.type).toBe(CANDLE_OVERLAY_TYPE);
    expect(candleOverlayDescriptor.overlay).toBe(true);
    expect(candleOverlayDescriptor.paneHint).toBe('price');
    expect(candleOverlayDescriptor.legend).toBe(true);
    expect(candleOverlayDescriptor.multiInstance).toBe(true);
    expect(candleOverlayDescriptor.catalog).toBe(false);
    expect(candleOverlayDescriptor.inputsSchema().map((input) => input.key)).toEqual([
      'venue', 'ticker', 'market', 'name', 'label', 'color', 'style', 'scale', 'opacity', 'lineWidth', 'axisLabel',
    ]);
    expect(candleOverlayDescriptor.defaultInputs()).toEqual({
      venue: '', ticker: '', market: '', name: '', ...CANDLE_OVERLAY_DEFAULTS,
    });
  });

  it('把另一只标的的 bar 对齐成蜡烛，并用自己的价格轴', async () => {
    const emit = vi.fn();
    const setStatus = vi.fn();
    const subscribe = vi.fn(() => () => {});
    const instance = candleOverlayDescriptor.create();
    instance.start({
      id: 'i1',
      symbol: 'tencent:600519',
      timeframe: '1d',
      live: true,
      bars: () => [BAR(10, 100), BAR(20, 101)],
      data: { canonicalSymbol: (value: string) => value },
      emit,
      setStatus,
      pushData: vi.fn(),
      fetchSeries: async () => [BAR(10, 3.5), BAR(20, 3.6)],
      subscribeSeries: subscribe,
    } as never, { venue: 'eastmoney', ticker: '510300' });
    await Promise.resolve();
    await Promise.resolve();
    const output = emit.mock.calls.at(-1)?.[0] as {
      ownScale?: boolean;
      priceAxisLabel?: boolean;
      series: Array<{ kind: string; bars: Array<{ close: number }>; style: { up: string } }>;
    };
    expect(output.ownScale).toBe(true);
    expect(output.priceAxisLabel).toBe(true);
    expect(output.series[0]?.kind).toBe('candle');
    expect(output.series[0]?.bars.map((bar) => bar.close)).toEqual([3.5, 3.6]);
    expect(subscribe).toHaveBeenCalledWith('eastmoney:510300', '1d', expect.any(Function));
    expect(setStatus).toHaveBeenCalledWith('idle');
    instance.stop();
  });

  it('历史还没回来时图例行已经是标的名称，不是 descriptor 的静态标题', () => {
    const emit = vi.fn();
    const instance = candleOverlayDescriptor.create();
    instance.start({
      id: 'i1',
      symbol: 'tencent:600519',
      timeframe: '1d',
      live: false,
      bars: () => [BAR(10, 100)],
      data: { canonicalSymbol: (value: string) => value },
      emit,
      setStatus: vi.fn(),
      pushData: vi.fn(),
      fetchSeries: () => new Promise<never>(() => {}),
    } as never, { venue: 'sse', ticker: '510300', name: '沪深300ETF' });
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      title: '沪深300ETF',
      series: [],
    }));
    instance.stop();
  });

  it('market 留在结构身份里，Vela 边界只拿 venue:ticker', async () => {
    const subscribe = vi.fn(() => () => {});
    const instance = candleOverlayDescriptor.create();
    instance.start({
      id: 'i1',
      symbol: 'binance:ETHUSDT',
      timeframe: '1h',
      live: true,
      bars: () => [BAR(10, 100), BAR(20, 101)],
      data: { canonicalSymbol: (value: string) => value },
      emit: vi.fn(),
      setStatus: vi.fn(),
      pushData: vi.fn(),
      fetchSeries: async () => [BAR(10, 3.5)],
      subscribeSeries: subscribe,
    } as never, { venue: 'binance', ticker: 'BTCUSDT', market: 'spot' });
    await Promise.resolve();
    await Promise.resolve();
    expect(subscribe).toHaveBeenCalledWith('binance:BTCUSDT', '1h', expect.any(Function));
    instance.stop();
  });

  it('按外观配置画收盘线、主图轴、名称与颜色', async () => {
    const emit = vi.fn();
    const instance = candleOverlayDescriptor.create();
    instance.start({
      id: 'i1',
      symbol: 'tencent:600519',
      timeframe: '1d',
      live: false,
      bars: () => [BAR(10, 100), BAR(20, 101)],
      data: { canonicalSymbol: (value: string) => value },
      emit,
      setStatus: vi.fn(),
      pushData: vi.fn(),
      fetchSeries: async () => [BAR(10, 3.5), BAR(20, 3.6)],
    } as never, {
      venue: 'binance',
      ticker: 'BTCUSDT',
      market: 'spot',
      color: '#123abc',
      style: 'line',
      scale: 'base',
      opacity: 0.5,
      axisLabel: false,
      label: 'BTC 对比',
      lineWidth: 3,
    });
    await Promise.resolve();
    await Promise.resolve();
    const output = emit.mock.calls.at(-1)?.[0] as {
      title?: string;
      ownScale?: boolean;
      priceAxisLabel?: boolean;
      series: Array<{
        id: string;
        title: string;
        kind: string;
        points: Array<{ value: number | null }>;
        style: { color: string; width: number };
      }>;
    };
    expect(output.title).toBe('BTC 对比');
    expect(output.ownScale).toBe(false);
    expect(output.priceAxisLabel).toBe(false);
    expect(output.series[0]?.kind).toBe('line');
    expect(output.series[0]?.id).toBe(overlaySeriesId({ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' }));
    expect(output.series[0]?.points.map((point) => point.value)).toEqual([3.5, 3.6]);
    expect(output.series[0]?.style.color).toBe('rgba(18, 58, 188, 0.5)');
    expect(output.series[0]?.style.width).toBe(3);
    instance.stop();
  });

  it('叠加当前标的自身时不画第二份', async () => {
    const emit = vi.fn();
    const instance = candleOverlayDescriptor.create();
    instance.start({
      id: 'i1',
      symbol: 'tencent:stock:600519',
      timeframe: '1d',
      live: false,
      bars: () => [BAR(10, 100)],
      data: { canonicalSymbol: (value: string) => value.replace(':stock', '') },
      emit,
      setStatus: vi.fn(),
      pushData: vi.fn(),
    } as never, { venue: 'tencent', ticker: '600519', market: 'stock' });
    expect(emit.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ title: '600519', series: [] }));
    instance.stop();
  });

  it('旧 { symbol } 输入不再被识别成标的', () => {
    const emit = vi.fn();
    const setStatus = vi.fn();
    const fetchSeries = vi.fn(async () => [BAR(10, 3.5)]);
    const instance = candleOverlayDescriptor.create();
    instance.start({
      id: 'i1',
      symbol: 'tencent:600519',
      timeframe: '1d',
      live: true,
      bars: () => [BAR(10, 100)],
      data: { canonicalSymbol: (value: string) => value },
      emit,
      setStatus,
      pushData: vi.fn(),
      fetchSeries,
    } as never, { symbol: 'eastmoney:510300' });
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ series: [] }));
    expect(setStatus).toHaveBeenCalledWith('idle');
    expect(fetchSeries).not.toHaveBeenCalled();
    instance.stop();
  });

  it('视口变化后读数跟着可见区间', async () => {
    const instance = candleOverlayDescriptor.create();
    instance.start({
      id: 'i-viewport',
      symbol: 'tencent:600519',
      timeframe: '1d',
      live: false,
      bars: () => [
        BAR(10, 100), BAR(20, 101), BAR(30, 103), BAR(40, 102), BAR(50, 104), BAR(60, 106),
      ],
      data: { canonicalSymbol: (value: string) => value },
      emit: vi.fn(),
      setStatus: vi.fn(),
      pushData: vi.fn(),
      fetchSeries: async () => [
        BAR(10, 3.5), BAR(20, 3.6), BAR(30, 3.7), BAR(40, 3.65), BAR(50, 3.8), BAR(60, 3.85),
      ],
    } as never, { venue: 'sse', ticker: '510300', market: 'etf' });
    await Promise.resolve();
    await Promise.resolve();
    expect(candleOverlayStatsOf('i-viewport')?.bars).toBe(6);

    instance.onViewport({ from: 20, to: 40 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const stats = candleOverlayStatsOf('i-viewport');
    expect(stats?.bars).toBe(3);
    expect(stats?.firstClose).toBe(3.6);
    expect(stats?.lastClose).toBe(3.65);
    instance.stop();
    expect(candleOverlayStatsOf('i-viewport')).toBeUndefined();
  });
});

/** 等一帧：面板把读数刷新挂在 rAF 上。 */
const nextFrame = (): Promise<void> => new Promise((resolve) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { resolve(); });
  else setTimeout(resolve, 16);
});

describe('叠加面板', () => {
  interface OverlaySeed {
    readonly venue: string;
    readonly ticker: string;
    readonly market?: string;
    readonly name?: string;
  }

  function makePanel(options: {
    symbol?: string;
    seeded?: readonly OverlaySeed[];
    legacy?: readonly string[];
    resolveName?: (parts: { venue: string; ticker: string; market?: string }) => Promise<string | undefined>;
  } = {}) {
    const states = new Map<string, Record<string, unknown>>();
    const handles: CandleOverlayIndicatorLike[] = [];
    const removed: string[] = [];
    const setVisibleCalls: Array<{ readonly id: string; readonly visible: boolean }> = [];
    const setInputCalls: Array<{ readonly id: string; readonly key: string; readonly value: unknown }> = [];
    const setInputsCalls: Array<{ readonly id: string; readonly values: Record<string, unknown> }> = [];
    const ensured: string[] = [];
    const listeners = new Map<string, Array<(payload?: unknown) => void>>();
    let crosshair: ((event: { time: number | null; values: ReadonlyMap<string, number> }) => void) | undefined;

    const makeHandle = (id: string, initial: Record<string, unknown>): CandleOverlayIndicatorLike => {
      states.set(id, { ...initial });
      const handle: CandleOverlayIndicatorLike = {
        id,
        nativeType: CANDLE_OVERLAY_TYPE,
        visible: true,
        inputValues: () => ({ ...states.get(id)! }),
        setInput: (key, value) => {
          setInputCalls.push({ id, key, value });
          states.get(id)![key] = value;
        },
        setInputs: (values) => {
          setInputsCalls.push({ id, values: { ...values } });
          Object.assign(states.get(id)!, values);
        },
        remove: () => {
          removed.push(id);
          const index = handles.indexOf(handle);
          if (index >= 0) handles.splice(index, 1);
        },
        setVisible: (visible) => {
          setVisibleCalls.push({ id, visible });
          (handle as unknown as { visible: boolean }).visible = visible;
        },
      };
      handles.push(handle);
      return handle;
    };

    for (const [index, seed] of (options.seeded ?? []).entries()) makeHandle(`seed${String(index)}`, { ...seed });
    for (const [index, symbol] of (options.legacy ?? []).entries()) makeHandle(`legacy${String(index)}`, { symbol });

    const chart = {
      indicators: () => handles,
      on: (event: string, handler: (payload?: unknown) => void) => {
        const bucket = listeners.get(event) ?? [];
        bucket.push(handler);
        listeners.set(event, bucket);
        return () => {
          const current = listeners.get(event) ?? [];
          const index = current.indexOf(handler);
          if (index >= 0) current.splice(index, 1);
        };
      },
      renderer: {
        onCrosshairMove: (handler: typeof crosshair) => {
          crosshair = handler;
          return () => { crosshair = undefined; };
        },
      },
    };
    const addNativeIndicator = vi.fn((type: string, addOptions?: { inputs?: Record<string, unknown> }) => {
      makeHandle(`h${String(handles.length)}`, addOptions?.inputs ?? {});
    });
    const body = document.createElement('div');
    let request: CandleOverlayPickRequest | undefined;
    const panel = mountCandleOverlayPanel({
      context: {
        symbol: options.symbol ?? 'tencent:stock:600519',
        chart,
        addNativeIndicator,
      },
      body,
      host: document.body,
      locale: () => 'zh',
      openPicker: (next) => { request = next; return true; },
      ensureProvider: (venue) => { ensured.push(venue); },
      ...(options.resolveName === undefined ? {} : { resolveName: options.resolveName }),
    });
    return {
      body,
      panel,
      handles,
      addNativeIndicator,
      removed,
      setVisibleCalls,
      setInputCalls,
      setInputsCalls,
      ensured,
      picker: () => request,
      emit(event: string): void {
        for (const handler of [...(listeners.get(event) ?? [])]) handler();
      },
      crosshair: (event: { time: number | null; values: ReadonlyMap<string, number> }): void => {
        crosshair?.(event);
      },
      crosshairBound: (): boolean => crosshair !== undefined,
    };
  }

  it('添加一条后列出一行，移除会调用 handle.remove', () => {
    const view = makePanel();
    (view.body.querySelector('[data-testid="candle-overlay-add"]') as HTMLButtonElement).click();
    expect(view.picker()).toBeDefined();
    view.picker()!.onPick({ venue: 'sse', ticker: '510500', name: '中证500ETF' });
    expect(view.addNativeIndicator).toHaveBeenCalledWith(CANDLE_OVERLAY_TYPE, {
      inputs: {
        venue: 'sse',
        ticker: '510500',
        name: '中证500ETF',
        color: expect.stringMatching(/^#[0-9a-f]{6}$/),
      },
    });
    expect(view.ensured).toContain('sse');
    const added = view.body.querySelector('[data-testid="candle-overlay-row"]');
    expect(added?.textContent).toContain('中证500ETF');
    expect(added?.textContent).toContain('510500 · sse');
    (view.body.querySelector('[data-testid="candle-overlay-remove"]') as HTMLButtonElement).click();
    expect(view.removed).toEqual(['h0']);
    expect(view.body.querySelectorAll('[data-testid="candle-overlay-row"]')).toHaveLength(0);
    view.panel.destroy();
  });

  it('同 ticker 不同 market 是两条叠加', () => {
    const view = makePanel();
    const add = view.body.querySelector('[data-testid="candle-overlay-add"]') as HTMLButtonElement;
    add.click();
    view.picker()!.onPick({ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' });
    add.click();
    view.picker()!.onPick({ venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt' });
    expect(view.addNativeIndicator).toHaveBeenNthCalledWith(1, CANDLE_OVERLAY_TYPE, {
      inputs: { venue: 'binance', ticker: 'BTCUSDT', market: 'spot', color: expect.any(String) },
    });
    expect(view.addNativeIndicator).toHaveBeenNthCalledWith(2, CANDLE_OVERLAY_TYPE, {
      inputs: { venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt', color: expect.any(String) },
    });
    expect(view.body.querySelectorAll('[data-testid="candle-overlay-row"]')).toHaveLength(2);
    view.panel.destroy();
  });

  it('候选过滤排除宏观、当前标的与已叠加的标的', () => {
    const view = makePanel();
    (view.body.querySelector('[data-testid="candle-overlay-add"]') as HTMLButtonElement).click();
    const accept = view.picker()!.accept;
    expect(accept({ venue: 'polymarket', sourceAssetClass: 'prediction', ticker: '1' })).toBe(true);
    expect(accept({ venue: 'x', sourceAssetClass: 'macro', ticker: '1' })).toBe(false);
    expect(accept({ venue: 'tencent', ticker: '600519', market: 'stock' })).toBe(false);
    expect(accept({ venue: 'eastmoney', sourceAssetClass: 'etf', ticker: '510300' })).toBe(true);
    view.panel.destroy();
  });

  it('股票底图可以叠带 eventId 的事件 outcome', () => {
    const view = makePanel();
    (view.body.querySelector('[data-testid="candle-overlay-add"]') as HTMLButtonElement).click();
    const candidate = { venue: 'polymarket', sourceAssetClass: 'prediction', ticker: '1.1', eventId: 'e1' };
    const picker = view.picker()!;
    expect(picker.accept(candidate)).toBe(true);
    picker.onPick(candidate);
    expect(view.ensured).toContain('polymarket');
    expect(view.addNativeIndicator).toHaveBeenCalledWith(CANDLE_OVERLAY_TYPE, {
      inputs: { venue: 'polymarket', ticker: '1.1', color: expect.any(String) },
    });
    view.panel.destroy();
  });

  it('恢复出来的叠加在挂载时就补登记 provider', () => {
    const view = makePanel({ seeded: [{ venue: 'sse', ticker: '510300', market: 'etf' }] });
    expect(view.ensured).toContain('sse');
    expect(view.body.querySelectorAll('[data-testid="candle-overlay-row"]')).toHaveLength(1);
    expect(view.body.querySelector('[data-testid="candle-overlay-row"]')?.getAttribute('data-symbol')).toBe('sse:etf:510300');
    view.panel.destroy();
  });

  it('标题优先用持久化的目录名称，代码留在副标题', () => {
    const view = makePanel({
      seeded: [{ venue: 'sse', ticker: '510300', market: 'etf', name: '沪深300ETF' }],
    });
    const row = view.body.querySelector('[data-testid="candle-overlay-row"]')!;
    expect(row.querySelector('.dsh-invest-ext-title')?.textContent).toBe('沪深300ETF');
    expect(row.querySelector('.dsh-invest-ext-caption')?.textContent).toBe('510300 · sse');
    view.panel.destroy();
  });

  it('没有持久化名称时查一次目录补上', async () => {
    const asked: string[] = [];
    const view = makePanel({
      seeded: [{ venue: 'sse', ticker: '510300', market: 'etf' }],
      resolveName: async (parts) => {
        asked.push(`${parts.venue}:${parts.ticker}:${parts.market ?? ''}`);
        return '沪深300ETF';
      },
    });
    expect(asked).toEqual(['sse:510300:etf']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const row = view.body.querySelector('[data-testid="candle-overlay-row"]')!;
    expect(row.querySelector('.dsh-invest-ext-title')?.textContent).toBe('沪深300ETF');
    expect(row.querySelector('.dsh-invest-ext-caption')?.textContent).toBe('510300 · sse');
    // 名称写回 inputs：图例行和下次打开都直接用它，不必再查目录。
    expect(view.setInputCalls).toContainEqual({ id: 'seed0', key: 'name', value: '沪深300ETF' });
    view.panel.destroy();
  });

  it('旧 { symbol } 的叠加不再出现在面板里', () => {
    const view = makePanel({ legacy: ['sse:510300'] });
    expect(view.body.querySelectorAll('[data-testid="candle-overlay-row"]')).toHaveLength(0);
    view.panel.destroy();
  });

  it('底图是预测市场时也能叠加', () => {
    registerHostVenue({ id: 'polymarket', timeframes: [], maxLimit: 0, markets: [{ family: 'prediction' }] });
    const view = makePanel({ symbol: 'polymarket:561974' });
    const add = view.body.querySelector('[data-testid="candle-overlay-add"]') as HTMLButtonElement;
    expect(add.disabled).toBe(false);
    add.click();
    expect(view.picker()!.accept({ venue: 'binance', sourceAssetClass: 'crypto', ticker: 'BTCUSDT' })).toBe(true);
    view.panel.destroy();
  });

  it('行内显示叠加的涨跌与相关性，光标移动时切到光标处的价格', async () => {
    const view = makePanel({ seeded: [{ venue: 'sse', ticker: '510300', market: 'etf' }] });
    expect(view.crosshairBound()).toBe(true);
    const instance = candleOverlayDescriptor.create();
    instance.start({
      id: 'seed0',
      symbol: 'tencent:stock:600519',
      timeframe: '1d',
      live: false,
      bars: () => [
        BAR(10, 100), BAR(20, 101), BAR(30, 103), BAR(40, 102), BAR(50, 104), BAR(60, 106),
      ],
      data: { canonicalSymbol: (value: string) => value },
      emit: vi.fn(),
      setStatus: vi.fn(),
      pushData: vi.fn(),
      fetchSeries: async () => [
        BAR(10, 3.5), BAR(20, 3.6), BAR(30, 3.7), BAR(40, 3.65), BAR(50, 3.8), BAR(60, 3.85),
      ],
    } as never, { venue: 'sse', ticker: '510300', market: 'etf' });
    await Promise.resolve();
    await Promise.resolve();
    await nextFrame();

    const price = view.body.querySelector('[data-testid="candle-overlay-price"]')!;
    const change = view.body.querySelector('[data-testid="candle-overlay-change"]')!;
    const meta = view.body.querySelector('[data-testid="candle-overlay-meta"]')!;
    expect(price.textContent).toBe('3.850');
    expect(change.textContent).toBe('+10.00%');
    expect(change.getAttribute('data-dir')).toBe('up');
    expect(meta.textContent).toContain('相关');
    expect(meta.textContent).toContain('相对 +4.00%');

    view.crosshair({
      time: 20,
      values: new Map([[overlaySeriesId({ venue: 'sse', ticker: '510300', market: 'etf' }), 3.6]]),
    });
    await nextFrame();
    expect(price.textContent).toBe('3.600');
    expect(change.textContent).toBe('+2.86%');
    expect(view.body.querySelector('[data-testid="candle-overlay-row"]')?.getAttribute('data-hover')).toBe('true');

    view.crosshair({ time: null, values: new Map() });
    await nextFrame();
    expect(price.textContent).toBe('3.850');
    instance.stop();
    view.panel.destroy();
  });

  it('点行打开外观设置弹窗并写回 inputs', () => {
    const view = makePanel({ seeded: [{ venue: 'sse', ticker: '510300', market: 'etf' }] });
    const inDialog = (testid: string, selector = ''): HTMLElement | null =>
      document.querySelector(`[data-testid="${testid}"]${selector}`);
    (view.body.querySelector('[data-testid="candle-overlay-expand"]') as HTMLButtonElement).click();
    const dialog = document.querySelector('.dsh-invest-overlay-dialog');
    expect(dialog).not.toBeNull();
    const editor = inDialog('candle-overlay-editor');
    expect(editor).not.toBeNull();

    (editor!.querySelector('[data-testid="candle-overlay-color"][data-color="#8b5cf6"]') as HTMLButtonElement).click();
    expect(view.setInputCalls).toContainEqual({ id: 'seed0', key: 'color', value: '#8b5cf6' });

    (inDialog('candle-overlay-style', '[data-value="line"]') as HTMLButtonElement).click();
    expect(view.setInputCalls).toContainEqual({ id: 'seed0', key: 'style', value: 'line' });

    (inDialog('candle-overlay-line-width', '[data-value="3"]') as HTMLButtonElement).click();
    expect(view.setInputCalls).toContainEqual({ id: 'seed0', key: 'lineWidth', value: 3 });

    (inDialog('candle-overlay-scale', '[data-value="base"]') as HTMLButtonElement).click();
    expect(view.setInputCalls).toContainEqual({ id: 'seed0', key: 'scale', value: 'base' });

    const opacity = inDialog('candle-overlay-opacity') as HTMLInputElement;
    opacity.value = '50';
    opacity.dispatchEvent(new Event('change'));
    expect(view.setInputCalls).toContainEqual({ id: 'seed0', key: 'opacity', value: 0.5 });

    const axis = inDialog('candle-overlay-axis-label') as HTMLButtonElement;
    expect(axis.getAttribute('aria-pressed')).toBe('true');
    axis.click();
    expect(view.setInputCalls).toContainEqual({ id: 'seed0', key: 'axisLabel', value: false });

    const label = inDialog('candle-overlay-label') as HTMLInputElement;
    label.value = '  对比  ';
    label.dispatchEvent(new Event('change'));
    expect(view.setInputCalls).toContainEqual({ id: 'seed0', key: 'label', value: '对比' });

    (inDialog('candle-overlay-reset') as HTMLButtonElement).click();
    expect(view.setInputsCalls.at(-1)).toEqual({ id: 'seed0', values: { ...CANDLE_OVERLAY_DEFAULTS } });
    view.panel.destroy();
    expect(document.querySelector('.dsh-invest-overlay-dialog')).toBeNull();
  });

  it('全部显示/隐藏与计数跟着行状态走', () => {
    const view = makePanel({
      seeded: [
        { venue: 'sse', ticker: '510300', market: 'etf' },
        { venue: 'sse', ticker: '510500', market: 'etf' },
      ],
    });
    expect(view.body.textContent).toContain('2/4');
    const hideAll = view.body.querySelector('[data-testid="candle-overlay-hide-all"]') as HTMLButtonElement;
    expect(hideAll.disabled).toBe(false);
    hideAll.click();
    expect(view.setVisibleCalls).toEqual([
      { id: 'seed0', visible: false },
      { id: 'seed1', visible: false },
    ]);
    expect((view.body.querySelector('[data-testid="candle-overlay-hide-all"]') as HTMLButtonElement).disabled).toBe(true);
    (view.body.querySelector('[data-testid="candle-overlay-show-all"]') as HTMLButtonElement).click();
    expect(view.body.querySelector('[data-testid="candle-overlay-toggle"]')?.getAttribute('aria-label')).toBe('隐藏');
    view.panel.destroy();
  });

  it('更换标的只排除其它行，写回 venue/ticker/market', () => {
    const view = makePanel({
      seeded: [
        { venue: 'sse', ticker: '510300', market: 'etf' },
        { venue: 'sse', ticker: '510500', market: 'etf' },
      ],
    });
    const rows = view.body.querySelectorAll('[data-testid="candle-overlay-row"]');
    (rows[0]!.querySelector('[data-testid="candle-overlay-expand"]') as HTMLButtonElement).click();
    (document.querySelector('[data-testid="candle-overlay-replace"]') as HTMLButtonElement).click();
    // 先收起设置弹窗，避免和搜索弹窗的焦点陷阱叠在一起。
    expect(document.querySelector('.dsh-invest-overlay-dialog')).toBeNull();
    const accept = view.picker()!.accept;
    expect(accept({ venue: 'sse', ticker: '510300', market: 'etf' })).toBe(true);
    expect(accept({ venue: 'sse', ticker: '510500', market: 'etf' })).toBe(false);
    expect(accept({ venue: 'nyse', ticker: 'AAPL' })).toBe(true);
    view.picker()!.onPick({ venue: 'nyse', ticker: 'AAPL' });
    expect(view.setInputsCalls.at(-1)).toEqual({
      id: 'seed0',
      values: { venue: 'nyse', ticker: 'AAPL', market: '', name: '', label: '' },
    });
    expect(view.ensured).toContain('nyse');
    // 选完后按同一行把设置弹窗重新打开。
    expect(document.querySelector('.dsh-invest-overlay-dialog')).not.toBeNull();
    view.panel.destroy();
  });
});
