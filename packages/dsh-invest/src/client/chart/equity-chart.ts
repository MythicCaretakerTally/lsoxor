// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Executor Session 页的账户市值曲线 —— 一个**只画线**的 Vela 实例。
 *
 * 这里不复用 `vela-controller.ts`(K 线工作区):它要符号解析、行情 provider、
 * 指标与画线,而权益序列是 host 已经算好的离线点。用 `Vela` 的 offline `data`
 * 模式,网络请求为零,窗口缩放/十字光标仍然由 Vela 自己提供。
 *
 * 归一到 OHLCV:Vela 的离线入口只收 K 线形状。权益曲线没有开高低收,四个价格
 * 都填同一个权益值,再把 `priceStyle` 设成 `area`,视觉上就是一条面积线。
 *
 * @module dsh-invest/client/chart/equity-chart
 */

import { formatMoney } from '../trading-format.ts';
import { readDocumentTheme, type VelaThemeName } from './theme.ts';
import { ensureVelaLocales, velaLocaleOf } from './vela-locale.ts';

/** Vela 离线入口接受的一根 bar(时间 `time` 是 epoch 毫秒)。 */
export interface EquityBar {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/**
 * 图上的水平参考线(初始资金 / 回本线)。
 *
 * 用 Vela 的 hline 用户画线来画:权益图没有指标引擎,这是唯一能「一条横线 + 一行
 * 标签」的公开接口。线会被锁定,只能看不能拖。
 */
export interface EquityGuide {
  readonly price: number;
  readonly label: string;
  readonly color: string;
  /** 缺省虚线:参考线不该比权益曲线更抢眼。 */
  readonly dashed?: boolean;
}

/** 曲线只需要「时刻 + 权益」两项；`EquityPoint` 结构上满足它。 */
export interface EquityChartPoint {
  readonly at: number;
  readonly equity: number;
}

/** 挂载参数。 */
export interface EquityChartOptions {
  readonly points: readonly EquityChartPoint[];
  /** 用户把视口拖到最左缘时求更早的数据；页面自己用 `hasOlder` 决定是否真的发请求。 */
  readonly onReachStart?: () => void;
  /** 缺省读宿主明暗主题。 */
  readonly theme?: VelaThemeName;
  /** 界面语言;缺省英文。 */
  readonly locale?: 'zh' | 'en';
  readonly guides?: readonly EquityGuide[];
  /** 数值与轴标签的格式；缺省按金额（带 `$`）。 */
  readonly formatValue?: (value: number) => string;
  /** 时间轴时区（IANA 名）；缺省跟随浏览器。Vela 自身默认 UTC。 */
  readonly timeZone?: string;
}

/** 一个已挂载的曲线。 */
export interface EquityChartHandle {
  /** 用新点替换曲线数据:不销毁实例,缩放/十字光标留在原处。 */
  setPoints(points: readonly EquityChartPoint[]): Promise<void>;
  /** 跟随宿主切换 Vela 界面语言;不重建图。 */
  setLocale?(locale: 'zh' | 'en'): void;
  /** 跟随宿主切换明暗主题;不重建图。 */
  setTheme?(theme: VelaThemeName): void;
  /** 换参考线(初始资金/回本线);值没变时调用也安全。 */
  setGuides(guides: readonly EquityGuide[]): void;
  /** 把视口拉回「从第一个点到最新点」:用户拖走之后的一键还原。 */
  fitToAll(): void;
  destroy(): void;
}

/**
 * 把权益点折成 Vela 的 bar。
 *
 * 时间必须**严格递增**:同一毫秒的两个采样点会让 Vela 的索引假定失效;这里给
 * 重复时间加 1ms(排序后),不丢点。非有限数的点直接跳过 —— 曲线不该画出 NaN。
 * @param points - host 返回的权益点。
 * @returns 升序的 bar;少于两个有效点时为 `[]`(一条线至少要有两端)。
 */
export function equityBarsOf(points: readonly EquityChartPoint[]): EquityBar[] {
  const bars: EquityBar[] = [];
  let last = Number.NEGATIVE_INFINITY;
  for (const point of [...points].sort((left, right) => left.at - right.at)) {
    if (!Number.isFinite(point.at) || !Number.isFinite(point.equity)) continue;
    const time = point.at <= last ? last + 1 : point.at;
    last = time;
    bars.push({ time, open: point.equity, high: point.equity, low: point.equity, close: point.equity });
  }
  return bars.length < 2 ? [] : bars;
}

/** 浏览器时区；拿不到时退回 UTC（与 Vela 的默认一致）。 */
function displayTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone !== '' ? zone : 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * 在容器里挂一张 Vela 权益曲线。
 *
 * 动态 import:只有 Executor Session 页真的画出曲线时才加载 Vela;空的/加载中的状态不付这
 * 份代价。Vela 构造失败(WebGL/Canvas 不可用)由调用方的 error boundary 接住。
 * @param container - 已布局的容器。
 * @param options - 权益点与主题。
 * @returns 卸载时调用 `destroy()` 的句柄。
 */
export async function mountEquityChart(
  container: HTMLElement,
  options: EquityChartOptions,
): Promise<EquityChartHandle> {
  const format = options.formatValue ?? ((value: number) => formatMoney(value));
  const timeZone = options.timeZone ?? displayTimeZone();
  const data = equityBarsOf(options.points);
  if (data.length < 2) {
    return {
      async setPoints() { /* 还画不出一条线;等调用方补到两个点 */ },
      setGuides() { /* 没有图可挂参考线 */ },
      fitToAll() { /* 没有视口可还原 */ },
      destroy() { /* 没有图可拆 */ },
    };
  }
  ensureVelaLocales();
  const { Vela } = await import('@luxalgo/vela');
  const chart = new Vela(container, {
    data,
    locale: velaLocaleOf(options.locale ?? 'en'),
    priceStyle: 'area',
    theme: options.theme ?? readDocumentTheme(),
    // 权益曲线不是可交易标的:关掉成交量、画线工具栏与实时尾巴。
    volume: false,
    drawings: false,
    live: false,
    currentPriceLine: true,
    animations: false,
    height: '100%',
    /*
     * 右轴是金额,不是价格。Vela 默认的 tick 已经算好了位置,这里只改标签,
     * 让「$10,240.00」与 KPI 行的 `formatMoney` 完全一致。
     */
    priceAxis: {
      ticks: (context) => context.defaults.map((tick) => ({ ...tick, label: format(tick.price) })),
    },
  });
  try {
    await chart.ready();
  } catch (error) {
    chart.destroy();
    throw error;
  }
  /*
   * Vela 的构造参数只覆盖数据/主题;网格、十字光标、面积配色和边距属于
   * ChartConfig。这里一次性配细,避免默认的竖网格、当前价标签和粗面积把
   * 一张只有几千美元波动的权益图画得很吵。
   */
  try {
    chart.renderer.applyConfig({
      grid: {
        vertLines: { visible: false, color: 'rgba(127,127,127,0.12)' },
        horzLines: { visible: true, color: 'rgba(127,127,127,0.14)' },
      },
      priceScale: {
        labelsVisible: true,
        currentPriceLine: true,
        priceLabel: true,
        countdown: false,
        animateLastPrice: false,
        log: false,
        invert: false,
        mode: 'price',
      },
      timeScale: { timezone: timeZone },
      crosshair: {
        color: 'rgba(127,127,127,0.65)',
        width: 1,
        style: 'dashed',
        opacity: 0.9,
        labelBackground: 'rgba(76,141,255,0.9)',
      },
      area: {
        lineColor: '#4c8dff',
        width: 1.5,
        topColor: 'rgba(76,141,255,0.20)',
        bottomColor: 'rgba(76,141,255,0)',
      },
      series: { style: 'area' },
      // 权益点按事件时间落，间隔可能只有几秒；右侧留 5 根柱会空出一大块。留 1 根即可。
      margins: { top: 0.08, bottom: 0.12, right: 1 },
      animations: { zoom: true, pan: true, autoscale: true, intro: false },
    });
  } catch {
    // 旧 renderer 没有 applyConfig / 不认某个字段时,保留构造参数里的默认值。
  }
  // 价格轴/当前价线是运行时 feature,applyConfig 之后再显式打开一次。
  try { chart.renderer.set({ currentPriceLine: true }); } catch { /* 旧 renderer */ }
  const firstTime = data[0]?.time ?? Date.now();
  const guideIds: string[] = [];
  let currentGuides: readonly EquityGuide[] = options.guides ?? [];
  let latestAt = data[data.length - 1]!.time;
  let oldestAt = data[0]!.time;

  /*
   * 参考线是「用户画线」:引擎不在这里,只能走 hline。画完立刻锁定,否则用户
   * 一次误拖就会把「初始资金」拖到别的价格上,数字从此不可信。
   * 任何一步失败都吞掉 —— 画线是辅助信息,不该让整张曲线报错。
   */
  const applyGuides = (guides: readonly EquityGuide[]): void => {
    for (const id of guideIds.splice(0)) {
      try { chart.drawings.remove(id); } catch { /* 已经不在图上 */ }
    }
    for (const guide of guides) {
      if (!Number.isFinite(guide.price)) continue;
      try {
        /*
         * 不把标签画在图里：权益卡左下角是 Vela 的署名标记，低权益的参考线
         * 标签会和它叠在一起；参考值由卡片底部的事实条和（初始资金时的）图例
         * 负责，线本身只表达「相对这条线赚了还是亏了」。
         */
        const drawing = chart.drawings.add('hline', {
          anchors: [{ time: firstTime, price: guide.price }],
          style: { lineColor: guide.color, lineWidth: 1, lineStyle: guide.dashed === false ? 'solid' : 'dashed' },
        });
        if (drawing === null) continue;
        chart.drawings.update(drawing.id, { locked: true });
        guideIds.push(drawing.id);
      } catch { /* renderer 不支持用户画线时,标题行的图例仍在 */ }
    }
  };

  /*
   * 本地十字的横线跟着鼠标 y 走,不是曲线上的点。把本地横线关掉,用一条
   * hover hline 画在「当前 bar 的权益值」上;hline 的右对齐文本就是右侧价格。
   * 竖线仍由本地十字提供,时间 chip 不变。
   */
  const renderer = chart.renderer;
  let hoverLineId: string | undefined;
  let clearCrosshair = (): void => undefined;
  const dropHoverLine = (): void => {
    if (hoverLineId === undefined) return;
    try { chart.drawings.remove(hoverLineId); } catch { /* 已卸载 */ }
    hoverLineId = undefined;
  };
  try {
    renderer.set({ crosshairOverride: { horizontal: false } });
    if (typeof renderer.onCrosshairMove === 'function') {
      const unsubscribe = renderer.onCrosshairMove((event) => {
        if (event.time === null || event.ohlc === null) {
          dropHoverLine();
          return;
        }
        const price = event.ohlc.close;
        const anchors = [{ time: event.time, price }];
        const text = { value: format(price), size: 'small', hAlign: 'right', vAlign: 'bottom', place: 'end', color: '#4c8dff' } as const;
        if (hoverLineId === undefined) {
          const drawing = chart.drawings.add('hline', {
            anchors,
            style: { lineColor: '#4c8dff', lineWidth: 1, lineStyle: 'dashed' },
            text,
          });
          if (drawing !== null) {
            hoverLineId = drawing.id;
            try { chart.drawings.update(drawing.id, { locked: true }); } catch { /* 旧 renderer */ }
          }
        } else {
          try { chart.drawings.update(hoverLineId, { anchors, text }); } catch { /* 已卸载 */ }
        }
      });
      clearCrosshair = () => { unsubscribe(); dropHoverLine(); };
    }
  } catch { /* 旧 renderer 不支持 crosshairOverride 时保留本地横线 */ }

  applyGuides(currentGuides);
  /*
   * 首帧框住全部点。用户一旦拖/缩过，就把视口交还给他；在那之前每次换数据都
   * 重新框一遍，历史才不会因为首帧布局没完成而停在某个中间窗口。
   */
  let autoFit = true;
  const fitAll = (): void => {
    try { chart.setVisibleRangePreset('ALL'); } catch { /* 旧 renderer 没有这个入口 */ }
  };
  const userMoved = (): void => { autoFit = false; };
  container.addEventListener('wheel', userMoved, { passive: true });
  container.addEventListener('pointerdown', userMoved);
  fitAll();
  // ready 时容器可能还没最终布局；下一拍再框一次，首屏就该看到完整历史。
  const retryFit = setTimeout(() => { if (autoFit) fitAll(); }, 0);

  /*
   * 拖到最左缘求一页更早的点。Vela 没有 visible-range 事件，所以在拖拽/滚轮
   * 结束后读一次视口；页面用 `hasOlder` 和请求中的 ref 做去重。
   */
  let lastRequestAt = 0;
  let checkTimer: ReturnType<typeof setTimeout> | undefined;
  const checkStart = (): void => {
    if (autoFit) return;
    const view = chart.getVisibleRange();
    if (view === null) return;
    const span = view.to - view.from;
    if (span <= 0 || view.from > oldestAt + span * 0.12) return;
    const now = Date.now();
    if (now - lastRequestAt < 400) return;
    lastRequestAt = now;
    options.onReachStart?.();
  };
  const scheduleCheck = (): void => {
    if (checkTimer !== undefined) clearTimeout(checkTimer);
    checkTimer = setTimeout(() => { checkTimer = undefined; checkStart(); }, 0);
  };
  container.addEventListener('pointerup', scheduleCheck);
  container.addEventListener('wheel', scheduleCheck, { passive: true });

  return {
    async setPoints(points) {
      const next = equityBarsOf(points);
      // 少于两个点时保留上一帧:曲线突然消失比停在上一帧更像「坏了」。
      if (next.length < 2) return;
      const nextAt = next[next.length - 1]!.time;
      const oldest = next[0]!.time;
      const prepended = oldest < oldestAt;
      const view = chart.getVisibleRange();
      await chart.setMarket({ data: next });
      if (autoFit) {
        fitAll();
      } else if (prepended) {
        // 往左补了更早的点：时间轴不动，用户继续往左拖即可，别把视口拉回全局。
      } else if (view !== null) {
        /*
         * 跟随最新:只有视口原来就贴着右端时才平移。用户拖到中间/放大看某一段时
         * 不动他的视口;而「看全部」的视口在回填更早的点后重新框住全部。
         */
        const span = view.to - view.from;
        if (span > 0) {
          const slack = span * 0.02;
          const coversAll = view.from <= oldestAt + slack;
          const atLatest = view.to >= latestAt - slack;
          try {
            if (coversAll) fitAll();
            else if (atLatest && nextAt > latestAt) chart.setVisibleRange({ from: nextAt - span, to: nextAt });
          } catch { /* 旧 renderer 不支持显式视口时保持原状 */ }
        }
      }
      latestAt = nextAt;
      oldestAt = oldest;
    },
    setLocale(locale) { chart.setLocale(velaLocaleOf(locale)); },
    setTheme(theme) { try { chart.setTheme(theme); } catch { /* 旧 renderer 没有主题入口 */ } },
    setGuides(guides) { currentGuides = guides; applyGuides(guides); },
    fitToAll() { autoFit = true; fitAll(); },
    destroy: () => {
      clearTimeout(retryFit);
      if (checkTimer !== undefined) clearTimeout(checkTimer);
      container.removeEventListener('wheel', userMoved);
      container.removeEventListener('pointerdown', userMoved);
      container.removeEventListener('pointerup', scheduleCheck);
      container.removeEventListener('wheel', scheduleCheck);
      clearCrosshair();
      chart.destroy();
    },
  };
}
