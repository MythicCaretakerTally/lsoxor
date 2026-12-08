// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情目标的归一化。
 *
 * 身份始终是 venue / market / ticker 三个字段；展示串只在 `detailSymbolOf`
 * 这一个出口生成。旧持久化数据缺 ticker 时由 persistence 拒绝。
 *
 * @module dsh-invest/client/instrument/target
 */

import { instrumentSymbolOf } from '../../shared/invest/identity.ts';
import type { DetailTarget, InstrumentDetailTarget } from './types.ts';

/** 两个详情目标是否是同一只标的（venue + market + ticker）。 */
export function sameDetailTarget(left: InstrumentDetailTarget, right: InstrumentDetailTarget): boolean {
  return left.venue === right.venue
    && left.market === right.market
    && left.ticker === right.ticker;
}

/**
 * 规范化身份字段。
 * @param target - 结构化目标。
 * @returns 去掉首尾空白的 venue / ticker / market。
 */
export function detailTargetOf(target: InstrumentDetailTarget): DetailTarget {
  const venue = target.venue?.trim() ?? '';
  const ticker = target.ticker.trim();
  const market = target.market?.trim();
  const { venue: _venue, ticker: _ticker, market: _market, ...rest } = target;
  return {
    ...rest,
    ticker,
    ...(venue === '' ? {} : { venue }),
    ...(market === undefined || market === '' ? {} : { market }),
  };
}

/**
 * 详情目标的展示/遥测串。
 *
 * 只给 data 属性与 `ui.instrument.*` 的串形属性用；页面内部一律读三个结构字段。
 * @param target - 详情目标。
 * @returns `VENUE[:MARKET]:TICKER`；没有 venue 时只返回 ticker。
 */
export function detailSymbolOf(target: InstrumentDetailTarget): string {
  const venue = target.venue?.trim() ?? '';
  const ticker = target.ticker.trim();
  if (venue === '') return ticker;
  return instrumentSymbolOf({
    venue,
    ticker,
    ...(target.market === undefined ? {} : { market: target.market }),
  });
}
