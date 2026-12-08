// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 目录刷新时钟：基础周期 + 交易日收盘 + 确定性错峰 + 内容未变的阶梯放宽。
 *
 * 纯函数，不读状态。协调器把 slot 声明、上一代是否变化、当前时刻传进来，
 * 得到下一次 `next_refresh_at`。
 *
 * @module dsh-invest/host/catalog/clock
 */

import type { CatalogCadence, CatalogPeriod } from '../../shared/invest/catalog.ts';
import { resolutionMs } from '../../shared/market/time.ts';
import type { TimeframeInput } from '../../shared/invest/timeframe.ts';
import { nextDailyAt } from './daily.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
/** 内容长期未变时的绝对上限；provider 可以更小，不能更大。 */
const DEFAULT_MAX_GAP_MS = 30 * DAY;

/** 日 / 周 / 月更的错峰窗口。 */
const SPREAD_MS: Readonly<Record<CatalogPeriod, number>> = {
  day: 60 * MINUTE,
  week: 2 * HOUR,
  month: 6 * HOUR,
};

const INTERVAL_SPREAD_MS = 60 * MINUTE;

/** 周期的近似毫秒数；用于把「最小间隔」折算成周期数与上限。 */
const APPROX_MS: Readonly<Record<CatalogPeriod, number>> = {
  day: DAY,
  week: WEEK,
  month: 30 * DAY,
};

/** 一次时钟换算的输入。 */
export interface CatalogClockInput {
  readonly slotId: string;
  readonly cadence: CatalogCadence;
  readonly from: number;
  readonly unchangedStreak?: number;
  /** 基础刷新间隔下限。 */
  readonly minRefreshIntervalMs?: number;
  /** 两次刷新之间的绝对上限；缺省 30 天。 */
  readonly maxRefreshGapMs?: number;
}

/**
 * 连续未变的周期倍数。
 * @param streak - `unchanged_streak`。
 * @returns 1 / 2 / 7 / 30。
 */
export function refreshMultiplier(streak: number): number {
  if (streak <= 2) return 1;
  if (streak <= 6) return 2;
  if (streak <= 13) return 7;
  return 30;
}

/**
 * 从支持的最细周期推导基础周期。
 * @param timeframes - `history.caps.timeframes`；没有 history 切面时 undefined。
 * @returns 日 / 周 / 月。
 */
export function periodOfTimeframes(timeframes: readonly TimeframeInput[] | undefined): CatalogPeriod {
  if (timeframes === undefined || timeframes.length === 0) return 'day';
  const fixed = timeframes.flatMap((timeframe) => {
    const ms = resolutionMs(timeframe);
    return ms === undefined ? [] : [ms];
  });
  if (fixed.length === 0) return 'month';
  if (fixed.some((ms) => ms <= DAY)) return 'day';
  if (fixed.some((ms) => ms <= WEEK)) return 'week';
  return 'month';
}

/**
 * 一个 slot 的确定性错峰偏移。
 * @param slotId - slot id。
 * @param windowMs - 窗口毫秒数。
 * @returns `[0, windowMs)`。
 */
export function spreadOffset(slotId: string, windowMs: number): number {
  // FNV-1a 32 位；只要求跨进程稳定，不要求密码学质量。
  let hash = 0x811c9dc5;
  for (let index = 0; index < slotId.length; index += 1) {
    hash ^= slotId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % Math.max(1, Math.floor(windowMs));
}

function multiplierOf(input: CatalogClockInput, approxMs: number): number {
  const minGap = Math.max(0, Math.floor(input.minRefreshIntervalMs ?? 0));
  const floor = minGap > 0 ? Math.ceil(minGap / approxMs) : 1;
  return Math.max(floor, refreshMultiplier(input.unchangedStreak ?? 0));
}

function capGap(input: CatalogClockInput): number {
  const requested = input.maxRefreshGapMs;
  if (requested === undefined || !Number.isFinite(requested) || requested <= 0) return DEFAULT_MAX_GAP_MS;
  return Math.min(DEFAULT_MAX_GAP_MS, Math.floor(requested));
}

/**
 * 下一次刷新时刻。
 * @param input - slot、节奏、起点与未变次数。
 * @returns epoch 毫秒；`static` / `demand` 返回 undefined。
 */
export function nextRefreshAt(input: CatalogClockInput): number | undefined {
  const cadence = input.cadence;
  if (cadence.kind === 'static' || cadence.kind === 'demand') return undefined;
  const cap = capGap(input);

  if (cadence.kind === 'interval') {
    const base = Math.max(MINUTE, cadence.softTtlMs);
    const maxMultiplier = Math.max(1, Math.floor(cap / base));
    const multiplier = Math.min(maxMultiplier, multiplierOf(input, base));
    const offset = spreadOffset(input.slotId, INTERVAL_SPREAD_MS);
    return input.from + base * multiplier + offset;
  }

  const period = cadence.period ?? 'day';
  const approx = APPROX_MS[period];
  const maxMultiplier = Math.max(1, Math.floor(cap / approx));
  const multiplier = Math.min(maxMultiplier, multiplierOf(input, approx));
  const offset = spreadOffset(input.slotId, SPREAD_MS[period]);
  const periodsFrom = (count: number): number => {
    let at = input.from;
    for (let index = 0; index < count; index += 1) {
      at = nextDailyAt(cadence, at, period);
    }
    return at;
  };
  let at = periodsFrom(multiplier);
  // 周期数是按近似时长算的；按交易日展开后可能超过绝对上限，逐个减一。
  for (let count = multiplier - 1; at - input.from > cap && count >= 1; count -= 1) {
    at = periodsFrom(count);
  }
  return at + offset;
}
