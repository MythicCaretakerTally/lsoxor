// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的语法。
 *
 * ticker 是 `0x…` 市场地址 + `.` + 结果代币的 ERC-6909 token id：
 * `0x38d8ca35d8662b2c6c94199497d787c93aa34fee.1`。地址规范化成小写（链上地址
 * 不区分大小写，上游查询也接受小写），token id 去掉前导零，二者一起构成稳定身份。
 *
 * @module dsh-invest-provider-fortytwo/host/ticker
 */

import type { SymbolMatchContext } from 'dsh-invest';
import { TICKER_MAX_LENGTH, TICKER_PATTERN } from '../shared/descriptor.ts';

/** 一个结果代币标的。 */
export interface TickerParts {
  readonly market: string;
  readonly tokenId: string;
}

/**
 * 把任意写法折成规范 ticker 的两段。
 * @param raw - 图表 / 自选 / 上游来的 ticker。
 * @returns 小写地址与去前导零的 token id；形状不符时 undefined。
 */
export function parseTicker(raw: string): TickerParts | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (text === '' || text.length > TICKER_MAX_LENGTH) return undefined;
  if (!TICKER_PATTERN.test(text)) return undefined;
  const dot = text.lastIndexOf('.');
  const market = text.slice(0, dot).toLowerCase();
  const tokenId = text.slice(dot + 1).replace(/^0+(?=\d)/u, '');
  return { market, tokenId };
}

/** 拼回规范 ticker。 */
export function tickerOf(market: string, tokenId: string): string {
  return `${market.toLowerCase()}.${tokenId.replace(/^0+(?=\d)/u, '')}`;
}

/**
 * 纯谓词：这个字符串是不是本 venue 的 ticker。
 * @param symbol - 待判定的 ticker。
 * @param context - 可选的目录上下文；只认 prediction。
 * @returns 认得出时为 true。
 */
export function acceptsFortytwoTicker(symbol: string, context?: SymbolMatchContext): boolean {
  if (context?.type !== undefined && context.type.trim().toLowerCase() !== 'prediction') return false;
  return parseTicker(symbol) !== undefined;
}
