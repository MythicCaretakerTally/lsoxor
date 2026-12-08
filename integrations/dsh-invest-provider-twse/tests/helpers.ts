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
    series: { venue: 'twse', family: 'stock', symbol, timeframe: timeframe ?? '1d', adjust: 'none' },
    ...rest,
  } as HistoryQuery;
}

/**
 * 造一条官网「個股日成交資訊」的响应。
 * @param year - 公历年。
 * @param month - 月（1–12）。
 * @param days - 这个月里要有数据的日。
 * @returns 上游形状的 JSON。
 */
export function monthBody(year: number, month: number, days: readonly number[]): unknown {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return {
    stat: 'OK',
    date: `${year}${pad(month)}01`,
    title: '各日成交資訊',
    fields: ['日期', '成交股數', '成交金額', '開盤價', '最高價', '最低價', '收盤價', '漲跌價差', '成交筆數', '註記'],
    data: days.map((day) => [
      `${year - 1911}/${pad(month)}/${pad(day)}`,
      '1,000',
      '100,000',
      '100.00',
      '101.00',
      '99.00',
      '100.50',
      ' 0.50',
      '10',
      '',
    ]),
  };
}

/**
 * 从请求 URL 里读月份（`date=20261201`）。
 * @param url - 请求 URL。
 * @returns `yyyymm`。
 */
export function monthOfUrl(url: string): number {
  const date = new URL(url).searchParams.get('date') ?? '';
  return Number(date.slice(0, 6));
}
