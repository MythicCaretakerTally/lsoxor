// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 离线 CLOB 测试夹具：记录方法的 mock fetch + 固定的市场/订单簿。
 */

import type { ProviderCredentials, TradingAccount } from 'dsh-invest';
import type { ClobFetch } from '../src/host/clob-http.ts';

export const CLOB_BASE = 'https://clob.test';
export const GAMMA_BASE = 'https://gamma.test';
export const DATA_API_BASE = 'https://data.test';
export const TEST_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
export const TEST_ADDRESS = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
export const API_SECRET = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
export const FIXED_NOW = 1_700_000_000_000;
export const FIXED_SALT = '479249096354';
export const CONDITION = '0x' + 'ab'.repeat(32);
export const CONDITION_V2 = '0x' + 'cd'.repeat(32);

export interface MockRequest {
  readonly url: URL;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: string;
}

export interface MockResponse {
  readonly status: number;
  readonly body?: unknown;
}

export type MockHandler = (request: MockRequest) => MockResponse | Promise<MockResponse>;

export interface MockFetch {
  readonly fetch: ClobFetch;
  readonly requests: MockRequest[];
}

/**
 * 记录每次请求的 fetch；handler 抛错即模拟网络失败。
 * @param handler - 请求 → 响应。
 * @returns fetch 与请求日志。
 */
export function mockFetch(handler: MockHandler): MockFetch {
  const requests: MockRequest[] = [];
  const fetch: ClobFetch = async (url, init) => {
    const request: MockRequest = {
      url: new URL(url),
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: { ...(init?.headers ?? {}) },
      ...(init?.body === undefined ? {} : { body: init.body }),
    };
    requests.push(request);
    const response = await handler(request);
    return {
      status: response.status,
      text: async () => (typeof response.body === 'string'
        ? response.body
        : JSON.stringify(response.body ?? null)),
    };
  };
  return { fetch, requests };
}

/** 一份 CTF v1 市场（Gamma 原始形状）。 */
export function gammaMarketV1(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '559652',
    conditionId: CONDITION,
    version: 'v1',
    outcomes: '["Yes","No"]',
    clobTokenIds: '["101","102"]',
    orderPriceMinTickSize: 0.01,
    orderMinSize: 5,
    negRisk: false,
    closed: false,
    acceptingOrders: true,
    ...overrides,
  };
}

/** 一份 Protocol V2 市场（Gamma 原始形状）。 */
export function gammaMarketV2(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '700001',
    conditionId: CONDITION_V2,
    version: 'v2',
    outcomes: '["Yes"]',
    clobTokenIds: '["old"]',
    positionIds: ['9999'],
    orderPriceMinTickSize: 0.001,
    orderMinSize: 10,
    negRisk: false,
    closed: false,
    acceptingOrders: true,
    ...overrides,
  };
}

/** 一份 CLOB 订单簿。 */
export function book(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    asset_id: '101',
    neg_risk: false,
    tick_size: '0.01',
    min_order_size: '5',
    bids: [{ price: '0.51', size: '10' }],
    asks: [{ price: '0.53', size: '10' }],
    ...overrides,
  };
}

/** 默认 live 账户。 */
export function liveAccount(overrides: Partial<TradingAccount> = {}): TradingAccount {
  return {
    id: 'acct-1',
    label: 'Polymarket test',
    executorId: 'live:polymarket:prediction',
    mode: 'live',
    defaultRiskRuleId: 'full-access',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

/** 一份内存凭据存储。 */
export function credentialsOf(values: Readonly<Record<string, string>> | undefined): ProviderCredentials {
  return {
    read: async () => values,
    write: async () => { /* noop */ },
    remove: async () => { /* noop */ },
  };
}

/** 默认的完整凭据。 */
export function defaultCredentials(overrides: Readonly<Record<string, string>> = {}): Readonly<Record<string, string>> {
  return {
    privateKey: TEST_KEY,
    apiKey: 'test-api-key',
    apiSecret: API_SECRET,
    passphrase: 'test-passphrase',
    ...overrides,
  };
}

/** 地址大小写不敏感的匹配。 */
export function sameAddress(left: string | undefined, right: string | undefined): boolean {
  return left !== undefined && right !== undefined && left.toLowerCase() === right.toLowerCase();
}
