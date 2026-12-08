// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的语法。
 *
 * ticker 就是上游的 market ticker 原文（`KXBTCD-26NOV2817-T58999.99`）：它是
 * Kalshi 的稳定身份，也是用户会在图表里写的那一串。**不**用 event ticker，
 * 因为一个 event 下几十个合约（不同行权价 / 不同 outcome）必须能分别画图。
 *
 * 三条规则：
 *  · 大小写不敏感地接受，但产出**大写规范写法**（上游只认大写）；
 *  · 允许小数点（行权价写进 ticker）；不允许空白、冒号与斜杠；
 *  · 纯函数、不联网 —— 注册期会被抽样调用。
 *
 * @module dsh-invest-provider-kalshi/host/ticker
 */

import type { SymbolMatchContext } from 'dsh-invest';
import { TICKER_MAX_LENGTH, TICKER_PATTERN } from '../shared/descriptor.ts';

/**
 * 把任意写法折成规范 ticker。
 * @param raw - 图表 / 自选 / 上游来的 ticker。
 * @returns 大写、去空白的 ticker；形状不符时 undefined。
 */
export function parseTicker(raw: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const ticker = raw.trim().toUpperCase();
  if (ticker === '' || ticker.length > TICKER_MAX_LENGTH) return undefined;
  return TICKER_PATTERN.test(ticker) ? ticker : undefined;
}

/**
 * 纯谓词：这个字符串是不是本 venue 的 ticker。
 *
 * `symbols.matches` 用它推导 `accepts`；抛错按 false，所以这里自己也不抛。
 * @param symbol - 待判定的 ticker。
 * @returns 认得出时为 true。
 */
export function acceptsKalshiTicker(symbol: string, context?: SymbolMatchContext): boolean {
  if (context?.type !== undefined && context.type.trim().toLowerCase() !== 'prediction') return false;
  return parseTicker(symbol) !== undefined;
}

/**
 * 从 market 的 `event_ticker` 推 series ticker。
 *
 * Kalshi 没有在 market 详情里给 series 字段；`event_ticker` 的第一段就是
 * series（`KXBTCD-26NOV2817` → `KXBTCD`）。ticker 与 event ticker 的第一段
 * 相同，所以 `event_ticker` 缺席时用 ticker 兜底。
 * @param eventTicker - 上游的 `event_ticker`（可缺席）。
 * @param ticker - 上游的 market ticker（兜底用）。
 * @returns series ticker；两段都取不出时 undefined。
 */
export function seriesOf(eventTicker: string | undefined, ticker: string): string | undefined {
  const source = typeof eventTicker === 'string' && eventTicker.trim() !== '' ? eventTicker : ticker;
  const head = source.split('-')[0];
  if (head === undefined) return undefined;
  const series = head.trim().toUpperCase();
  return series === '' ? undefined : series;
}
