/**
 * Kalshi 交易所适配器：Key → 账户卡。
 *
 * 只派生账户卡。Kalshi 的公开行情 venue 由同包注册，不依赖连接里的密钥；
 * 适配器的 `venue()` 因而永远返回 undefined（一条派生行情源拿不到连接 secret，
 * 无法为私有请求签名）。
 *
 * 探针只问「这把 Key 能不能读账户」：`GET /portfolio/balance` 签名成功且 2xx
 * → connected；401/403 → unauthorized；网络/响应形状问题 → unreachable。
 *
 * @module dsh-invest-provider-kalshi/host/exchange
 */

import type {
  CredentialStoreFactory,
  ExchangeAccountSpec,
  ExchangeAdapter,
  ExchangeCapabilityDescriptor,
  ExchangeCardsInput,
  ExchangeCredentialField,
  ExchangeProbeCapability,
  ExchangeProbeInput,
  ExchangeProbeResult,
  ExchangeSourceSettings,
  ExchangeSourceSpec,
  Venue,
} from 'dsh-invest';
import {
  API_PREFIX,
  MARKET_KEY,
  USER_AGENT,
  VENUE_ID,
} from '../shared/descriptor.ts';
import { KALSHI_CREDENTIAL_FIELDS, kalshiCredentials, resolveKalshiCredentials } from './credentials.ts';
import { tradingOrigin, balanceOfResponse, checkTradeScope } from './portfolio.ts';
import { authHeadersOf } from './trading-auth.ts';

/** 能力目录；id 与 market 都满足核心对 ExchangeCapabilityDescriptor 的形状约束。 */
export const KALSHI_CAPABILITIES: readonly ExchangeCapabilityDescriptor[] = [
  {
    id: 'prediction-account',
    label: 'Kalshi prediction account',
    kind: 'account',
    market: MARKET_KEY,
  },
];

/** 探针能力 id。 */
export const KALSHI_ACCOUNT_CAPABILITY = 'prediction-account';

/** 适配器用的凭据字段（与执行器共用同一份）。 */
export const KALSHI_EXCHANGE_CREDENTIAL_FIELDS: readonly ExchangeCredentialField[] = KALSHI_CREDENTIAL_FIELDS;

/** 适配器构造面。 */
export interface KalshiExchangeOptions {
  readonly credentialStore?: CredentialStoreFactory;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** REST origin 覆盖（测试/镜像）。 */
  readonly origin?: string;
}

/** 一次读余额的探针结论。 */
async function probeAccount(
  input: ExchangeProbeInput,
  credentials: { readonly keyId: string; readonly privateKey: string; readonly subaccount: number },
  origin: string,
): Promise<ExchangeProbeCapability> {
  const path = `${API_PREFIX}/portfolio/balance`;
  let headers: Record<string, string>;
  try {
    headers = authHeadersOf({ credentials, method: 'GET', path, timestampMs: input.now() });
  } catch (error) {
    return {
      id: KALSHI_ACCOUNT_CAPABILITY,
      available: false,
      state: 'unauthorized',
      message: error instanceof Error ? error.message : 'kalshi-key-invalid',
    };
  }
  try {
    const init = {
      method: 'GET', signal: AbortSignal.timeout(10_000), redirect: 'error',
      headers: { ...headers, Accept: 'application/json', 'User-Agent': USER_AGENT },
    };
    const response = await input.fetch(`${origin}${path}?subaccount=${credentials.subaccount}`, init);
    if (response.status === 401 || response.status === 403) {
      return { id: KALSHI_ACCOUNT_CAPABILITY, available: false, state: 'unauthorized', message: `HTTP ${String(response.status)}` };
    }
    if (response.status === 429) {
      return { id: KALSHI_ACCOUNT_CAPABILITY, available: false, state: 'unreachable', message: 'HTTP 429 (rate limited)' };
    }
    const text = await response.text();
    if (response.status < 200 || response.status >= 300) {
      return { id: KALSHI_ACCOUNT_CAPABILITY, available: false, state: 'unreachable', message: `HTTP ${String(response.status)}` };
    }
    let body: unknown;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      return { id: KALSHI_ACCOUNT_CAPABILITY, available: false, state: 'unreachable', message: 'kalshi-balance-response-invalid' };
    }
    const record = typeof body === 'object' && body !== null && !Array.isArray(body)
      ? body as Record<string, unknown>
      : undefined;
    if (!balanceOfResponse(record)) {
      return { id: KALSHI_ACCOUNT_CAPABILITY, available: false, state: 'unreachable', message: 'kalshi-balance-response-invalid' };
    }
    const keyPath = API_PREFIX + '/api_keys';
    const scopeResponse = await input.fetch(origin + keyPath, {
      ...init,
      headers: authHeadersOf({ credentials, method: 'GET', path: keyPath, timestampMs: input.now() }),
    });
    if (scopeResponse.status !== 200) {
      const state = [401, 403].includes(scopeResponse.status) ? 'unauthorized' : 'unreachable';
      return { id: KALSHI_ACCOUNT_CAPABILITY, available: false, state, message: 'kalshi-api-scopes-unavailable' };
    }
    const payload = await scopeResponse.json();
    try {
      checkTradeScope(payload, credentials.keyId, credentials.subaccount, input.now());
    } catch {
      return { id: KALSHI_ACCOUNT_CAPABILITY, available: false, state: 'unauthorized', message: 'kalshi-trade-access-required' };
    }
    return { id: KALSHI_ACCOUNT_CAPABILITY, available: true, state: 'connected' };
  } catch {
    return {
      id: KALSHI_ACCOUNT_CAPABILITY,
      available: false,
      state: 'unreachable',
      message: 'kalshi-probe-failed',
    };
  }
}

