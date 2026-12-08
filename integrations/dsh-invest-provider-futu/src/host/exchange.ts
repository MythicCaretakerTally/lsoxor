// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Futu 交易所适配器：本机 OpenD → 账户卡。
 *
 * 没有 API Key。探针只做 `Trd_GetAccList`（绝不改账户状态）；每个
 * `TrdAcc × trdMarketAuthList` 生成一张受管账户卡，`market` 里写
 * `hk-<accID>` / `us-<accID>` / `cn-<accID>`，执行器据此还原 `TrdHeader`。
 * 同一 OpenD 下的账户/市场权限由探针的 meta 带给 `cards()`，不落盘。
 *
 * @module dsh-invest-provider-futu/host/exchange
 */

import type {
  CredentialStoreFactory,
  ExchangeAccountSpec,
  ExchangeAdapter,
  ExchangeCapabilityDescriptor,
  ExchangeCardsInput,
  ExchangeCredentialField,
  ExchangeProbeInput,
  ExchangeProbeResult,
  ExchangeSourceSettings,
  ExchangeSourceSpec,
  Venue,
} from 'dsh-invest';
import {
  CMD_GET_ACC_LIST,
  DEFAULT_WS_URL,
  FUTU_CREDENTIAL_FIELDS,
  SOURCE_ID,
} from '../shared/descriptor.ts';
import { createFutuClient } from './client.ts';
import { futuCredentials } from './credentials.ts';
import { defaultFutuOpenWebSocket, type FutuOpenWebSocket } from './socket.ts';
import {
  TRD_ENV,
  TRD_MARKET,
  decodeAccListResponse,
  encodeGetAccListC2S,
  futuAccountMarketToken,
  isUnlockMessage,
  serializeFutuAccount,
  stockAccountActive,
  stockMarketAllowed,
  parseTrdMarket,
  trdEnvOfMode,
} from './trade.ts';

export const FUTU_EXCHANGE_ID = SOURCE_ID;

/** 统一交易账户只依赖一个能力：Futu 交易账户列表。 */
export const FUTU_ACCOUNT_CAPABILITY: ExchangeCapabilityDescriptor = {
  id: 'futu-account',
  label: 'Futu trading accounts (HK/US/CN)',
  kind: 'account',
  market: 'stock',
};

export const FUTU_CAPABILITIES: readonly ExchangeCapabilityDescriptor[] = [FUTU_ACCOUNT_CAPABILITY];

export const FUTU_CREDENTIAL_FIELDS_UI: readonly ExchangeCredentialField[] = FUTU_CREDENTIAL_FIELDS;

/** 原生执行器 id；paper 执行器仍按各行情 venue 分市场。 */
export const FUTU_PAPER_EXECUTOR_ID = 'paper:futu.hk:stock';
export const FUTU_NATIVE_EXECUTOR_IDS = ['testnet:futu:stock', 'live:futu:stock'] as const;

/** adapter 声明的执行器全集（V6：manifest 会创建的 id 必须 ⊆ 这里）。 */
export function futuExecutorIds(): string[] {
  return [FUTU_PAPER_EXECUTOR_ID, ...FUTU_NATIVE_EXECUTOR_IDS];
}

/** 每张账户卡用哪个市场标签（只用于展示）。 */
function marketLabel(market: number): string {
  if (market === TRD_MARKET.HK) return 'HK';
  if (market === TRD_MARKET.US) return 'US';
  return market === TRD_MARKET.HKCC ? 'HKCC' : 'CN';
}

interface ProbeMeta {
  readonly accounts: readonly Record<string, unknown>[];
}

function guardMeta(value: unknown): ProbeMeta | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const accounts = (value as { accounts?: unknown }).accounts;
  if (!Array.isArray(accounts)) return undefined;
  return { accounts: accounts.filter((one): one is Record<string, unknown> => typeof one === 'object' && one !== null) };
}

export interface FutuExchangeOptions {
  readonly credentialStore?: CredentialStoreFactory;
  /** 测试注入；生产用 Node 全局 WebSocket（仅 loopback）。 */
  readonly openWebSocket?: FutuOpenWebSocket;
  readonly url?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => number;
}

const textOrUndefined = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
};

