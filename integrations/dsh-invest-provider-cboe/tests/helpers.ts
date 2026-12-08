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
export function queryOf(symbol: string, extra: Partial<HistoryQuery> = {}): HistoryQuery {
  return {
    series: { venue: 'cboe', family: 'stock', symbol, timeframe: '1d', adjust: 'none' },
    ...extra,
  } as HistoryQuery;
}
