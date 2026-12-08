// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Alpaca 交易所适配器：Key → 账户卡。
 *
 * 探针只读 `GET /v2/account`，不下单探测权限。live 与 testnet（官方 Paper）
 * 的凭据与端点严格分开；探针模式来自连接的 mode，不会把测试网请求发到实盘。
 *
 * @module dsh-invest-provider-alpaca/host/exchange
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
import { ALPACA_LIVE_BASE, ALPACA_PAPER_BASE } from './executor.ts';
import { ALPACA_TRADING_CREDENTIAL_FIELDS, alpacaCredentials } from './trading-credentials.ts';

export const CAPABILITY_ACCOUNT = 'alpaca-account';
export const ALPACA_EXECUTOR_IDS = ['paper:alpaca:stock', 'testnet:alpaca:stock', 'live:alpaca:stock'] as const;

export const ALPACA_CAPABILITIES: readonly ExchangeCapabilityDescriptor[] = [
  { id: CAPABILITY_ACCOUNT, label: 'Alpaca US equities account', kind: 'account', market: 'stock' },
];

export const ALPACA_CREDENTIAL_FIELDS: readonly ExchangeCredentialField[] = ALPACA_TRADING_CREDENTIAL_FIELDS;

export interface AlpacaExchangeOptions {
  readonly credentialStore?: CredentialStoreFactory;
  readonly now?: () => number;
  readonly baseUrl?: (mode: 'live' | 'testnet') => string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function credentialsOf(input: ExchangeProbeInput): { apiKey: string; apiSecret: string } | undefined {
  const apiKey = input.credentials['apiKey']?.trim();
  const apiSecret = input.credentials['apiSecret']?.trim();
  if (apiKey === undefined || apiKey === '' || apiSecret === undefined || apiSecret === '') return undefined;
  return { apiKey, apiSecret };
}

async function probeAccount(
  input: ExchangeProbeInput,
  credentials: { apiKey: string; apiSecret: string },
  baseUrl: string,
): Promise<ExchangeProbeCapability> {
  try {
    const response = await input.fetch(`${baseUrl}/v2/account`, {
      method: 'GET',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'APCA-API-KEY-ID': credentials.apiKey,
        'APCA-API-SECRET-KEY': credentials.apiSecret,
        Accept: 'application/json',
      },
    });
    const text = await response.text();
    if (response.status === 429) {
      return { id: CAPABILITY_ACCOUNT, available: false, state: 'unreachable', message: 'Alpaca 返回 429（限速）' };
    }
    if (response.status === 401 || response.status === 403) {
      return { id: CAPABILITY_ACCOUNT, available: false, state: 'unauthorized', message: `HTTP ${response.status}` };
    }
    if (response.status < 200 || response.status >= 300) {
      return { id: CAPABILITY_ACCOUNT, available: false, state: 'unreachable', message: `HTTP ${response.status}` };
    }
    let body: unknown;
    try { body = text.trim() === '' ? undefined : JSON.parse(text); } catch { body = undefined; }
    const account = asRecord(body);
    if (account === undefined || typeof account['status'] !== 'string' || !account['status'].trim()) {
      return { id: CAPABILITY_ACCOUNT, available: false, state: 'unreachable', message: '账户响应格式不认识' };
    }
    if (account['account_blocked'] === true || account['trading_blocked'] === true
      || account['trade_suspended_by_user'] === true) {
      return { id: CAPABILITY_ACCOUNT, available: true, state: 'read-only', message: '账户当前禁止交易' };
    }
    const status = typeof account['status'] === 'string' ? account['status'].toUpperCase() : undefined;
    if (status !== undefined && status !== 'ACTIVE') {
      return { id: CAPABILITY_ACCOUNT, available: true, state: 'read-only', message: '账户未激活' };
    }
    return { id: CAPABILITY_ACCOUNT, available: true, state: 'connected' };
  } catch {
    return {
      id: CAPABILITY_ACCOUNT,
      available: false,
      state: 'unreachable',
      message: 'Alpaca 账户请求失败',
    };
  }
}

/**
 * 造 Alpaca 交易所适配器。
 * @param options - 存储、时钟与端点覆盖（测试用）。
 * @returns 适配器。
 */
export function createAlpacaExchange(options: AlpacaExchangeOptions = {}): ExchangeAdapter {
  const now = options.now ?? (() => Date.now());
  const baseUrlOf = (mode: 'live' | 'testnet'): string => {
    if (options.baseUrl !== undefined) return options.baseUrl(mode);
    if (mode === 'testnet') return process.env['DSH_INVEST_ALPACA_PAPER_BASE'] ?? ALPACA_PAPER_BASE;
    return process.env['DSH_INVEST_ALPACA_LIVE_BASE'] ?? ALPACA_LIVE_BASE;
  };

  return {
    id: 'alpaca',
    label: 'Alpaca',
    modes: ['live', 'testnet'],
    executorIds: [...ALPACA_EXECUTOR_IDS],
    credentialFields: ALPACA_CREDENTIAL_FIELDS,
    dataProviderIds: { live: 'alpaca' },
    ...(options.credentialStore === undefined ? {} : { credentials: alpacaCredentials(options.credentialStore) }),
    capabilities: ALPACA_CAPABILITIES,

    async probe(input: ExchangeProbeInput): Promise<ExchangeProbeResult> {
      const credentials = credentialsOf(input);
      if (credentials === undefined) {
        return {
          capabilities: ALPACA_CAPABILITIES.map((capability) => ({
            id: capability.id,
            available: false,
            state: 'unauthorized' as const,
            message: 'API Key / API Secret 不完整',
          })),
        };
      }
      const baseUrl = baseUrlOf(input.mode);
      const capability = await probeAccount({ ...input, now: input.now ?? now }, credentials, baseUrl);
      return { capabilities: [capability], meta: { baseUrl, mode: input.mode } };
    },

    cards(input: ExchangeCardsInput): {
      readonly accounts: readonly ExchangeAccountSpec[];
      readonly sources: readonly ExchangeSourceSpec[];
    } {
      const account = input.capabilities.find((capability) => capability.id === CAPABILITY_ACCOUNT);
      if (account === undefined || !account.available) return { accounts: [], sources: [] };
      const environment = input.mode === 'testnet' ? 'Paper' : 'Live';
      return {
        accounts: [{
          market: 'stock',
          label: `${input.label} · ${environment}`,
          executorId: `${input.mode}:alpaca:stock`,
          ...(account.state === undefined ? {} : { state: account.state }),
        }],
        sources: [],
      };
    },

    venue(_source: ExchangeSourceSettings): Venue | undefined {
      return undefined;
    },
  };
}
