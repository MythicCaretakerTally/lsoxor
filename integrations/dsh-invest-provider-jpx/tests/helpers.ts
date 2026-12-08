// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { EgressPort, HistoryQuery } from 'dsh-invest';

/** 一次出站调用（测试断言用）。 */
export interface FakeCall {
  readonly url: string;
  readonly headers?: Record<string, string>;
  readonly binary?: boolean;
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
  respond: (url: string) => { readonly status: number; readonly body?: unknown; readonly bytes?: Uint8Array },
): FakePort {
  const calls: FakeCall[] = [];
  return {
    calls,
    async fetchJson(url, init) {
      const result = respond(url);
      calls.push({
        url,
        ...(init?.headers === undefined ? {} : { headers: { ...init.headers } }),
        ...(init?.binary === true ? { binary: true } : {}),
      });
      return {
        status: result.status,
        body: result.body,
        ...(result.bytes === undefined ? {} : { bytes: result.bytes }),
      };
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
    series: { venue: 'jpx', family: 'stock', symbol, timeframe: timeframe ?? '1d', adjust: 'none' },
    ...rest,
  } as HistoryQuery;
}

/** J-Quants 的一段日线响应。 */
export function jquantsBody(rows: ReadonlyArray<{ date: string; o: number; h: number; l: number; c: number; v?: number }>, next?: string): unknown {
  return {
    data: rows.map((row) => ({
      Date: row.date,
      Code: '72030',
      O: row.o,
      H: row.h,
      L: row.l,
      C: row.c,
      ...(row.v === undefined ? {} : { Vo: row.v }),
    })),
    ...(next === undefined ? {} : { pagination_key: next }),
  };
}
