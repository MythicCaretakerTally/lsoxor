// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的语法:`<marketId>.<outcomeIndex>`,裸 market id 当第一个 outcome。
 *
 * 语法必须**可往返**:ticker 是唯一从图表/自选回到上游的身份,token id 不进
 * ticker(77 位十进制,既不可读也不稳定出现在界面上)。market id 是 Gamma 的
 * 数字 id;outcome 下标按 `clobTokenIds` 的数组顺序,与 `outcomes` 一一对应。
 *
 * @module dsh-invest-provider-polymarket/host/symbol
 */

import type { SymbolMatchContext } from 'dsh-invest';
import { TICKER_PATTERN } from '../shared/descriptor.ts';

/** ticker 拆出的两段。 */
export interface PolymarketTicker {
  /** Gamma 的数字 market id(字符串形式,去前导零后不变)。 */
  readonly marketId: string;
  /** `clobTokenIds` / `outcomes` 里的下标。 */
  readonly outcomeIndex: number;
}

/**
 * 解析一个 ticker。
 *
 * 大小写不敏感地接受(界面偶尔会把 ticker 大写),但只有数字写法有意义;
 * 尾随/前导空白先 trim。
 * @param raw - 图表或自选里的 ticker。
 * @returns 两段身份;形状不符时 undefined。
 */
export function parseTicker(raw: string): PolymarketTicker | undefined {
  const value = raw.trim();
  const match = TICKER_PATTERN.exec(value);
  if (match === null) return undefined;
  const marketId = match[1];
  if (marketId === undefined) return undefined;
  // 前导零会让 `007` 与 `7` 成为两个 ticker,却指向同一个市场 —— 只认规范写法。
  if (marketId.length > 1 && marketId.startsWith('0')) return undefined;
  const index = match[2];
  // 下标同样只认规范写法:`01` 与 `1` 指同一个 outcome,但只有 `1` 是 tickerOf 会写出的。
  if (index !== undefined && index.length > 1 && index.startsWith('0')) return undefined;
  const outcomeIndex = index === undefined ? 0 : Number(index);
  if (!Number.isInteger(outcomeIndex) || outcomeIndex < 0) return undefined;
  return { marketId, outcomeIndex };
}

/**
 * 身份 → ticker。
 * @param marketId - 数字 market id。
 * @param outcomeIndex - outcome 下标。
 * @returns 规范 ticker。
 */
export function tickerOf(marketId: string, outcomeIndex: number): string {
  return outcomeIndex === 0 ? marketId : `${marketId}.${outcomeIndex}`;
}

/**
 * 纯谓词:这个字符串是不是本 venue 的 ticker。
 *
 * 注册期会抽样调用,所以不打网络、不抛错。
 * @param symbol - 待判定的 ticker。
 * @returns 认得出时为 true。
 */
export function acceptsPolymarketTicker(symbol: string, context?: SymbolMatchContext): boolean {
  if (context?.type !== undefined && context.type.trim().toLowerCase() !== 'prediction') return false;
  return parseTicker(symbol) !== undefined;
}
