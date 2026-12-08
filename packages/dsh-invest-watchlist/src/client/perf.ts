// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选表的更新耗时埋点。
 *
 * 行情刷新走 Grid 的 `viewport.updateRows()`,它是异步的:调用本身很快返回,实际的
 * 阻塞发生在之后的微任务链与浏览器样式更新里,同步计时看不到。所以这里把一次刷新
 * 拆成三段记:
 *
 *  · `callMs`      —— 同步写数据表 + 触发 updateRows() 的耗时(我们的代码)
 *  · `firstFrameMs`—— 到下一帧开始(浏览器开始消化这一轮 DOM 变更)
 *  · `settleMs`    —— 到下一个宏任务真正执行(主线程彻底空闲)
 *
 * 三者差得远,就说明时间花在了异步重排上而不是同步 JS;这是判断「是不是 Grid 的
 * 更新路径把一次刷新拆成几百个微任务」的直接证据。
 *
 * 生产只写 `performance.measure`(DevTools Performance 面板可见,零全局污染);
 * 打开 `globalThis.__DSH_INVEST_PERF__ = true` 时额外留一份最近样本,方便从 CDP 读。
 *
 * @module dsh-invest-watchlist/client/perf
 */

/** 一次刷新的样本。 */
export interface WatchlistPaintSample {
  readonly at: number;
  readonly branch: 'cells' | 'append' | 'delete' | 'rebuild';
  readonly rows: number;
  /** 同一时刻 DOM 里实际渲染的行数(与 rows 不一致就说明推的是空表)。 */
  readonly domRows: number;
  /** 同步段(写数据表 + 触发更新)的耗时。 */
  readonly callMs: number;
  /** 到下一帧开始的耗时。 */
  readonly firstFrameMs: number;
  /** 到主线程真正空闲的耗时。 */
  readonly settleMs: number;
}

/** 调试样本最多留多少条。 */
const MAX_SAMPLES = 200;

/** 调试样本的全局键。 */
const SAMPLE_KEY = '__dshInvestWatchlistPerf';

/** 调试开关的全局键。 */
const ENABLE_KEY = '__DSH_INVEST_PERF__';

/**
 * 记一条刷新样本。
 * @param sample - 三段计时。
 */
export function recordPaint(sample: Omit<WatchlistPaintSample, 'domRows'>): void {
  try {
    performance.measure('dsh-invest:watchlist-paint', {
      start: sample.at,
      duration: sample.settleMs,
    });
  } catch {
    /* 没有 Performance.measure 的老引擎:只丢诊断,不影响表格 */
  }
  const holder = globalThis as Record<string, unknown>;
  if (holder[ENABLE_KEY] !== true) return;
  const list = (holder[SAMPLE_KEY] as WatchlistPaintSample[] | undefined) ?? [];
  const domRows = typeof document === 'undefined'
    ? 0
    : document.querySelectorAll('tr[data-row-index]').length;
  list.push({ ...sample, domRows });
  if (list.length > MAX_SAMPLES) list.splice(0, list.length - MAX_SAMPLES);
  holder[SAMPLE_KEY] = list;
}

/**
 * 从刷新开始的时刻量到「主线程空闲」,然后记一条样本。
 *
 * rAF 在前、宏任务在后:如果一轮更新在主线程上又拖了很久,这个宏任务会被顺延,
 * `settleMs` 因此能超过 `firstFrameMs` 一个数量级 —— 那正是要看的信号。
 * @param details - 分支名与行数。
 * @param at - 刷新开始的 `performance.now()`。
 * @param callMs - 同步段耗时。
 */
export function settlePaint(
  details: Pick<WatchlistPaintSample, 'branch' | 'rows'>,
  at: number,
  callMs: number,
): void {
  const finish = (firstFrameMs: number): void => {
    setTimeout(() => {
      recordPaint({ at, callMs, firstFrameMs, settleMs: performance.now() - at, ...details });
    }, 0);
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => finish(performance.now() - at));
    return;
  }
  finish(callMs);
}
