// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 时间轴 —— 频率与**知识时间**语义(契约层)。
 *
 * ## 两个独立的维度,不许混
 *
 * 1. **频率**:逐笔 → 快照 → 分钟 → 日/周/月 → 事件;
 * 2. **时间语义**:事件时间(事情何时发生)与**知识时间**(我们何时知道)。
 *
 * 第 2 条是投资领域最容易被跳过、也最贵的一条:复权因子会被追溯修订、财报会被更正、
 * 退市标的会从行情源里消失、指数成分会事后调整。只用事件时间存储的历史数据,
 * **回测必然偷看未来**。
 *
 * 本模块把"以什么时点为准"做成一个**必填参数**({@link AsOf}),而不是一个全局开关 ——
 * 全局开关的表现是"忘了传就默认读最新",而那个默认值在回测里恰好是最坏的一个。
 *
 * @module dsh-invest/shared/market/time
 */

declare const EPOCH_MS: unique symbol;

/**
 * UTC 毫秒时间戳。
 *
 * 全库**只存 UTC**,市场时区只用于日历解析与展示(见 `Venue.timeZone`)。
 * 存本地时间会让"夏令时切换那天的第 25 小时"变成一类无法修复的历史数据。
 */
export type EpochMs = number & { readonly [EPOCH_MS]: true };

/**
 * 构造 `EpochMs`。
 *
 * 校验有限性并向下取整到毫秒。拒绝 `NaN` / `Infinity` 是因为它们会静默污染
 * 后续所有比较(`NaN` 参与的区间判断恒为 false),表现是"数据莫名其妙筛不出来"。
 * @param value - 毫秒时间戳。
 * @returns 带上标记的时间戳。
 */
export function epochMs(value: number): EpochMs {
  if (!Number.isFinite(value)) throw new TypeError('epochMs: 必须是有限数');
  return Math.trunc(value) as EpochMs;
}

/**
 * 周期。
 *
 * 内部写法用**人类约定**的 `N+单位`：`1m` = 一分钟、`1M` = 一个月、`1h` = 一小时。
 * 大小写敏感是刻意的：把 `1m` 与 `1M` 归一化会让「一个月」和「一分钟」在某个忘记
 * 转换的地方互换。
 *
 * 这里**没有固定允许清单**。周期能细到多少、能供哪些档位，由 provider 在 manifest
 * 的 `caps.timeframes` 里声明。契约字段同时接受本模块的 N+单位（`1m` / `1h` /
 * `1y` / `1M` / …）与 Vela 写法（`1` / `5` / `60` / `D` / `Y`），内部统一规范化为
 * N+单位；`s`（秒）、`y`（年）与 `t`（tick）同样在语法里。
 */
export type Timeframe = `${number}${'s' | 'm' | 'h' | 'd' | 'w' | 'M' | 'y'}` | `${number}t`;

/**
 * Vela 的周期写法（裸分钟、单字母 D/W/M/Y、N+单位）。它是契约的超集里
 * 被接受的一种输入形式，不是内部规范化形式。
 */
export type VelaTimeframe =
  | `${number}`
  | `${number}${'s' | 'S' | 'm' | 'M' | 'h' | 'H' | 'd' | 'D' | 'w' | 'W' | 'y' | 'Y' | 't' | 'T'}`
  | 's' | 'h' | 'd' | 'w' | 'm' | 'y' | 't' | 'S' | 'H' | 'D' | 'W' | 'M' | 'Y' | 'T' | 'tick';

/** 契约字段接受的写法：规范 N+单位，或 Vela 写法。 */
export type TimeframeInput = Timeframe | VelaTimeframe;

/** 契约层的频率别名。 */
export type Resolution = Timeframe;

const UNIT_SECONDS: Readonly<Record<string, number>> = Object.freeze({
  s: 1,
  m: 60,
  h: 3_600,
  d: 86_400,
  w: 604_800,
});