/** 探针只读账户列表；成功返回 state connected + meta（供 cards 用）。 */
async function probeAccounts(input: ExchangeProbeInput, options: FutuExchangeOptions): Promise<ExchangeProbeResult> {
  const caller = input.credentials;
  const url = textOrUndefined(caller['opendUrl']) ?? textOrUndefined(options.url)
    ?? textOrUndefined(options.env?.['FUTU_OPEND_URL']) ?? textOrUndefined(process.env['FUTU_OPEND_URL']) ?? DEFAULT_WS_URL;
  const openWebSocket = options.openWebSocket ?? defaultFutuOpenWebSocket;
  const client = createFutuClient({ openWebSocket, url, clientId: 'dsh-invest-futu-probe' });
  try {
    const fields = await client.request(CMD_GET_ACC_LIST, encodeGetAccListC2S());
    const accounts = decodeAccListResponse(fields);
    const env = trdEnvOfMode(input.mode);
    const accountId = textOrUndefined(caller['accId']);
    const market = textOrUndefined(caller['trdMarket']);
    const inMode = accounts.filter((row) => row.trdEnv === env && stockAccountActive(row) && row.accId > 0n
      && (!accountId || accountId === row.accId.toString())).map((row) => ({
      ...row, trdMarkets: row.trdMarkets.filter((value) => stockMarketAllowed(env, value) && (!market || value === parseTrdMarket(market))),
    })).filter((row) => row.trdMarkets.length > 0);
    return {
      capabilities: [{
        id: FUTU_ACCOUNT_CAPABILITY.id,
        available: inMode.length > 0,
        state: inMode.length > 0 ? 'connected' : 'unauthorized',
        ...(inMode.length > 0 ? {} : { message: `OpenD 已连接，但没有 ${input.mode} 的 Futu 交易账户` }),
      }],
      meta: { accounts: inMode.map(serializeFutuAccount) } satisfies ProbeMeta,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      capabilities: [{
        id: FUTU_ACCOUNT_CAPABILITY.id,
        available: false,
        state: isUnlockMessage(message) ? 'unauthorized' : 'unreachable',
        message: isUnlockMessage(message) ? '请检查 OpenD 登录与交易权限' : 'OpenD 连接失败，请检查本机网关',
      }],
    };
  } finally {
    client.close();
  }
}

/** Futu 交易所适配器。 */
export function createFutuExchange(options: FutuExchangeOptions = {}): ExchangeAdapter {
  return {
    id: FUTU_EXCHANGE_ID,
    label: 'Futu 富途',
    modes: ['live', 'testnet'],
    executorIds: futuExecutorIds(),
    credentialFields: FUTU_CREDENTIAL_FIELDS_UI,
    ...(options.credentialStore === undefined ? {} : { credentials: futuCredentials(options.credentialStore) }),
    capabilities: FUTU_CAPABILITIES,

    probe(input: ExchangeProbeInput): Promise<ExchangeProbeResult> {
      return probeAccounts(input, options);
    },

    cards(input: ExchangeCardsInput): { readonly accounts: readonly ExchangeAccountSpec[]; readonly sources: readonly ExchangeSourceSpec[] } {
      const capability = input.capabilities.find((one) => one.id === FUTU_ACCOUNT_CAPABILITY.id);
      if (capability === undefined || !capability.available) return { accounts: [], sources: [] };
      const meta = guardMeta(input.probeMeta);
      if (meta === undefined) return { accounts: [], sources: [] };
      const env = trdEnvOfMode(input.mode);
      const accounts: ExchangeAccountSpec[] = [];
      const seen = new Set<string>();
      for (const row of meta.accounts) {
        const tdEnv = typeof row['trdEnv'] === 'number' ? row['trdEnv'] : undefined;
        const accIdText = typeof row['accId'] === 'string' ? row['accId'] : undefined;
        const markets = Array.isArray(row['trdMarketAuthList'])
          ? row['trdMarketAuthList'].filter((one): one is number => typeof one === 'number')
          : [];
        if (tdEnv !== env || accIdText === undefined || !/^\d+$/.test(accIdText)) continue;
        const accId = BigInt(accIdText);
        for (const market of markets) {
          if (!stockMarketAllowed(env, market)) continue;
          const token = futuAccountMarketToken(market, accId);
          if (seen.has(token)) continue;
          seen.add(token);
          accounts.push({
            market: token,
            label: `${input.label !== '' ? input.label : 'Futu'} · ${marketLabel(market)} · ${accIdText}`,
            executorId: `${input.mode}:futu:stock`,
            ...(capability.state === undefined ? {} : { state: capability.state }),
          });
        }
      }
      return { accounts, sources: [] };
    },

    venue(_source: ExchangeSourceSettings): Venue | undefined {
      return undefined;
    },
  };
}

export { TRD_ENV };
