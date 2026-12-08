// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Hyperliquid 的 WebSocket 推送描述。
 *
 * 频道怎么拼、帧怎么读属于交易所知识；核心只保留 Hub 的 ConnectionDriver。
 *
 * @module dsh-invest-provider-ccxt/host/channels
 */

import type { FeedBar } from 'dsh-invest';

/** Hyperliquid 自己的频道描述。 */
export interface HyperliquidStream {
  readonly id: string;
  url(query: { readonly ticker: string; readonly timeframe: string }): string | undefined;
  subscribe(query: { readonly ticker: string; readonly timeframe: string }): unknown;
  parse(payload: unknown): StreamBar[];
}

/** 上游帧解析结果(与核心 `StreamBar` 同形)。 */
export interface StreamBar {
  readonly bar: FeedBar;
  readonly closed?: boolean;
}

/** Vela 周期 → Hyperliquid interval。 */
const HYPERLIQUID_INTERVALS: Record<string, string> = {
  '1': '1m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1h',
  '240': '4h',
  D: '1d',
  W: '1w',
  M: '1M',
};

/** 一个对象;不是对象时 undefined。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 有限数;字符串数字也认。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** Hyperliquid 的 coin 是 base 资产:`BTC/USDC:USDC` → `BTC`。 */
export function coinOf(ticker: string): string {
  return ticker.trim().toUpperCase().split('/')[0]!.split(':')[0]!;
}

/**
 * 读 Hyperliquid 的 candle 帧。
 *
 * 它不提供「已收盘」标志;调用方按「出现更晚的一根」判断上一根已收盘。
 */
export function parseHyperliquidFrame(payload: unknown): StreamBar[] {
  const outer = recordOf(payload);
  if (outer === undefined) return [];
  const data = recordOf(outer['data']);
  if (data === undefined) return [];
  const time = numberOf(data['t']);
  const open = numberOf(data['o']);
  const high = numberOf(data['h']);
  const low = numberOf(data['l']);
  const close = numberOf(data['c']);
  if (time === undefined || open === undefined || high === undefined || low === undefined || close === undefined) {
    return [];
  }
  const volume = numberOf(data['v']);
  return [{
    bar: { time, open, high, low, close, ...(volume === undefined ? {} : { volume }) },
  }];
}

/** Hyperliquid 的推送描述。 */
export function hyperliquidStream(): HyperliquidStream {
  return {
    id: 'hyperliquid',
    url() {
      return 'wss://api.hyperliquid.xyz/ws';
    },
    subscribe(query) {
      const interval = HYPERLIQUID_INTERVALS[query.timeframe];
      if (interval === undefined) return undefined;
      return {
        method: 'subscribe',
        subscription: { type: 'candle', coin: coinOf(query.ticker), interval },
      };
    },
    parse: parseHyperliquidFrame,
  };
}
