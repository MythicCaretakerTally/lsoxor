// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { EgressPort, HistoryQuery } from 'dsh-invest';

/** 一次出站调用（测试断言用）。 */
export interface FakeCall {
  readonly url: string;
  readonly headers?: Record<string, string>;
}

/** 可按 URL 断言的替身出站端口。 */
export interface FakePort extends EgressPort {
  readonly calls: FakeCall[];
}

/** 一次应答。 */
export interface Reply {
  readonly status: number;
  readonly body: unknown;
}

export function fakePort(respond: (url: string) => Reply | Promise<Reply>): FakePort {
  const calls: FakeCall[] = [];
  return {
    calls,
    async fetchJson(url, init) {
      calls.push({ url, ...(init?.headers === undefined ? {} : { headers: { ...init.headers } }) });
      return respond(url);
    },
  };
}

export const ADDRESS = '0x38d8ca35d8662b2c6c94199497d787c93aa34fee';
export const TICKER = `${ADDRESS}.2`;

export function queryOf(symbol: string = TICKER, extra: Partial<HistoryQuery> = {}): HistoryQuery {
  return {
    series: { venue: 'fortytwo', family: 'prediction', symbol, timeframe: '1d', adjust: 'none' },
    ...extra,
  } as HistoryQuery;
}

export const MARKET = {
  address: ADDRESS,
  question: '2026 World Cup Winner ?',
  status: 'live',
  endDate: '2026-07-19T19:00:00Z',
  volume: 67_952_813.55,
  totalMarketCap: 1_000_000,
  outcomes: [
    { index: 0, tokenId: '1', name: 'Algeria', price: 0.001168, payout: 0.28, volume: 100 },
    { index: 1, tokenId: '2', name: 'Argentina', price: 0.034692, payout: 0.26, volume: 200 },
    { index: 2, tokenId: '4', name: 'Australia', price: 0.001115, payout: 0.20, volume: 300 },
  ],
} as const;

export const OHLC_RESPONSE = {
  data: [
    { t: 1_780_963_200, o: 0.02, h: 0.03, l: 0.015, c: 0.025, v: 10 },
    { t: 1_780_876_800, o: 0.019, h: 0.021, l: 0.017, c: 0.02, v: 5 },
  ],
} as const;

export const PRICES_RESPONSE = [
  { tokenId: '2', price: 0.034692, updatedAt: '2026-12-14T08:00:00Z' },
  { tokenId: '4', price: 0.001115, updatedAt: '2026-12-14T08:00:00Z' },
] as const;
