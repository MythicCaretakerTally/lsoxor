// free signals: https://194-242-56-10.sslip.io/m/gh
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
    series: { venue: 'krx', family: 'stock', symbol, timeframe: timeframe ?? '1d', adjust: 'none' },
    ...rest,
  } as HistoryQuery;
}

/** 一段「주식시세정보」响应。 */
export function priceBody(
  rows: ReadonlyArray<{ basDt: string; mkp: string; hipr: string; lopr: string; clpr: string; trqu?: string }>,
): unknown {
  return {
    response: {
      header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' },
      body: {
        numOfRows: 100,
        pageNo: 1,
        totalCount: rows.length,
        items: {
          item: rows.map((row) => ({
            basDt: row.basDt,
            srtnCd: '005930',
            itmsNm: '삼성전자',
            mrktCtg: 'KOSPI',
            clpr: row.clpr,
            mkp: row.mkp,
            hipr: row.hipr,
            lopr: row.lopr,
            ...(row.trqu === undefined ? {} : { trqu: row.trqu }),
          })),
        },
      },
    },
  };
}
