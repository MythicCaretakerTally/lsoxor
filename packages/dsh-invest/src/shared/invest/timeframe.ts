// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 周期翻译：契约层 `Timeframe` ⇄ Vela 写法。
 *
 * 契约字段同时接受 N+单位（`'1m'` / `'1h'` / `'1d'` / `'1w'` / `'3M'` / `'1y'`）与
 * Vela 写法（分钟数 `'60'`、`'D'` / `'W'` / `'M'` / `'Y'`、`'10s'`、`'5t'`），内部
 * 统一规范化为 N+单位；图表边界再把 N+单位翻译成 Vela 的原生写法。这份映射是唯一
 * 的翻译处；不维护固定允许清单，provider 在 manifest 里声明自己能供哪些周期。
 *
 * `'1m'` 与 `'1M'` 的大小写是刻意的：把它们归一化会让「一个月」和「一分钟」在某个
 * 忘记转换的地方互换（见 `shared/market/time.ts` 的注释）。
 *
 * @module dsh-invest/shared/invest/timeframe
 */

import {
  canonicalTimeframe,
  resolutionMs,
  type Timeframe as CanonicalTimeframe,
  type TimeframeInput,
} from '../market/time.ts';

/** 契约层周期。 */
export type Timeframe = CanonicalTimeframe;
export type { TimeframeInput };

const NAMED_VELA: Readonly<Record<string, string>> = Object.freeze({
  '1d': 'D',
  '1w': 'W',
  '1M': 'M',
});

/**
 * 契约层周期 → Vela 写法。
 * @param tf - 契约层周期（也接受 Vela 写法，会先规范化）。
 * @returns Vela 写法；认不出时 undefined。
 */
export function velaTimeframe(tf: string): string | undefined {
  const canonical = canonicalTimeframe(tf);
  if (canonical === undefined) return undefined;
  const named = NAMED_VELA[canonical];
  if (named !== undefined) return named;
  if (canonical.endsWith('M')) return canonical;
  const year = /^(\d+)y$/.exec(canonical);
  if (year !== null) return Number(year[1]) === 1 ? 'Y' : `${year[1]}Y`;
  const tick = /^(\d+)t$/.exec(canonical);
  if (tick !== null) return `${tick[1]}t`;
  const fixed = /^(\d+)([smhdw])$/.exec(canonical);
  if (fixed === null) return undefined;
  const count = Number(fixed[1]);
  const unit = fixed[2]!;
  if (unit === 's') return `${count}s`;
  if (unit === 'm') return String(count);
  if (unit === 'h') return String(count * 60);
  if (unit === 'd') return `${count}D`;
  if (unit === 'w') return `${count}W`;
  return undefined;
}

/**
 * Vela 写法 → 契约层周期。
 *
 * 裸数字按 Vela 约定是分钟；`D/W/M` 是日/周/月；`10s` / `5t` 也是 Vela 认的写法。
 * 返回值已是规范写法（`'60'` → `'1h'`）。
 * @param vela - Vela 的周期写法（大小写敏感）。
 * @returns 契约层周期；不认识时 undefined。
 */
export function timeframeOfVela(vela: string): Timeframe | undefined {
  // Vela 把年折成裸分钟数 `525600`；契约解析器也把这种数值折成 `1y`。
  return canonicalTimeframe(vela);
}

/**
 * Vela 周期的毫秒数；月按 30 天估算（只用于图表视窗/排序，不用于切桶）。
 * @param vela - Vela 写法。
 * @returns 毫秒；认不出或 tick 时 undefined。
 */
export function velaTimeframeMs(vela: string): number | undefined {
  const canonical = canonicalTimeframe(vela);
  if (canonical === undefined) return undefined;
  const fixed = resolutionMs(canonical);
  if (fixed !== undefined) return fixed;
  const month = /^(\d+)M$/.exec(canonical);
  if (month !== null) return Number(month[1]) * 30 * 86_400_000;
  const year = /^(\d+)y$/.exec(canonical);
  return year === null ? undefined : Number(year[1]) * 365 * 86_400_000;
}

/**
 * 本地聚合的**回退阶梯**（Vela 写法）。
 *
 * 它不是能力白名单：provider 能供哪些周期由 manifest 的 `caps.timeframes` 决定。
 * 这里只给 `shared-feed` 在「湖里没有请求的那条序列」时一组常见的更细候选；
 * 调用方还会把 venue 自己声明的周期并进来，所以 `3m` / `45m` 这类不在这里的写法
 * 也能被尝试。
 */
export const AGGREGATION_TIMEFRAMES: readonly string[] = Object.freeze([
  '1', '5', '15', '30', '60', '120', '240', '360', '480', '720', 'D', 'W', 'M',
]);
