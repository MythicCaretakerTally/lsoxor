// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用例的公共夹具：假的出站面 + 上游表格的构造器。
 *
 * 不触网：每个用例自己决定「接口名 → 响应」，`calls` 记下每次调用的接口名与参数，
 * 用来断言**请求次数**与**参数**上的契约（比如「前复权只查一次锚」）。
 */

import type { EgressPort } from 'dsh-invest';

/** 一次出站请求的可读形状（body 已解析）。 */
export interface RecordedCall {
  readonly url: string;
  readonly method: string;
  /** 请求 body 里的 `api_name`。 */
  readonly api: string;
  /** 请求 body 里的 `params`。 */
  readonly params: Readonly<Record<string, unknown>>;
  /** 请求 body 里的 `fields`（逗号分隔的原文）。 */
  readonly fields: string | undefined;
  /** 请求 body 里有没有 `token`（不记值，避免测试里出现秘密）。 */
  readonly hasToken: boolean;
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

/**
 * 造一个假的出站面。
 * @param handler - 请求 → 响应；可以抛错模拟网络失败。
 * @returns 带 `calls` 的出站面。
 */
export function portOf(
  handler: (call: RecordedCall) => FakeResponse | Promise<FakeResponse>,
): RecordedPort {
  const calls: RecordedCall[] = [];
  return {
    calls,
    async fetchJson(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) {
      let body: Record<string, unknown> = {};
      if (typeof init?.body === 'string') {
        try {
          body = JSON.parse(init.body) as Record<string, unknown>;
        } catch {
          body = {};
        }
      }
      const params = body['params'];
      const call: RecordedCall = {
        url,
        method: init?.method ?? 'GET',
        api: typeof body['api_name'] === 'string' ? body['api_name'] : '',
        params: typeof params === 'object' && params !== null ? params as Record<string, unknown> : {},
        fields: typeof body['fields'] === 'string' ? body['fields'] : undefined,
        hasToken: typeof body['token'] === 'string' && body['token'] !== '',
      };
      calls.push(call);
      return await handler(call);
    },
  };
}

/**
 * 一次成功的上游响应：`data: { fields, items }`。
 * @param fields - 列名。
 * @param items - 行（位置数组）。
 * @returns 响应。
 */
export function okEnvelope(
  fields: readonly string[],
  items: readonly (readonly unknown[])[],
): FakeResponse {
  return { status: 200, body: { code: 0, msg: '', data: { fields: [...fields], items: items.map((row) => [...row]) } } };
}

/**
 * 一次「这段没有记录」的响应（空表是合法的）。
 * @returns 响应。
 */
export function emptyEnvelope(): FakeResponse {
  return { status: 200, body: { code: 0, msg: '', data: null } };
}

/**
 * 一次业务错误（HTTP 200 + `code !== 0`）。
 * @param code - 上游业务码。
 * @param message - 上游的 `msg`。
 * @returns 响应。
 */
export function apiErrorEnvelope(code: number, message: string): FakeResponse {
  return { status: 200, body: { code, msg: message, data: null } };
}

/** 历史端点需要的列序（与 `HISTORY_FIELDS` 一致）。 */
export const HISTORY_FIELDS = ['ts_code', 'trade_date', 'open', 'high', 'low', 'close', 'vol', 'amount'] as const;

/** 因子端点需要的列序。 */
export const FACTOR_FIELDS = ['ts_code', 'trade_date', 'adj_factor'] as const;

/**
 * 一行日线。
 * @param tsCode - 标的。
 * @param tradeDate - `YYYYMMDD`。
 * @param values - 价格/量；缺省一套固定值。
 * @returns 位置数组。
 */
export function dailyRow(
  tsCode: string,
  tradeDate: string,
  values: { open?: number; high?: number; low?: number; close?: number; vol?: number; amount?: number } = {},
): unknown[] {
  const open = values.open ?? 10;
  const close = values.close ?? 10;
  return [
    tsCode,
    tradeDate,
    open,
    values.high ?? Math.max(open, close),
    values.low ?? Math.min(open, close),
    close,
    values.vol ?? 100,
    values.amount ?? 1,
  ];
}

/**
 * 一行因子。
 * @param tsCode - 标的。
 * @param tradeDate - `YYYYMMDD`。
 * @param factor - 因子。
 * @returns 位置数组。
 */
export function factorRow(tsCode: string, tradeDate: string, factor: number): unknown[] {
  return [tsCode, tradeDate, factor];
}

/**
 * 按接口名分派的假上游。
 * @param routes - 接口名 → 响应（或一个返回响应的函数）。
 * @returns 出站面。
 */
export function routedPort(
  routes: Readonly<Record<string, FakeResponse | ((call: RecordedCall) => FakeResponse)>>,
): RecordedPort {
  return portOf((call) => {
    const route = routes[call.api];
    if (route === undefined) return apiErrorEnvelope(40001, `测试没有为接口 ${call.api} 准备响应`);
    return typeof route === 'function' ? route(call) : route;
  });
}
