// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Pine 批量执行的共享实现 —— host 半与 client 半都走这里,所以「怎么把
 * `IndicatorBar` 变成 pinets 的 K 线」「怎么把 `context.plots` 映射回契约」只有一份。
 *
 * pinets 的 `context.plots` 除了指标线还带 `__labels__` / `__lines__` 之类的绘图
 * 容器(键以 `__` 开头),它们不是数值序列,必须跳过。
 *
 * @module dsh-invest-pine/shared/run
 */

import type {
  IndicatorBar,
  IndicatorOutput,
  IndicatorPlot,
  IndicatorStrategyResult,
  IndicatorStrategyTrade,
  IndicatorWarning,
} from 'dsh-invest';

/** pinets 需要的 OHLCV 行(它自己的 `Kline`;比 `IndicatorBar` 多几个字段)。 */
interface PineBar {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteAssetVolume: number;
  numberOfTrades: number;
  takerBuyBaseAssetVolume: number;
  takerBuyQuoteAssetVolume: number;
  ignore: number;
}

/** 执行脚本的最小切面:真 `PineTS` 与用例替身都满足。 */
export interface PineRunner {
  run(
    script: string,
    inputs?: Record<string, unknown>,
  ): Promise<{ plots?: unknown; warnings?: unknown; strategy?: unknown }>;
}

/** 构造 runner。默认是真 pinets;测试可以换掉。可以异步(懒加载 peer)。 */
export type PineFactory = (bars: PineBar[]) => PineRunner | Promise<PineRunner>;

/** 一次批量运行的选项(与 `IndicatorEngine.run` 的 opts 兼容)。 */
export interface RunPineOptions {
  inputs?: Record<string, unknown>;
  signal?: AbortSignal;
  /**
   * 测试缝:替换 `PineTS` 构造。
   *
   * 不把 pinets 的产物形状摊进契约面 —— 这里只承诺「给我一个能 run 的东西」。
   */
  createPine?: PineFactory;
}

/** pinets 的 `plots` 条目(只声明用到的字段)。 */
interface PinePlotPoint {
  value?: number;
  options?: { color?: string };
}

interface PinePlotEntry {
  title?: string;
  options?: { color?: string };
  data?: PinePlotPoint[];
}

/**
 * 把契约 K 线映射成 pinets 的 K 线。
 *
 * `closeTime` 取「开盘时间 + 本序列的中位周期」:契约只有开盘时间,而 pinets 的
 * `time_close` 与按收盘时间切日的逻辑需要一个真实的收盘时刻。用中位周期而不是相邻
 * 下一根的开盘时间,是为了在周末、停牌这类空档里仍然给出这一根本来的周期。
 * @param bars - 契约 K 线(按时间升序)。
 * @returns pinets 的 K 线,与输入等长。
 */
function toPineBars(bars: readonly IndicatorBar[]): PineBar[] {
  const step = medianStep(bars);
  return bars.map((bar) => ({
    openTime: bar.time,
    closeTime: bar.time + step,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    // IndicatorBar.volume 可选;pinets 的 Kline 要求数字,缺失就是没有成交量。
    volume: bar.volume ?? 0,
    quoteAssetVolume: 0,
    numberOfTrades: 0,
    takerBuyBaseAssetVolume: 0,
    takerBuyQuoteAssetVolume: 0,
    ignore: 0,
  }));
}

/** 相邻 K 线间隔的中位数;不足两个间隔时按日线算。 */
function medianStep(bars: readonly IndicatorBar[]): number {
  const steps: number[] = [];
  for (let index = 1; index < bars.length; index += 1) {
    const step = (bars[index] as IndicatorBar).time - (bars[index - 1] as IndicatorBar).time;
    if (step > 0) steps.push(step);
  }
  if (steps.length === 0) return 86_400_000;
  steps.sort((left, right) => left - right);
  return steps[Math.floor(steps.length / 2)] as number;
}

/**
 * 造一个 `AbortError`。
 *
 * 不用 `DOMException`:host 侧(node)没有它,而两半共用这份实现。
 * @returns name 为 `AbortError` 的错误。
 */
function abortError(): Error {
  const error = new Error('Pine 运行已中止');
  error.name = 'AbortError';
  return error;
}

