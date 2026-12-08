// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥交易所适配器:Key → 账户卡。
 *
 * 只派生**账户卡**。行情那一面由 `ctx.invest` 的公开 venue 负责,而核心的
 * `ExchangeAdapter.venue(source)` 拿不到连接里的 secret —— 一条派生数据源在
 * 运行时无法签名,所以在这里给它一张数据源卡等于画一个永远取不到数的源。
 * 行情凭据请放在环境变量里(见 `shared/descriptor.ts` 与 README)。
 *
 * 探针只回答一件事:这把 Key 能不能读账户。长桥没有「可交易/只读」的账户
 * 标志位(要判断只能真下单),所以能读账户即 `connected`;权限错误与网络错误
 * 仍然分开,因为前者重试无意义。
 *
 * @module dsh-invest-provider-longbridge/host/exchange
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
  ACCOUNT_MARKET,
  CAPABILITY_ACCOUNT,
  CREDENTIAL_FIELDS,
  EXCHANGE_ID,
} from '../shared/descriptor.ts';
import { longbridgeCredentials, tradingCredentials } from './credentials.ts';
import {
  baseUrlOf,
  buildSignedRequest,
  isUnauthorized,
  parseEnvelopeText,
  type EnvLike,
  type LongbridgeCredentials,
  type LongbridgeResponse,
} from './rest.ts';

/** 能力目录。 */
export const LONGBRIDGE_CAPABILITIES: readonly ExchangeCapabilityDescriptor[] = [
  {
    id: CAPABILITY_ACCOUNT,
    label: 'Longbridge account (HK/US)',
    kind: 'account',
    market: ACCOUNT_MARKET,
  },
];

/** 凭据字段(与执行器共用同一份)。 */
export const LONGBRIDGE_CREDENTIAL_FIELDS: readonly ExchangeCredentialField[] = CREDENTIAL_FIELDS;

/** 探针的构造面。 */
export interface LongbridgeExchangeOptions {
  /** 宿主注入的默认存储工厂；核心不读密钥，只把读写委托回来。 */
  readonly credentialStore?: CredentialStoreFactory;
  readonly env?: EnvLike;
  readonly now?: () => number;
  /** 网关 origin 覆盖(测试/自建网关)。 */
  readonly baseUrl?: string;
}

/**
 * 从探针输入里取凭据。
 *
 * 支持两种填法:Legacy API Key 的三项,或 OAuth 2.0 的
 * `appKey = client id` + `accessToken = Bearer <token>`(secret 留空)。
 * @param input - 探针输入。
 * @returns 凭据或 undefined。
 */
function credentialsOf(input: ExchangeProbeInput): LongbridgeCredentials | undefined {
  return tradingCredentials(input.mode, input.credentials);
}

/** 一次读账户的探针结论。 */
async function probeAccount(
  input: ExchangeProbeInput,
  credentials: LongbridgeCredentials,
  baseUrl: string,
): Promise<ExchangeProbeCapability> {
  const signed = buildSignedRequest({
    baseUrl,
    credentials,
    method: 'GET',
    path: '/v1/asset/account',
    timestamp: Math.floor(input.now() / 1000),
    // testnet 档在执行器/适配器里就是长桥模拟盘:HTTP 头完全一样。
    paper: input.mode === 'testnet',
  });
  try {
    const response: LongbridgeResponse = await input.fetch(signed.url, signed.init);
    const text = await response.text();
    if (response.status === 429) {
      return { id: CAPABILITY_ACCOUNT, available: false, state: 'unreachable', message: '长桥返回 429(限速),稍后重试' };
    }
    if (response.status === 401 || response.status === 403) {
      return { id: CAPABILITY_ACCOUNT, available: false, state: 'unauthorized', message: `HTTP ${String(response.status)}` };
    }
    if (response.status >= 400) throw new Error('longbridge-http-error');
    parseEnvelopeText(text);
    return { id: CAPABILITY_ACCOUNT, available: true, state: 'connected' };
  } catch (error) {
    const message = '长桥账户探测失败';
    return {
      id: CAPABILITY_ACCOUNT,
      available: false,
      state: isUnauthorized(error) ? 'unauthorized' : 'unreachable',
      message,
    };
  }
}

/**
 * 造一个长桥交易所适配器。
 * @param options - 环境变量、时钟与网关。
 * @returns 适配器。
 */
export function createLongbridgeExchange(options: LongbridgeExchangeOptions = {}): ExchangeAdapter {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => Date.now());
  const baseUrlOfOptions = (): string => options.baseUrl ?? baseUrlOf(env);

  return {
    id: EXCHANGE_ID,
    label: 'Longbridge 长桥',
    modes: ['live', 'testnet'],
    executorIds: ['testnet:longbridge:stock', 'live:longbridge:stock'],
    credentialFields: LONGBRIDGE_CREDENTIAL_FIELDS,
    dataProviderIds: { live: 'longbridge' },
    ...(options.credentialStore === undefined
      ? {}
      : { credentials: longbridgeCredentials(options.credentialStore) }),
    capabilities: LONGBRIDGE_CAPABILITIES,

    async probe(input: ExchangeProbeInput): Promise<ExchangeProbeResult> {
      const credentials = credentialsOf(input);
      if (credentials === undefined) {
        return {
          capabilities: LONGBRIDGE_CAPABILITIES.map((capability) => ({
            id: capability.id,
            available: false,
            state: 'unauthorized' as const,
            message: input.mode === 'testnet' ? '模拟盘需要香港或新加坡账户的模拟盘 API Key 和专用 Token' : 'App Key / App Secret / Access Token 不完整',
          })),
        };
      }
      const baseUrl = baseUrlOfOptions();
      const capability = await probeAccount(
        { ...input, now: input.now ?? now },
        credentials,
        baseUrl,
      );
      return { capabilities: [capability], meta: { baseUrl } };
    },

    cards(input: ExchangeCardsInput): { readonly accounts: readonly ExchangeAccountSpec[]; readonly sources: readonly ExchangeSourceSpec[] } {
      const account = input.capabilities.find((capability) => capability.id === CAPABILITY_ACCOUNT);
      if (account === undefined || !account.available) return { accounts: [], sources: [] };
      return {
        accounts: [{
          market: ACCOUNT_MARKET,
          label: `${input.label} · 港股/美股`,
          executorId: `${input.mode}:longbridge:stock`,
          ...(account.state === undefined ? {} : { state: account.state }),
        }],
        // 核心的派生 venue 拿不到连接里的 secret(见文件头),所以这里不派生
        // 数据源;行情由同包注册的公开 `longbridge` venue 提供。
        sources: [],
      };
    },

    venue(_source: ExchangeSourceSettings): Venue | undefined {
      return undefined;
    },
  };
}