const NAMED_TIMEFRAME: Readonly<Record<string, string>> = Object.freeze({
  S: '1s',
  H: '1h',
  D: '1d',
  W: '1w',
  M: '1M',
  Y: '1y',
  s: '1s',
  h: '1h',
  d: '1d',
  w: '1w',
  m: '1M',
  y: '1y',
});

const FIXED_TIMEFRAME = /^(\d+)\s*([smhdwMyYDSHW])$/;
const TICK_TIMEFRAME = /^(\d*)\s*t$/i;
const BARE_MINUTES = /^\d+$/;

/**
 * 规范化一个周期。
 *
 * 接受契约层的 `N+单位`、Vela 的裸分钟 / `D` / `W` / `M`，以及 `tick` 这个旧别名。
 * 固定时长（s/m/h/d/w）折成**能整除的最粗单位**（`60m` → `1h`、`24h` → `1d`、
 * `7d` → `1w`）；月只作为日历单位，不折成天。认不出或不是正整数时返回 `undefined`。
 * @param value - 待规范化的周期。
 * @returns 规范周期；不合法时 `undefined`。
 */
export function canonicalTimeframe(value: unknown): Timeframe | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text === '') return undefined;
  if (text === 'tick') return '1t';
  const named = NAMED_TIMEFRAME[text];
  if (named !== undefined) return named as Timeframe;

  if (BARE_MINUTES.test(text)) {
    const count = Number(text);
    // Vela 把年折成裸分钟数；它和 `Y` 是同一个周期，不能读成 365 天。
    if (Number.isSafeInteger(count) && count > 0 && count % 525_600 === 0) {
      return `${count / 525_600}y` as Timeframe;
    }
    return canonicalFixedSeconds(count * 60, 'm');
  }

  const tick = TICK_TIMEFRAME.exec(text);
  if (tick !== null) {
    const count = tick[1] === '' ? 1 : Number(tick[1]);
    return Number.isSafeInteger(count) && count > 0 ? `${count}t` as Timeframe : undefined;
  }

  const match = FIXED_TIMEFRAME.exec(text);
  if (match === null) return undefined;
  const count = Number(match[1]);
  const rawUnit = match[2]!;
  const unit = rawUnit === 'M' ? 'M' : rawUnit.toLowerCase();
  if (!Number.isSafeInteger(count) || count <= 0) return undefined;
  if (unit === 'M') return `${count}M` as Timeframe;
  if (unit === 'y') return `${count}y` as Timeframe;
  const seconds = count * UNIT_SECONDS[unit.toLowerCase()]!;
  return canonicalFixedSeconds(seconds, unit.toLowerCase());
}

/** 固定时长 → 最粗的整单位写法。 */
function canonicalFixedSeconds(seconds: number, fallbackUnit: string): Timeframe | undefined {
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return undefined;
  if (seconds % UNIT_SECONDS['w']! === 0) return `${seconds / UNIT_SECONDS['w']!}w` as Timeframe;
  if (seconds % UNIT_SECONDS['d']! === 0) return `${seconds / UNIT_SECONDS['d']!}d` as Timeframe;
  if (seconds % UNIT_SECONDS['h']! === 0) return `${seconds / UNIT_SECONDS['h']!}h` as Timeframe;
  if (seconds % UNIT_SECONDS['m']! === 0) return `${seconds / UNIT_SECONDS['m']!}m` as Timeframe;
  if (fallbackUnit === 's') return `${seconds}s` as Timeframe;
  return `${seconds}s` as Timeframe;
}

/**
 * 判断一个值是不是能解析的周期。
 * @param value - 待判定的值。
 * @returns 能规范化为周期时为 true。
 */
export function isTimeframe(value: unknown): value is Timeframe {
  return canonicalTimeframe(value) !== undefined;
}

/**
 * 频率是否已经是规范写法。
 * @param value - 待判定的值。
 * @returns 规范时 true（`60m` 不算，`1h` 才算）。
 */
export function isCanonicalTimeframe(value: unknown): value is Timeframe {
  return typeof value === 'string' && canonicalTimeframe(value) === value;
}