/**
 * 已中止就抛 `AbortError`。
 *
 * 放在 `run` 的入口**和**结束后:入口处拦掉排队中的调用,结束后拦掉「跑完才发现
 * 页面已经切走」的那一次(结果不再有人要)。
 * @param signal - 可选的中止信号。
 */
export function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) throw abortError();
}

/** 只接受有限的数字行号(字符串/NaN 都算没给)。 */
function toLineNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 取错误消息;非 Error 的抛出物退化成 `String(...)`。 */
function messageOf(error: unknown): string {
  if (
    typeof error === 'object'
    && error !== null
    && typeof (error as { message?: unknown }).message === 'string'
  ) {
    return (error as { message: string }).message;
  }
  return String(error);
}

/**
 * 从抛出的东西里找行号。
 *
 * 四来源按可靠性排序:结构化字段(`error.line`、`error.loc.line`)优先,然后才是
 * 消息里的 `line N` 与 pinets 转译器的 `at L:C` 后缀(它会给出
 * `Failed to transpile … at 3:6`)。都找不到就返回 undefined —— 不猜。
 * @param error - 抛出物。
 * @returns 行号,或 undefined。
 */
function lineOf(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null) {
    const record = error as { line?: unknown; loc?: { line?: unknown } };
    const direct = toLineNumber(record.line) ?? toLineNumber(record.loc?.line);
    if (direct !== undefined) return direct;
  }
  const message = messageOf(error);
  const named = /\bline[:\s]+(\d+)\b/i.exec(message);
  if (named !== null) return Number(named[1]);
  const transpiler = /\bat (\d+):\d+\s*$/.exec(message);
  return transpiler === null ? undefined : Number(transpiler[1]);
}

/** 把任意抛出物归一化成带 `line N:` 前缀的 Error。 */
function normalizeError(error: unknown): Error {
  const message = messageOf(error);
  const line = lineOf(error);
  if (line === undefined) return new Error(message, { cause: error });
  const prefix = `line ${line}:`;
  // 消息本身已经带前缀时不再叠一层(pinets 的运行期错误会自己写成 `line N: …`)。
  return new Error(
    message.startsWith(prefix) ? message : `${prefix} ${message}`,
    { cause: error },
  );
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** 已经带错误码的错误(如 `engine-missing`)原样往上走,不再裹成 `line N:`。 */
function isCodedError(error: unknown): boolean {
  return error instanceof Error && typeof (error as { code?: unknown }).code === 'string';
}

/**
 * 把 pinets 的 `plots` 映射成契约形状。
 *
 * `values` 与输入 bars 等长是**契约**:pinets 只返回它有值的点,而下游按 bar 下标
 * 画线。所以这里按 `barCount` 定长补齐/截断 —— 少一个点就让整条线错位一格。
 * pinets 在脚本引用未来值时给的是 NaN,统一成 `null`,让下游只面对一种「缺失」。
 * @param raw - `context.plots`(未经验证)。
 * @param barCount - 输入 bars 的根数(`values` 的目标长度)。
 * @returns 指标线数组。
 */
function mapPlots(raw: unknown, barCount: number): IndicatorPlot[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const plots: IndicatorPlot[] = [];
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    // 绘图容器(`__labels__` / `__lines__` / …)不是数值序列。
    if (key.startsWith('__')) continue;
    // pinets 版本漂移时条目可能不是对象:退化成一整条 null,而不是让整次运行失败。
    const entry = (typeof value === 'object' && value !== null ? value : {}) as PinePlotEntry;
    const data = Array.isArray(entry.data) ? entry.data : [];
    const color = entry.options?.color ?? data[0]?.options?.color;
    const values = Array.from({ length: barCount }, (_, index) => {
      const point = data[index];
      const value = point?.value;
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    });
    const title = entry.title ?? key;
    plots.push(color === undefined ? { title, values } : { title, color, values });
  }
  return plots;
}

/** pinets 的告警用 `bar`(0 基),契约用 `line`(1 基);优先保留显式的 `line`。 */
function warningLine(entry: { line?: unknown; bar?: unknown }): number | undefined {
  const line = toLineNumber(entry.line);
  if (line !== undefined) return line;
  const bar = toLineNumber(entry.bar);
  return bar === undefined ? undefined : bar + 1;
}

