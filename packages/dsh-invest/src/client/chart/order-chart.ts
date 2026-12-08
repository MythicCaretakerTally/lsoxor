// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 下单 dock 左侧的只读 K 线。
 *
 * 与 `equity-chart.ts` 一样是 bare `Vela`：不装 workspace 顶栏/指标/画线/持久化。
 * 行情接线复用图表 tab 的 provider 表与状态事件；订单/成交/持仓标注由
 * `order-chart-model.ts` 算好，这里只负责画。
 *
 * @module dsh-invest/client/chart/order-chart
 */

import type { Vela } from '@luxalgo/vela';
import type { OrderChartAnnotations } from './order-chart-model.ts';
import type { ChartInstrument } from '../../shared/document.ts';
import { withHistory } from '../history/provider.ts';
import { observePanelVisibility } from '../panel-visibility.ts';
import { createLiveGate, gateProvider, type LiveGate } from './live-gate.ts';
import type { OrderChartSubject } from 'dsh-invest-executor-session-ui';

/** 初始深度；与图表 tab 的 INITIAL_BARS 一致。 */
export const ORDER_CHART_INITIAL_BARS = 1_000;
/** 深度上限。 */
export const ORDER_CHART_MAX_DEPTH = 5_000;
/** 离最老一根还剩多少根时翻倍深度。 */
const DEEPEN_MARGIN_BARS = 30;
/** 深度翻倍的兜底时间。 */
const DEEPEN_TIMEOUT_MS = 20_000;

/** 线/标记的颜色。买绿卖红，参考线灰/绿。 */
const COLORS = { buy: '#0ecb81', sell: '#f6465d', entry: '#8b949e', breakeven: '#2da44e' } as const;

/** 图上文案；由核心组件按当前语言构造。 */
export interface OrderChartDescribe {
  orderLine(kind: 'order', side: 'buy' | 'sell' | undefined, qty: string | undefined, price: number): string;
  entryLine(price: number): string;
  breakevenLine(price: number): string;
  fillArrow(side: 'buy' | 'sell', qty: string, price: number): string;
  fillTooltip(side: 'buy' | 'sell', qty: string, price: number, fee: string | undefined, time: number): string;
  fillsGroup: string;
}

/** 图的数据状态。 */
export type OrderChartStatus =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'unresolved' }
  | { readonly kind: 'unavailable'; readonly message: string }
  | { readonly kind: 'error'; readonly message: string };

/** 挂载参数。 */
export interface OrderChartOptions {
  readonly container: HTMLElement;
  readonly symbol: string;
  /** 结构化身份；市场轴与图标都由它给，不从 Vela 串里拆。 */
  readonly instrument?: ChartInstrument;
  /** provider 段；与 symbol 的前缀一致。 */
  readonly venue: string;
  readonly timeframe: string;
  readonly locale: 'zh' | 'en';
  readonly theme: 'light' | 'dark';
  readonly annotations: OrderChartAnnotations;
  readonly describe: OrderChartDescribe;
  onStatus(status: OrderChartStatus): void;
  /** 宿主把周期换成 default/finest 时通知组件更新芯片。 */
  onTimeframeFallback?(timeframe: string): void;
}

/** 已挂载的图。 */
export interface OrderChartHandle {
  setAnnotations(annotations: OrderChartAnnotations, describe: OrderChartDescribe): void;
  setTimeframe(timeframe: string): Promise<void>;
  setMarket(symbol: string, timeframe: string, instrument?: ChartInstrument): Promise<void>;
  setLocale(locale: 'zh' | 'en'): void;
  resize(): void;
  destroy(): void;
}

function seriesKey(provider: string, ticker: string, timeframe: string): string {
  return `${provider}|${ticker}|${timeframe}`;
}

/**
 * 在容器里挂一张只读 K 线。
 *
 * 动态 import `@luxalgo/vela` 与 provider 表；构造失败/ready 失败都折成
 * `onStatus({kind:'error'})`，不把异常抛给会话页。
 * @param options - 见 {@link OrderChartOptions}。
 * @returns 图句柄；失败时返回空句柄（调用方仍然拿到可 setAnnotations 的对象）。
 */
