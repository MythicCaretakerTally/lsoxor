// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 会话面板 hover 的小 K 线：选周期与窗口的纯逻辑。
 *
 * 有交易时段的场所看最近一场的日内分时；连续市场看最近 24 小时；分钟线缺失或
 * 太粗时退回最近 60 根该场所最细的 K 线。这里只做判断，不读网络、不碰 Vela。
 *
 * @module dsh-invest/client/quote-chart-plan
 */

import type { VenueClock } from '../shared/venue-clock.ts';
import { timeframeMsOf } from '../shared/timeframe.ts';
import { sessionAt } from '../shared/venue-session.ts';

/** hover 图的取数窗口。 */
export interface QuoteChartPlan {
  /** 会话内分时 / 连续市场最近 24 小时 / 粗周期退回最近 60 根。 */
  readonly mode: 'intraday' | 'window' | 'recent';
  /** Vela 周期写法；取自 venue 的周期声明。 */
  readonly timeframe: string;
  /** 分时画成面积线，其余画 K 线。 */
  readonly priceStyle: 'line' | 'candles';
  readonly from?: number;
  readonly to?: number;
  readonly limit: number;
  /** 有交易时段的场所时钟；连续市场为 undefined。 */
  readonly clock?: VenueClock;
}

/** 选窗口的入参。 */
export interface QuoteChartPlanInput {
  readonly timeframes?: readonly string[];
  readonly clock?: VenueClock;
  readonly now: number;
}

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const RECENT_BARS = 60;

/** venue 最细的一档；声明为空/认不出时用 1 分钟。 */
function finestTimeframe(timeframes: readonly string[] | undefined): string {
  if (timeframes === undefined) return '1';
  let best: { readonly id: string; readonly ms: number } | undefined;
  for (const id of timeframes) {
    const ms = timeframeMsOf(id);
    if (ms === undefined || ms <= 0) continue;
    if (best === undefined || ms < best.ms) best = { id, ms };
  }
  return best?.id ?? '1';
}

/**
 * 选一个 hover 图的窗口。
 * @param input - venue 的周期/时钟声明与当前时刻。
 * @returns 取数窗口；时间边界按当前时刻或最近一场交易时段算。
 */
export function quoteChartPlanOf(input: QuoteChartPlanInput): QuoteChartPlan {
  const timeframe = finestTimeframe(input.timeframes);
  const barMs = timeframeMsOf(timeframe) ?? HOUR_MS;
  const clock = input.clock;
  const session = clock === undefined ? undefined : sessionAt(clock, input.now);
  if (session !== undefined && barMs <= HOUR_MS) {
    return {
      mode: 'intraday',
      timeframe,
      priceStyle: 'line',
      from: session.start,
      to: Math.min(input.now, session.end),
      limit: Math.max(2, Math.ceil((session.end - session.start) / barMs) + 2),
      ...(clock === undefined ? {} : { clock }),
    };
  }
  if (session === undefined && barMs <= HOUR_MS) {
    return {
      mode: 'window',
      timeframe,
      priceStyle: 'candles',
      from: input.now - DAY_MS,
      to: input.now,
      limit: Math.max(2, Math.ceil(DAY_MS / barMs)),
      ...(clock === undefined ? {} : { clock }),
    };
  }
  return {
    mode: 'recent',
    timeframe,
    priceStyle: 'candles',
    from: input.now - RECENT_BARS * barMs,
    to: input.now,
    limit: RECENT_BARS,
    ...(clock === undefined ? {} : { clock }),
  };
}
