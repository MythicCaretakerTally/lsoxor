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

/**
 * 造一个替身端口。
 * @param respond - 按 URL 给出状态与响应体。
 * @returns 记录调用的 `EgressPort`。
 */
export function fakePort(
  respond: (url: string) => { readonly status: number; readonly body: unknown },
): FakePort {
  const calls: FakeCall[] = [];
  return {
    calls,
    async fetchJson(url, init) {
      calls.push({ url, ...(init?.headers === undefined ? {} : { headers: { ...init.headers } }) });
      return respond(url);
    },
  };
}

/**
 * 造一份 history 查询。
 * @param symbol - 标的。
 * @param extra - 覆盖窗口 / 周期等。
 * @returns `HistoryQuery`。
 */
export function queryOf(
  symbol: string,
  extra: Partial<HistoryQuery> & { readonly timeframe?: string } = {},
): HistoryQuery {
  const { timeframe, ...rest } = extra;
  return {
    series: { venue: 'nse', family: 'stock', symbol, timeframe: timeframe ?? '1d', adjust: 'none' },
    ...rest,
  } as HistoryQuery;
}

/**
 * 从请求 URL 里读 `DDMMYYYY`。
 * @param url - 请求 URL。
 * @returns 例如 `20261211`。
 */
export function dayOfUrl(url: string): string {
  return /sec_bhavdata_full_(\d{8})\.csv$/u.exec(url)?.[1] ?? '';
}

/** 一个交易日的全市场文件（只放测试用到的几只）。 */
export function bhavcopyOf(date: string, close: number): string {
  const day = `${date.slice(0, 2)}-Dec-${date.slice(4)}`;
  return [
    'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER',
    `INFY, EQ, ${day}, 100.00, 101.00, 103.00, 99.00, ${close.toFixed(2)}, ${close.toFixed(2)}, 101.50, 1000, 10.00, 10, 500, 50.00`,
    `RELIANCE, EQ, ${day}, 200.00, 201.00, 204.00, 199.00, 202.50, 202.50, 202.00, 2000, 20.00, 20, 900, 45.00`,
  ].join('\n');
}