export async function mountOrderChart(options: OrderChartOptions): Promise<OrderChartHandle> {
  const { container, venue, locale } = options;
  let symbol = options.symbol;
  let timeframe = options.timeframe;
  let describe = options.describe;
  let annotations = options.annotations;
  let destroyed = false;
  let chart: Vela | undefined;
  let liveGate: LiveGate | undefined;
  let offs: (() => void)[] = [];
  let depth = ORDER_CHART_INITIAL_BARS;
  let deepening = false;
  let exhausted = false;
  let visibleFrom = Date.now();
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let barStore: { get(key: string): readonly { readonly time: number }[] | undefined } | undefined;
  let noteHost: ((target: ChartInstrument, targetSymbol: string) => void) | undefined;
  const drawingIds: string[] = [];

  const status = (next: OrderChartStatus): void => { if (!destroyed) options.onStatus(next); };

  const placeholder: OrderChartHandle = {
    setAnnotations() {},
    async setTimeframe() {},
    async setMarket() {},
    setLocale() {},
    resize() {},
    destroy() { destroyed = true; },
  };

  try {
    const [velaModule, vela, localeModule] = await Promise.all([
      import('@luxalgo/vela'),
      import('./vela-controller.ts'),
      import('./vela-locale.ts'),
    ]);
    if (destroyed) return placeholder;
    const { Vela: VelaClass, sharedBarStore } = velaModule;
    barStore = sharedBarStore;
    noteHost = (target, targetSymbol) => {
      const host = vela.hostProviderFor(venue);
      host.noteSymbolFacts(target.ticker, {
        ticker: target.ticker,
        ...(target.market === undefined ? {} : { market: target.market }),
        ...(target.type === undefined ? {} : { type: target.type }),
      });
      host.noteInstrument?.(targetSymbol, target);
    };
    if (options.instrument !== undefined) noteHost(options.instrument, symbol);
    const provider = vela.createVelaProviders([venue])[venue];
    if (provider === undefined) {
      status({ kind: 'unresolved' });
      return placeholder;
    }
    /*
     * 右侧面板收起时是 `translateX` + `visibility:hidden`，尺寸不变，
     * ResizeObserver 看不出来。按元素可见性退订，收起期间不再发 REST/WS。
     */
    const gate = createLiveGate(observePanelVisibility(() => container));
    liveGate = gate;
    localeModule.ensureVelaLocales();
    chart = new VelaClass(container, {
      symbol,
      timeframe,
      locale: localeModule.velaLocaleOf(locale),
      theme: options.theme,
      live: true,
      volume: false,
      drawings: false,
      currentPriceLine: true,
      animations: false,
      height: '100%',
      bars: depth,
    });
    const resolved = provider();
    const resolveIdentity = (resolved as { resolveIdentity?: (ticker: string) => { readonly ticker: string; readonly market?: string } }).resolveIdentity;
    chart.data.registerProvider(venue, withHistory(venue, gateProvider(resolved, gate), resolveIdentity === undefined
      ? {}
      : { identityOf: resolveIdentity.bind(resolved) }));
  } catch (caught) {
    liveGate?.dispose();
    liveGate = undefined;
    status({ kind: 'error', message: caught instanceof Error ? caught.message : String(caught) });
    return placeholder;
  }

  const instance = chart;
  const clearDrawings = (): void => {
    for (const id of drawingIds.splice(0)) {
      try { instance.drawings.remove(id); } catch { /* 已经不在图上 */ }
    }
  };

  const applyMarks = (): void => {
    try {
      /* 不给 group：同一时间附近的多笔成交在窄图上会挤成一个簇，簇的 tooltip
         只有「成交 N」；不分组时每笔保留自己的 tooltip。 */
      instance.marks.set(annotations.fills.map((fill) => ({
        id: `dsh-order-${fill.id}`,
        time: fill.time,
        title: describe.fillTooltip(fill.side, fill.qty, fill.price, fill.fee, fill.time),
        tooltip: describe.fillTooltip(fill.side, fill.qty, fill.price, fill.fee, fill.time),
        glyph: {
          shape: 'circle',
          color: fill.side === 'buy' ? COLORS.buy : COLORS.sell,
          letter: fill.side === 'buy' ? 'B' : 'S',
        },
      })) as never[]);
    } catch { /* renderer 不支持 timeline marks 时箭头仍在 */ }
  };

  const applyAnnotations = (): void => {
    if (destroyed || chart === undefined) return;
    clearDrawings();
    /* hline 的文本挂在锚点那一侧；用已加载的最老一根，标签才落在大图左侧，
       不会贴着右轴被裁掉。 */
    const resolved = chart.data.resolve(symbol);
    const loaded = resolved === null ? undefined : barStore?.get(seriesKey(resolved.provider, resolved.ticker, timeframe));
    const anchorTime = loaded?.[0]?.time ?? visibleFrom;
    for (const line of annotations.lines) {
      const color = line.kind === 'order'
        ? (line.side === 'sell' ? COLORS.sell : COLORS.buy)
        : line.kind === 'breakeven' ? COLORS.breakeven : COLORS.entry;
      try {
        const drawing = instance.drawings.add('hline', {
          anchors: [{ time: anchorTime, price: line.price }],
          style: { lineColor: color, lineWidth: 1, lineStyle: 'dashed' },
        });
        if (drawing === null) continue;
        try { instance.drawings.lock(drawing.id); } catch { /* 旧 renderer */ }
        drawingIds.push(drawing.id);
      } catch { /* 画线不可用时不影响 K 线 */ }
    }
    for (const fill of annotations.fills) {
      const color = fill.side === 'buy' ? COLORS.buy : COLORS.sell;
      try {
        const drawing = instance.drawings.add(fill.side === 'buy' ? 'arrowmarkup' : 'arrowmarkdown', {
          anchors: [{ time: fill.time, price: fill.price }],
          text: { value: describe.fillArrow(fill.side, fill.qty, fill.price), size: 'small', hAlign: fill.side === 'buy' ? 'left' : 'right', vAlign: 'bottom', place: 'start', color },
        });
        if (drawing !== null) drawingIds.push(drawing.id);
      } catch { /* 箭头不可用不影响成交 marks */ }
    }
    applyMarks();
  };

  const off = (handle: { (): void }): void => { offs.push(handle); };
  off(instance.on('load:start', () => status({ kind: 'loading' })));
  off(instance.on('load:end', ({ bars }) => status(bars > 0 ? { kind: 'ready' } : { kind: 'empty' })));
  off(instance.on('data:unresolved', () => status({ kind: 'unresolved' })));
  off(instance.on('data:unavailable', (event) => {
    const next = event.default ?? event.finest;
    if (next !== undefined && next !== timeframe) {
      status({ kind: 'loading' });
      void instance.setMarket({ timeframe: next }).then(() => {
        timeframe = next;
        options.onTimeframeFallback?.(next);
      }).catch(() => status({ kind: 'unavailable', message: event.reason ?? 'timeframe' }));
      return;
    }
    status({ kind: 'unavailable', message: event.reason ?? 'timeframe' });
  }));
  off(instance.on('market:changed', ({ timeframe: next }) => {
    if (next !== timeframe) timeframe = next;
    applyMarks();
  }));
  off(instance.on('viewport:changed', ({ from }) => {
    visibleFrom = from;
    void maybeDeepen(from);
  }));

  async function maybeDeepen(from: number): Promise<void> {
    if (destroyed || deepening || exhausted || chart === undefined) return;
    const resolved = chart.data.resolve(symbol);
    if (resolved === null) return;
    const bars = barStore?.get(seriesKey(resolved.provider, resolved.ticker, timeframe));
    if (bars === undefined || bars.length < 2) return;
    const oldest = bars[0]!.time;
    const newest = bars[bars.length - 1]!.time;
    const step = (newest - oldest) / (bars.length - 1);
    if (!(step > 0) || from > oldest + step * DEEPEN_MARGIN_BARS) return;
    const current = chart.market.bars ?? depth;
    if (current >= ORDER_CHART_MAX_DEPTH) { exhausted = true; return; }
    const next = Math.min(ORDER_CHART_MAX_DEPTH, Math.max(current * 2, current + ORDER_CHART_INITIAL_BARS));
    deepening = true;
    const timer = setTimeout(() => { exhausted = true; deepening = false; }, DEEPEN_TIMEOUT_MS);
    try {
      await chart.setMarket({ bars: next });
      await chart.historyComplete();
      depth = next;
      if (destroyed) return;
      const after = chart.data.resolve(symbol);
      const latest = after === null ? undefined : barStore?.get(seriesKey(after.provider, after.ticker, timeframe));
      if (latest === undefined || latest.length === 0 || latest[0]!.time >= oldest) exhausted = true;
    } catch {
      // 拉不到更老的就停在现有深度；下一次拖动再试。
    } finally {
      clearTimeout(timer);
      deepening = false;
    }
  }

  fallbackTimer = setTimeout(() => {
    if (!destroyed && chart !== undefined) status({ kind: 'empty' });
  }, 6_000);

  try {
    await instance.ready();
    if (destroyed) return placeholder;
    clearTimeout(fallbackTimer); fallbackTimer = undefined;
    applyAnnotations();
  } catch (caught) {
    status({ kind: 'error', message: caught instanceof Error ? caught.message : String(caught) });
  }

  return {
    setAnnotations(next, nextDescribe) {
      annotations = next;
      describe = nextDescribe;
      applyAnnotations();
    },
    async setTimeframe(next) {
      if (destroyed || chart === undefined || next === timeframe) return;
      depth = ORDER_CHART_INITIAL_BARS;
      exhausted = false;
      deepening = false;
      status({ kind: 'loading' });
      try {
        await chart.setMarket({ timeframe: next });
        timeframe = next;
        applyMarks();
      } catch (caught) {
        status({ kind: 'error', message: caught instanceof Error ? caught.message : String(caught) });
      }
    },
    async setMarket(nextSymbol, nextTimeframe, nextInstrument) {
      if (destroyed || chart === undefined) return;
      if (nextSymbol === symbol && nextTimeframe === timeframe) return;
      if (nextInstrument !== undefined) noteHost?.(nextInstrument, nextSymbol);
      const symbolChanged = nextSymbol !== symbol;
      if (symbolChanged) {
        clearDrawings();
        try { instance.marks.set([]); } catch { /* 旧 renderer */ }
      }
      depth = ORDER_CHART_INITIAL_BARS;
      exhausted = false;
      deepening = false;
      status({ kind: 'loading' });
      try {
        await chart.setMarket({ symbol: nextSymbol, timeframe: nextTimeframe });
        symbol = nextSymbol;
        timeframe = nextTimeframe;
        // 换标的期间 Annotation effect 可能已经把新标注推给旧图；setMarket
        // 清的线由这里用最新一份补回来。
        applyAnnotations();
      } catch (caught) {
        status({ kind: 'error', message: caught instanceof Error ? caught.message : String(caught) });
      }
    },
    setLocale(next) {
      void import('./vela-locale.ts').then((module) => { chart?.setLocale(module.velaLocaleOf(next)); }).catch(() => {});
    },
    resize() {
      try { chart?.resize(); } catch { /* 容器已经不在 */ }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
      for (const stop of offs.splice(0)) { try { stop(); } catch { /* 已拆 */ } }
      try { chart?.destroy(); } catch { /* 已拆 */ }
      chart = undefined;
      liveGate?.dispose();
      liveGate = undefined;
    },
  };
}