/**
 * 把 pinets 的运行时告警投影成契约形状。
 * @param raw - `context.warnings`(未经验证)。
 * @returns 告警数组;形状不对时是空数组。
 */
function mapWarnings(raw: unknown): IndicatorWarning[] {
  if (!Array.isArray(raw)) return [];
  const warnings: IndicatorWarning[] = [];
  for (const entry of raw) {
    if (
      typeof entry === 'object'
      && entry !== null
      && typeof (entry as { message?: unknown }).message === 'string'
    ) {
      const record = entry as { message: string; line?: unknown; bar?: unknown };
      const line = warningLine(record);
      warnings.push(line === undefined
        ? { message: record.message }
        : { message: record.message, line });
    }
  }
  return warnings;
}

/** 策略声明:顶格的 `strategy(` 语句。 */
const STRATEGY_DECLARATION = /(^|\n)[ \t]*strategy\s*\(/;

/**
 * 追加的净值线标题。
 *
 * 以 `__` 开头:`mapPlots` 本来就会跳过绘图容器,这条线因此不会混进指标线。
 */
const EQUITY_PLOT_TITLE = '__dsh_strategy_equity__';

/**
 * pinets 只把 `strategy.equity` 当标量暴露,要逐 K 线净值只能让脚本自己画出来。
 *
 * 追加在末尾:已有语句的行号不变,编译错误仍然指向原脚本的那一行。
 * @param script - 策略脚本原文。
 * @returns 末尾多一条 `plot(strategy.equity, …)` 的源码。
 */
function withEquityPlot(script: string): string {
  return `${script}\nplot(strategy.equity, "${EQUITY_PLOT_TITLE}")\n`;
}

/** 读一个必须是有限数的字段;缺失或类型不对就是引擎契约违约。 */
function finiteField(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`策略状态里的 ${field} 不是有限数(收到 ${JSON.stringify(value)})`);
  }
  return value;
}

/**
 * 从注入的净值线取逐 K 线净值。
 *
 * 用「末点等于引擎自己的 `strategy.equity`」来认领这条线:脚本自己也可能有一个
 * 同名前缀的 plot,靠数值对账比靠标题唯一更可靠。
 * @param plots - `context.plots`(未经验证)。
 * @param bars - 本次运行的 K 线。
 * @param finalEquity - 引擎报的期末净值。
 * @returns 与 bars 等长、按下标对齐的净值点。
 */
function equityOf(
  plots: unknown,
  bars: readonly IndicatorBar[],
  finalEquity: number,
): { time: number; value: number }[] {
  if (typeof plots === 'object' && plots !== null) {
    for (const [key, entry] of Object.entries(plots as Record<string, unknown>)) {
      if (!key.startsWith(EQUITY_PLOT_TITLE)) continue;
      const data = (entry as PinePlotEntry | null)?.data;
      if (!Array.isArray(data) || data.length !== bars.length) continue;
      const values: number[] = [];
      for (const point of data) {
        const value = point?.value;
        if (typeof value !== 'number' || !Number.isFinite(value)) break;
        values.push(value);
      }
      if (values.length !== bars.length) continue;
      const last = values[values.length - 1] as number;
      if (Math.abs(last - finalEquity) > Math.max(1, Math.abs(finalEquity)) * 1e-9) continue;
      return values.map((value, index) => ({ time: (bars[index] as IndicatorBar).time, value }));
    }
  }
  throw new Error(
    '策略脚本没有产出可用的逐 K 线净值(pinets 版本过旧或 plots 形状变了)',
  );
}

/** 把 pinets 的 `closedtrades` 投影成契约成交。 */
function tradesOf(raw: unknown): IndicatorStrategyTrade[] {
  if (!Array.isArray(raw)) {
    throw new Error('策略状态里的 closedtrades 不是数组');
  }
  return raw.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error(`策略状态里的 closedtrades[${index}] 不是对象`);
    }
    const trade = entry as Record<string, unknown>;
    const field = (name: string): number => finiteField(trade[name], `closedtrades[${index}].${name}`);
    return {
      entryTime: field('entry_time'),
      entryPrice: field('entry_price'),
      exitTime: field('exit_time'),
      exitPrice: field('exit_price'),
      size: field('size'),
      profit: field('profit'),
    };
  });
}