/** 旧名字的别名：判断一个值是不是能解析的周期。 */
export function isResolution(value: unknown): value is Resolution {
  return isTimeframe(value);
}

/**
 * 固定时长周期对应的毫秒数。
 *
 * **月/年与 tick 刻意不在这里**：它们的时长取决于具体日历（28-31 天、闰年、交易所
 * 临时休市），给一个近似值会让「用毫秒数切时间窗」的代码在边界悄悄偏移一格；tick
 * 的时长由成交决定。需要它们时走日历或 provider，而不是乘法。
 * @param resolution - 周期。
 * @returns 毫秒数；没有固定时长时 `undefined`。
 */
export function resolutionMs(resolution: TimeframeInput): number | undefined {
  const canonical = canonicalTimeframe(resolution);
  if (canonical === undefined) return undefined;
  if (canonical.endsWith('M') || canonical.endsWith('y') || canonical.endsWith('t')) return undefined;
  const match = /^(\d+)([smhdw])$/.exec(canonical);
  if (match === null) return undefined;
  return Number(match[1]) * UNIT_SECONDS[match[2]!]! * 1_000;
}

/**
 * 周期的排序权重（毫秒）。月按 30 天、年按 365 天估算（只用于排序，不用于切桶）；
 * tick 排在最后。
 * @param resolution - 周期。
 * @returns 排序权重。
 */
export function timeframeOrderMs(resolution: TimeframeInput): number {
  const fixed = resolutionMs(resolution);
  if (fixed !== undefined) return fixed;
  const canonical = canonicalTimeframe(resolution);
  if (canonical === undefined) return Number.MAX_SAFE_INTEGER;
  if (canonical.endsWith('t')) return Number.MAX_SAFE_INTEGER;
  const month = /^(\d+)M$/.exec(canonical);
  if (month !== null) return Number(month[1]) * 30 * UNIT_SECONDS['d']! * 1_000;
  const year = /^(\d+)y$/.exec(canonical);
  return year === null ? Number.MAX_SAFE_INTEGER : Number(year[1]) * 365 * UNIT_SECONDS['d']! * 1_000;
}

/**
 * 两个周期的稳定顺序：先按时长，再按字符串（同长的不同写法不会漂）。
 * @param left - 左侧周期。
 * @param right - 右侧周期。
 * @returns 负数 / 0 / 正数。
 */
export function compareTimeframes(left: TimeframeInput, right: TimeframeInput): number {
  const l = canonicalTimeframe(left) ?? left;
  const r = canonicalTimeframe(right) ?? right;
  return timeframeOrderMs(l) - timeframeOrderMs(r) || (l < r ? -1 : l > r ? 1 : 0);
}

/**
 * 读取的时间基准。
 *
 * 每一次读取都必须显式给出它 —— 见文件头。两种取值的取舍写在这里:
 * - `latest`:盯盘用。它**不是**默认值,只是两种选择里的一种;
 * - `at(t)`:复盘与回测用。"截至 t 我知道什么"。
 */
export type AsOf =
  | { readonly kind: 'latest' }
  | { readonly kind: 'at'; readonly t: EpochMs };

/** 读最新。冻结成常量,避免调用方各自造一个同形对象(浅比较就会失效)。 */
export const LATEST: AsOf = Object.freeze({ kind: 'latest' });

/**
 * 构造"截至某时刻"的时间基准。
 * @param t - 知识时间上界。
 * @returns 冻结的 `AsOf`。
 */
export function asOfAt(t: EpochMs): AsOf {
  return Object.freeze({ kind: 'at', t });
}

/**
 * 把 `AsOf` 序列化成稳定的缓存键片段。
 *
 * 缓存键**必须**含它:不含 as-of 的缓存会让一次回测拿到另一代数据 ——
 * 这是最隐蔽的一类错误,因为它只在数据被修订之后才显形。
 * @param asOf - 时间基准。
 * @returns 稳定字符串。
 */
export function asOfKey(asOf: AsOf): string {
  return asOf.kind === 'latest' ? 'latest' : `at:${asOf.t}`;
}
