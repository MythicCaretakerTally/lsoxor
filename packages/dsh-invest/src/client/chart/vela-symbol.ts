/**
 * Vela 只回传字符串；结构化身份只在这里补一次。
 *
 * @module dsh-invest/client/chart/vela-symbol
 */

import type { ChartInstrument } from '../../shared/document.ts';
import { parseInstrumentRef } from '../../shared/invest/identity.ts';

/**
 * Vela 串 → 结构化标的。
 * @param symbol - `VENUE[:MARKET]:TICKER`。
 * @returns 结构化标的；写法不认识时 undefined。
 */
export function instrumentOfVelaSymbol(symbol: string): ChartInstrument | undefined {
  const parts = parseInstrumentRef(symbol);
  return parts === undefined
    ? undefined
    : {
      venue: parts.venue,
      ...(parts.market === undefined ? {} : { market: parts.market }),
      ticker: parts.ticker,
    };
}

/**
 * Vela 串 → 源侧 ticker。
 * @param symbol - Vela 串。
 * @param declared - 该项目声明的市场键。
 * @returns ticker；认不出时保留去掉首尾空白的原串。
 */
export function tickerOfVelaSymbol(symbol: string, declared?: readonly string[]): string {
  return (parseInstrumentRef(symbol, declared)?.ticker ?? symbol).trim();
}

/**
 * Vela 串 → 详情入口目标。
 * @param symbol - Vela 串。
 * @returns 结构化目标；认不出 venue 时只保留 ticker。
 */
export function detailTargetOfVelaSymbol(symbol: string): {
  readonly ticker: string;
  readonly venue?: string;
  readonly market?: string;
} {
  const text = symbol.trim();
  const parts = parseInstrumentRef(text);
  return parts === undefined
    ? { ticker: text }
    : {
      venue: parts.venue,
      ticker: parts.ticker,
      ...(parts.market === undefined ? {} : { market: parts.market }),
    };
}
