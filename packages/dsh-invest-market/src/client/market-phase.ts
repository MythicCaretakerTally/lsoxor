// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 是合法的交易状态吗（缓存里可能是旧形状）。 */
export function isMarketStatus(value: unknown): value is MarketStatus {
  return value === 'preopen' || value === 'auction' || value === 'trading'
    || value === 'break' || value === 'closed';
}

/**
 * A 股交易时段：把「现在」折成一个可显示的状态。
 *
 * 优先用 A 股指数场景（`market:a-share-indices`）自报的 `marketStatus`（它结合了当日行情时间，
 * 因而能认出节假日）；拿不到那份数据时按上海时钟的固定时段回落 —— 回落不能识别
 * 节假日，所以它只在「指数这份数据还没到」时兜底，并且不会把手里的数据标成实时。
 *
 * @module dsh-invest-market/client/market-phase
 */

import type { MarketStatus } from './market-data.ts';

/** 上海时钟里本插件关心的三件事。 */
export interface ShanghaiClock {
  /** `YYYY-MM-DD`。 */
  readonly date: string;
  /** `Mon` … `Sun`。 */
  readonly weekday: string;
  /** 当天的第几分钟（0–1439）。 */
  readonly minutes: number;
}

const SHANGHAI_CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  weekday: 'short',
});

/**
 * 取上海时钟。
 * @param now - epoch ms。
 * @returns 日期、星期与分钟数。
 */
export function shanghaiClock(now: number): ShanghaiClock {
  const parts = SHANGHAI_CLOCK.formatToParts(new Date(now));
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((one) => one.type === type)?.value ?? '';
  return {
    date: `${part('year')}-${part('month')}-${part('day')}`,
    weekday: part('weekday'),
    minutes: Number(part('hour')) * 60 + Number(part('minute')),
  };
}

/**
 * 没有 provider 自报状态时的回落：周末与 9:15–15:00 之外一律收市。
 *
 * 9:15–9:30 是集合竞价，11:30–13:00 是午间休市；回落认不出节假日。
 * @param now - epoch ms。
 * @returns 交易状态。
 */
export function fallbackPhase(now: number): MarketStatus {
  const clock = shanghaiClock(now);
  if (clock.weekday === 'Sat' || clock.weekday === 'Sun') return 'closed';
  const minutes = clock.minutes;
  if (minutes < 9 * 60 + 15) return 'closed';
  if (minutes < 9 * 60 + 30) return 'auction';
  if (minutes < 11 * 60 + 30) return 'trading';
  if (minutes < 13 * 60) return 'break';
  if (minutes < 15 * 60) return 'trading';
  return 'closed';
}

/**
 * 当前交易状态：有 provider 自报就用它，否则按上海时钟回落。
 * @param status - `market:a-share-indices` 场景的 `marketStatus`。
 * @param now - epoch ms。
 * @returns 交易状态。
 */
export function resolveMarketPhase(status: MarketStatus | undefined, now: number): MarketStatus {
  return status ?? fallbackPhase(now);
}

/**
 * 这个时段里行情是否还在动（集合竞价也算）。
 * @param phase - 交易状态。
 * @returns 在动时为 true。
 */
export function isLivePhase(phase: MarketStatus): boolean {
  return phase === 'trading' || phase === 'auction';
}

/**
 * 这个时段要不要在分区上标「非交易」。
 * @param phase - 交易状态。
 * @returns 未开盘 / 午间休市 / 已收盘时为 true。
 */
export function isQuietPhase(phase: MarketStatus): boolean {
  return !isLivePhase(phase);
}