/**
 * 造一个 Kalshi 交易所适配器。
 * @param options - 环境变量、凭据存储与 origin 覆盖。
 * @returns 适配器。
 */
export function createKalshiExchange(options: KalshiExchangeOptions = {}): ExchangeAdapter {
  const env = options.env ?? process.env;

  return {
    id: VENUE_ID,
    label: 'Kalshi',
    modes: ['live', 'testnet'],
    // paper 也投影自同一个执行切面；适配器必须把它一起声明。
    executorIds: [
      `paper:${VENUE_ID}:${MARKET_KEY}`,
      `testnet:${VENUE_ID}:${MARKET_KEY}`,
      `live:${VENUE_ID}:${MARKET_KEY}`,
    ],
    credentialFields: KALSHI_EXCHANGE_CREDENTIAL_FIELDS,
    ...(options.credentialStore === undefined
      ? {}
      : { credentials: kalshiCredentials(options.credentialStore) }),
    capabilities: KALSHI_CAPABILITIES,

    async probe(input: ExchangeProbeInput): Promise<ExchangeProbeResult> {
      const credentials = resolveKalshiCredentials(input.credentials, input.mode, env);
      if (credentials === undefined) {
        return {
          capabilities: KALSHI_CAPABILITIES.map((capability) => ({
            id: capability.id,
            available: false,
            state: 'unauthorized' as const,
            message: 'Kalshi API Key ID / private key PEM 不完整',
          })),
        };
      }
      const origin = tradingOrigin(input.mode, options.origin);
      const capability = await probeAccount(input, credentials, origin);
      return { capabilities: [capability], meta: { origin, subaccount: credentials.subaccount } };
    },

    cards(input: ExchangeCardsInput): { readonly accounts: readonly ExchangeAccountSpec[]; readonly sources: readonly ExchangeSourceSpec[] } {
      const account = input.capabilities.find((capability) => capability.id === KALSHI_ACCOUNT_CAPABILITY);
      if (account === undefined || !account.available) return { accounts: [], sources: [] };
      return {
        accounts: [{
          market: MARKET_KEY,
          label: `${input.label} · Kalshi ${input.mode === 'testnet' ? 'demo' : 'live'}`,
          executorId: `${input.mode}:${VENUE_ID}:${MARKET_KEY}`,
          ...(account.state === undefined ? {} : { state: account.state }),
        }],
        // 行情是公开 venue，不需要也从连接派生数据源卡。
        sources: [],
      };
    },

    venue(_source: ExchangeSourceSettings): Venue | undefined {
      return undefined;
    },
  };
}