/**
 * 把策略状态投影成契约结果。
 * @param context - runner 的返回值(`plots` 与 `strategy` 都未经验证)。
 * @param bars - 本次运行的 K 线。
 * @returns 成交与逐 K 线净值。
 */
function projectStrategy(
  context: { plots?: unknown; strategy?: unknown },
  bars: readonly IndicatorBar[],
): IndicatorStrategyResult {
  if (typeof context.strategy !== 'object' || context.strategy === null) {
    throw new Error('脚本声明了 strategy(),但引擎没有返回策略状态(pinets 版本过旧?)');
  }
  const state = context.strategy as Record<string, unknown>;
  const maxDrawdownPct = state['max_drawdown_percent_value'];
  return {
    initialCapital: finiteField(state['initial_capital'], 'initial_capital'),
    trades: tradesOf(state['closedtrades']),
    equity: equityOf(context.plots, bars, finiteField(state['equity'], 'equity')),
    ...(typeof maxDrawdownPct === 'number' && Number.isFinite(maxDrawdownPct) && maxDrawdownPct >= 0
      ? { maxDrawdownPct }
      : {}),
  };
}

/**
 * pinets 缺失时的编码错误。
 *
 * `code` 是宿主动作层的错误码(`engine-missing` 已经在核心的错误码表里)——
 * 装了这个包却没装 peer,症状应该是一句「请安装 pinets」,而不是模块解析栈。
 * @param cause - 动态 import 的原始错误。
 * @returns 带 `code: 'engine-missing'` 的 Error。
 */
function engineMissingError(cause: unknown): Error {
  const error = new Error(
    '缺少 pinets:host 半需要它来执行 Pine 脚本(安装:pnpm add pinets)。',
    { cause },
  );
  (error as Error & { code?: string }).code = 'engine-missing';
  return error;
}

/**
 * 默认 runner:真的 pinets,且**懒加载**。
 *
 * 顶层 import 会让 host 半在 pinets peer 缺席时直接加载失败 —— 连 `apply` 都到不了,
 * 注册表里就不会有 `pine`。动态 import 把失败推迟到第一次真正运行脚本,并且能给出
 * 可识别的 `engine-missing`。
 * @param bars - pinets 的 K 线。
 * @returns 能 run 的 runner。
 */
async function defaultPine(bars: PineBar[]): Promise<PineRunner> {
  let pinets: typeof import('pinets');
  try {
    pinets = await import('pinets');
  } catch (error) {
    throw engineMissingError(error);
  }
  const pine = new pinets.PineTS(bars);
  return {
    run(script, inputs) {
      return pine.run(new pinets.Indicator(script, inputs));
    },
  };
}

/**
 * 用 pinets 跑一次 Pine 脚本。
 * @param script - Pine 源码。
 * @param bars - 契约 K 线(按时间升序)。
 * @param opts - 中止信号与测试缝。
 * @returns 契约产出。
 */
export async function runPine(
  script: string,
  bars: readonly IndicatorBar[],
  opts: RunPineOptions = {},
): Promise<IndicatorOutput> {
  assertNotAborted(opts.signal);
  const createPine = opts.createPine ?? defaultPine;
  const strategyScript = STRATEGY_DECLARATION.test(script);
  try {
    const runner = await createPine(toPineBars(bars));
    const context = await runner.run(
      strategyScript ? withEquityPlot(script) : script,
      opts.inputs,
    );
    assertNotAborted(opts.signal);
    const output: IndicatorOutput = {
      plots: mapPlots(context.plots, bars.length),
      warnings: mapWarnings(context.warnings),
    };
    if (strategyScript) output.strategy = projectStrategy(context, bars);
    return output;
  } catch (error) {
    // AbortError 是「用户/页面要求停」,不是脚本错误;不能裹成 `line N:`。
    // 带 code 的错误(engine-missing)同理:动作层靠 code 翻译,不能丢。
    if (isAbortError(error) || isCodedError(error)) throw error;
    throw normalizeError(error);
  }
}
