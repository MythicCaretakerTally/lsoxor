// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Polymarket 交易所适配器：凭据 → live 账户卡；探针只读一次余额。
 *
 * 探针不会下单，也不会动 allowance；它用 L2 签名读
 * `GET /balance-allowance?asset_type=COLLATERAL`，据此区分
 * connected / unauthorized / unreachable（密钥只读时为 read-only）。
 * 若只给了私钥而没给 API 三元组，会用 L1 派生/创建一组 CLOB API 凭据（只认证地址）。
 *
 * @module dsh-invest-provider-polymarket/host/exchange
 */

import type {
  CredentialStoreFactory,
  ExchangeAccountSpec,
  ExchangeAdapter,
  ExchangeCapabilityDescriptor,
  ExchangeCardsInput,
  ExchangeProbeCapability,
  ExchangeProbeInput,
  ExchangeProbeResult,
  ExchangeSourceSettings,
  ExchangeSourceSpec,
  Venue,
} from 'dsh-invest';
import { CLOB_BASE } from '../shared/descriptor.ts';
import { POLYMARKET_CREDENTIAL_FIELDS } from '../shared/credentials.ts';
import {
  l2CredentialsOf,
  parsePolymarketIdentity,
  resolveClobAuth,
  type ClobApiCredentials,
  type PolymarketCredentialValues,
} from './clob-auth.ts';
import {
  CLOB_PATHS,
  clobRequest,
  type ClobFetch,
} from './clob-http.ts';
import { polymarketCredentials } from './credentials.ts';

/** 适配器 id。 */
export const POLYMARKET_EXCHANGE_ID = 'polymarket';
/** 能力 id / 市场后缀。 */
export const CAPABILITY_ACCOUNT = 'account';
/** 能力卡里的稳定市场键。 */
export const ACCOUNT_MARKET = 'prediction';
/** 执行器 id（paper 的也列进 adapter.executorIds，核心的 V6 闭集才完整）。 */
export const POLYMARKET_EXECUTOR_IDS = ['paper:polymarket:prediction', 'live:polymarket:prediction'] as const;
export const POLYMARKET_LIVE_EXECUTOR_ID = 'live:polymarket:prediction';

/** 能力目录。 */
export const POLYMARKET_CAPABILITIES: readonly ExchangeCapabilityDescriptor[] = [
  {
    id: CAPABILITY_ACCOUNT,
    label: 'Polymarket CLOB account (pUSD collateral)',
    kind: 'account',
    market: ACCOUNT_MARKET,
  },
];

/** 构造参数。 */
export interface PolymarketExchangeOptions {
  readonly credentialStore?: CredentialStoreFactory;
  readonly now?: () => number;
  /** CLOB origin 覆盖（测试）。 */
  readonly clobBase?: string;
}

function credentialsOf(input: ExchangeProbeInput): PolymarketCredentialValues {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.credentials)) {
    if (typeof value === 'string') values[key] = value;
  }
  return values as PolymarketCredentialValues;
}

/**
 * 造 Polymarket 的交易所适配器。
 * @param options - 凭据存储、时钟与 CLOB 端点。
 * @returns 适配器。
 */
export function createPolymarketExchange(options: PolymarketExchangeOptions = {}): ExchangeAdapter {
  const clobBase = options.clobBase ?? CLOB_BASE;
  const now = options.now ?? (() => Date.now());

  return {
    id: POLYMARKET_EXCHANGE_ID,
    label: 'Polymarket',
    modes: ['live'],
    executorIds: [...POLYMARKET_EXECUTOR_IDS],
    credentialFields: POLYMARKET_CREDENTIAL_FIELDS,
    ...(options.credentialStore === undefined
      ? {}
      : { credentials: polymarketCredentials(options.credentialStore) }),
    capabilities: POLYMARKET_CAPABILITIES,

    async probe(input: ExchangeProbeInput): Promise<ExchangeProbeResult> {
      const capability = (
        available: boolean,
        state: ExchangeProbeCapability['state'],
        message?: string,
      ): ExchangeProbeResult => ({
        capabilities: [{
          id: CAPABILITY_ACCOUNT,
          available,
          ...(state === undefined ? {} : { state }),
          ...(message === undefined || message === '' ? {} : { message }),
        }],
      });
      const parsed = parsePolymarketIdentity(credentialsOf(input));
      if (!parsed.ok) return capability(false, 'unauthorized', parsed.message);
      const identity = parsed.identity;
      const fetchImpl = input.fetch as unknown as ClobFetch;
      try {
        let auth: ClobApiCredentials | undefined;
        if (identity.apiKey !== undefined && identity.apiSecret !== undefined && identity.passphrase !== undefined) {
          auth = { apiKey: identity.apiKey, apiSecret: identity.apiSecret, passphrase: identity.passphrase };
        } else if (identity.canSign) {
          auth = await resolveClobAuth(identity, {
            fetch: fetchImpl,
            baseUrl: clobBase,
            now: input.now ?? now,
          });
        }
        if (auth === undefined) return capability(false, 'unauthorized', 'CLOB API credentials are missing');
        const result = await clobRequest(fetchImpl, clobBase, {
          method: 'GET',
          path: CLOB_PATHS.balanceAllowance,
          query: { asset_type: 'COLLATERAL', signature_type: identity.signatureType },
          l2: l2CredentialsOf(identity, auth),
          now: input.now ?? now,
        });
        if (result.status === 401 || result.status === 403) {
          return capability(false, 'unauthorized', `HTTP ${String(result.status)}`);
        }
        if (result.status !== 200) {
          return capability(false, 'unreachable', `HTTP ${String(result.status)}`);
        }
        return capability(true, identity.canSign ? 'connected' : 'read-only');
      } catch (error) {
        const code = typeof error === 'object' && error !== null && 'code' in error
          ? (error as { code?: unknown }).code
          : undefined;
        return capability(
          false,
          code === 'unauthorized' ? 'unauthorized' : 'unreachable',
          error instanceof Error ? error.message.slice(0, 200) : 'probe failed',
        );
      }
    },

    cards(input: ExchangeCardsInput): {
      readonly accounts: readonly ExchangeAccountSpec[];
      readonly sources: readonly ExchangeSourceSpec[];
    } {
      const account = input.capabilities.find((capability) => capability.id === CAPABILITY_ACCOUNT);
      if (account === undefined || !account.available) return { accounts: [], sources: [] };
      return {
        accounts: [{
          market: ACCOUNT_MARKET,
          label: `${input.label} · Polymarket`,
          executorId: POLYMARKET_LIVE_EXECUTOR_ID,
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
