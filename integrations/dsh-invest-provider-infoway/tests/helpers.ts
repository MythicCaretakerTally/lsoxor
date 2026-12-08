// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用例的公共夹具:假的出站面 + 上游信封构造器 + 不等待的客户端。
 *
 * 不触网:每个用例自己决定「URL → 响应」,`calls` 记下每次调用的形状,用来断言
 * **请求次数**与**参数**上的契约(比如「翻页要带 timestamp」「Key 只在请求头」)。
 */

import type { EgressPort } from 'dsh-invest';
import { createInfowayClient, type InfowayClient } from '../src/host/http.ts';

/** 一次出站请求的可读形状。 */
export interface RecordedCall {
  readonly url: string;
  readonly method: string;
  /** 请求头里有没有 apiKey(不记值,避免测试里出现秘密)。 */
  readonly hasKey: boolean;
  /** Key 有没有漏进 URL。 */
  readonly keyInUrl: boolean;
  /** POST 的 JSON body(已解析)。 */
  readonly body: Readonly<Record<string, unknown>> | undefined;
  /** URL 的 query。 */
  readonly query: URLSearchParams;
}

/** 一次响应。 */
export interface FakeResponse {
  readonly status: number;
  readonly body: unknown;
}

/** 记过账的出站面。 */
export interface RecordedPort extends EgressPort {
  readonly calls: RecordedCall[];
}

type RawInit = {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly binary?: true;
};

/**
 * 造一个假的出站面。
 * @param handler - 请求 → 响应;可以抛错模拟网络失败。
 * @returns 带 `calls` 的出站面。
 */
export function portOf(
  handler: (call: RecordedCall) => FakeResponse | Promise<FakeResponse>,
): RecordedPort {
  const calls: RecordedCall[] = [];
  const fetchJson = async (url: string, init?: RawInit) => {
    let body: Readonly<Record<string, unknown>> | undefined;
    if (typeof init?.body === 'string') {
      try {
        const parsed: unknown = JSON.parse(init.body);
        body = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
          ? parsed as Readonly<Record<string, unknown>>
          : undefined;
      } catch {
        body = undefined;
      }
    }
    const parsed = new URL(url);
    const call: RecordedCall = {
      url,
      method: init?.method ?? 'GET',
      hasKey: typeof init?.headers?.['apiKey'] === 'string' && init.headers['apiKey'] !== '',
      keyInUrl: parsed.searchParams.has('apiKey') || parsed.searchParams.has('apikey'),
      body,
      query: parsed.searchParams,
    };
    calls.push(call);
    const response = await handler(call);
    return { status: response.status, body: response.body };
  };
  return { calls, fetchJson };
}

/** 行情信封。 */
export function klineEnvelope(
  symbol: string,
  rows: readonly Readonly<Record<string, unknown>>[],
): FakeResponse {
  return { status: 200, body: { ret: 200, msg: 'success', traceId: 'test', data: [{ s: symbol, respList: rows }] } };
}

/** 空页信封。 */
export function emptyKlineEnvelope(symbol: string): FakeResponse {
  return { status: 200, body: { ret: 200, msg: 'success', traceId: 'test', data: [{ s: symbol, respList: [] }] } };
}

/** 产品列表信封。 */
export function symbolsEnvelope(rows: readonly Readonly<Record<string, unknown>>[]): FakeResponse {
  return { status: 200, body: { ret: 200, msg: 'success', traceId: 'test', data: rows } };
}

/** 盘口信封。 */
export function depthEnvelope(
  symbol: string,
  input: {
    readonly t?: number;
    readonly asks?: readonly (readonly string[])[];
    readonly bids?: readonly (readonly string[])[];
  } = {},
): FakeResponse {
  const asks = input.asks ?? [['100.1'], ['10']];
  const bids = input.bids ?? [['100.0'], ['20']];
  return {
    status: 200,
    body: {
      ret: 200,
      msg: 'success',
      traceId: 'test',
      data: [{ s: symbol, t: input.t ?? 1_795_202_433_602, a: asks, b: bids }],
    },
  };
}

/** 业务错误信封(HTTP 200 + ret)。 */
export function retEnvelope(ret: number, msg: string): FakeResponse {
  return { status: 200, body: { ret, msg, traceId: 'test', data: null } };
}

/** 一行 K 线(上游形状)。 */
export function barRow(
  t: number,
  values: {
    readonly o?: number;
    readonly h?: number;
    readonly l?: number;
    readonly c?: number;
    readonly v?: number | string | null;
    readonly vw?: number | string | null;
  } = {},
): Record<string, unknown> {
  const open = values.o ?? 10;
  const close = values.c ?? 10;
  const row: Record<string, unknown> = {
    t: String(t),
    o: String(open),
    h: String(values.h ?? Math.max(open, close)),
    l: String(values.l ?? Math.min(open, close)),
    c: String(close),
  };
  if (values.v !== null) row['v'] = String(values.v ?? 100);
  if (values.vw !== null) row['vw'] = String(values.vw ?? 1000);
  return row;
}

/** 不等待、不限速的客户端(用例里只用假端口,不需要真的等)。 */
export function quietClient(): InfowayClient {
  return createInfowayClient({ baseIntervalMs: 0, sleep: async () => {} });
}

/** 只给启动环境的凭据选项;`null` 表示「一条来源都没有」。 */
export function keyOptions(key: string | null = 'test-key'): {
  readonly environment: () => Record<string, string | undefined>;
} {
  return {
    environment: () => (key === null ? {} : { INFOWAY_API_KEY: key }),
  };
}
