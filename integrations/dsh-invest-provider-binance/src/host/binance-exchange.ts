// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 内置 Binance 交易所适配器。
 *
 * 它是 `ctx.execution 切面` 的**第一个实现**,也是「适配器应该长什么样」的参考:
 * probe 只回答能力,cards 只把能力折成卡片,venue 只把数据源折成 HostFeed 的
 * 请求配置。核心的设置/账户/卡片存储逻辑完全不知道 Binance 协议。
 *
 * @module dsh-invest/host/trading/binance-exchange
 */

import type {
  CredentialStoreFactory,
  EgressFetch,
  ExchangeAccountSpec,
  ExchangeAdapter,
  ExchangeCapabilityDescriptor,
  ExchangeCapabilitySettings,
  ExchangeCardsInput,
  ExchangeCredentialField,
  ExchangeProbeCapability,
  ExchangeProbeInput,
  ExchangeProbeResult,
  ExchangeSourceSettings,
  ExchangeSourceSpec,
  TradingAccount,
  Venue,
} from 'dsh-invest';
import { binanceFuturesVenue, binanceVenue } from './venue.ts';
import { SPOT_PREFIXES } from './binance-spot.ts';
import { binanceCredentials } from './binance-credentials.ts';
import { createBinanceRest, type BinanceFetch } from './binance-rest.ts';
import { binanceExecutorId, binanceExecutorIds } from '../shared/descriptor.ts';
import { LINEAR_MARKET, SPOT_MARKET } from '../shared/market.ts';

/** 探针用到的四个 origin。 */
export interface BinanceBases {
  readonly spot: string;
  readonly spotData: string;
  readonly futures: string;
  readonly futuresData: string;
}

/** 能力 id 常量;适配器内部与测试共用。 */
export const BINANCE_CAPABILITIES = {
  spotData: 'spot-data',
  futuresData: 'futures-data',
  spotAccount: 'spot-account',
  futuresAccount: 'futures-account',
} as const;

/** 能力目录。 */
export const BINANCE_CAPABILITY_CATALOG: readonly ExchangeCapabilityDescriptor[] = [
  { id: BINANCE_CAPABILITIES.spotData, label: 'Spot market data', kind: 'data', market: 'spot' },
  { id: BINANCE_CAPABILITIES.futuresData, label: 'Futures market data', kind: 'data', market: 'perp' },
  { id: BINANCE_CAPABILITIES.spotAccount, label: 'Spot account', kind: 'account', market: 'spot' },
  { id: BINANCE_CAPABILITIES.futuresAccount, label: 'Futures account', kind: 'account', market: 'perp' },
];

/** 凭据字段。 */
export const BINANCE_CREDENTIAL_FIELDS: readonly ExchangeCredentialField[] = [
  { key: 'apiKey', label: 'API Key', required: true, env: `${SPOT_PREFIXES.live}_API_KEY` },
  { key: 'apiSecret', label: 'API Secret', secret: true, required: true, env: `${SPOT_PREFIXES.live}_API_SECRET` },
];

/** 生产环境里 Binance 的四个 origin。 */
export function defaultBinanceBases(mode: 'live' | 'testnet'): BinanceBases {
  const env = process.env;
  if (mode === 'testnet') {
    return {
      spot: env['DSH_INVEST_BINANCE_SPOT_BASE'] ?? 'https://testnet.binance.vision',
      spotData: env['DSH_INVEST_BINANCE_SPOT_DATA_BASE'] ?? 'https://testnet.binance.vision',
      futures: env['DSH_INVEST_BINANCE_FUTURES_BASE'] ?? 'https://testnet.binancefuture.com',
      futuresData: env['DSH_INVEST_BINANCE_FUTURES_DATA_BASE'] ?? 'https://testnet.binancefuture.com',
    };
  }
  return {
    spot: env['DSH_INVEST_BINANCE_SPOT_BASE'] ?? 'https://api.binance.com',
    // 公开行情走 data-api:api.binance.com 的地域限制更严,而账户接口必须用它。
    spotData: env['DSH_INVEST_BINANCE_SPOT_DATA_BASE'] ?? 'https://data-api.binance.vision',
    futures: env['DSH_INVEST_BINANCE_FUTURES_BASE'] ?? 'https://fapi.binance.com',
    futuresData: env['DSH_INVEST_BINANCE_FUTURES_DATA_BASE'] ?? 'https://fapi.binance.com',
  };
}

/** 把出站面收窄成 Binance REST 需要的形状。 */
function binanceFetchOf(fetchImpl: EgressFetch): BinanceFetch {
  return async (url, init) => {
    const response = await fetchImpl(url, init);
    return { ok: response.ok, status: response.status, json: () => response.json() };
  };
}

/** 探针用的假账户:只用来让共享 REST 面知道 mode(选 live/testnet)与市场(选时间端点)。 */
function probeAccount(mode: 'live' | 'testnet', executorId: string): TradingAccount {
  return {
    id: 'probe',
    label: 'probe',
    executorId,
    mode,
    defaultRiskRuleId: 'full-access',
    createdAt: 0,
    updatedAt: 0,
  };
}

/** 一个错误是不是权限问题(而不是网络/超时)。 */
function unauthorizedOf(message: string): boolean {
  return /binance-error--2015|binance-error--2014|binance-error--1002|binance-error--1100|binance-error--2008|signature|api-key/i.test(message);
}

/** 读一次私有账户,折成能力。 */
async function probeAccountCapability(
  rest: ReturnType<typeof createBinanceRest>,
  account: TradingAccount,
  path: string,
  credentials: { key: string; secret: string },
  id: string,
): Promise<ExchangeProbeCapability> {
  try {
    const body = await rest.request(account, 'GET', path, {}, credentials);
    const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    const canTrade = record['canTrade'];
    if (canTrade === false) {
      return { id, available: true, state: 'read-only', message: 'trading is disabled on this API key' };
    }
    // 提现权限不参与判定:我们不提现,一把还能提现的 Key 在交易上完全可用。
    return { id, available: true, state: 'connected' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { id, available: false, state: unauthorizedOf(message) ? 'unauthorized' : 'unreachable', message };
  }
}

/** 读一次公开行情,折成能力。 */
async function probeDataCapability(
  rest: ReturnType<typeof createBinanceRest>,
  account: TradingAccount,
  path: string,
  id: string,
): Promise<ExchangeProbeCapability> {
  try {
    const body = await rest.request(account, 'GET', path, { symbol: 'BTCUSDT' });
    const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    const price = record['price'];
    if (typeof price !== 'string' && typeof price !== 'number') {
      return { id, available: false, state: 'unreachable', message: '行情端点没有返回价格。' };
    }
    return { id, available: true, state: 'connected' };
  } catch (error) {
    return {
      id,
      available: false,
      state: 'unreachable',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** 读 Key 的权限位;失败不影响能力结论。 */
async function probeKeyInfo(
  rest: ReturnType<typeof createBinanceRest>,
  account: TradingAccount,
  credentials: { key: string; secret: string },
): Promise<Record<string, boolean> | undefined> {
  try {
    const body = await rest.request(account, 'GET', '/sapi/v1/account/apiRestrictions', {}, credentials);
    const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
    const bool = (key: string): boolean | undefined =>
      typeof record[key] === 'boolean' ? record[key] as boolean : undefined;
    const info: Record<string, boolean> = {};
    const ipRestrict = bool('ipRestrict');
    const withdrawals = bool('enableWithdrawals');
    const spotTrading = bool('enableSpotAndMarginTrading');
    const futuresTrading = bool('enableFutures');
    if (ipRestrict !== undefined) info['ipRestrict'] = ipRestrict;
    if (withdrawals !== undefined) info['withdrawals'] = withdrawals;
    if (spotTrading !== undefined) info['spotTrading'] = spotTrading;
    if (futuresTrading !== undefined) info['futuresTrading'] = futuresTrading;
    return Object.keys(info).length === 0 ? undefined : info;
  } catch {
    // 没有 sapi 权限的 Key 仍然能交易;权限位只是附加信息。
    return undefined;
  }
}

/** 探针输入里可选的 origin 覆盖(测试/本地替身)。 */
export interface BinanceProbeOptions {
  readonly bases?: BinanceBases;
}

/**
 * 探针四项能力。网络失败折进 capability,不抛错。
 * @param input - 模式、凭据与出站面。
 * @param options - 测试用的 origin 覆盖。
 * @returns 能力与 `meta.bases`(供 cards 用)。
 */
export async function probeBinance(
  input: ExchangeProbeInput,
  options: BinanceProbeOptions = {},
): Promise<ExchangeProbeResult> {
  const bases = options.bases ?? defaultBinanceBases(input.mode);
  const credentials = {
    key: input.credentials['apiKey'] ?? '',
    secret: input.credentials['apiSecret'] ?? '',
  };
  if (credentials.key === '' || credentials.secret === '') {
    return {
      capabilities: BINANCE_CAPABILITY_CATALOG.map((capability) => ({
        id: capability.id,
        available: false,
        state: 'unauthorized' as const,
        message: 'API key / secret are missing',
      })),
      meta: { bases },
    };
  }
  const now = input.now;
  const fetchImpl = binanceFetchOf(input.fetch);
  const spotAccount = probeAccount(input.mode, binanceExecutorId(input.mode, SPOT_MARKET));
  const futuresAccount = probeAccount(input.mode, binanceExecutorId(input.mode, LINEAR_MARKET));
  const spotRest = createBinanceRest({
    fetch: fetchImpl,
    now,
    baseUrlOf: () => bases.spot,
    credentialPrefixOf: () => 'BINANCE',
  });
  const spotDataRest = createBinanceRest({
    fetch: fetchImpl,
    now,
    baseUrlOf: () => bases.spotData,
    credentialPrefixOf: () => 'BINANCE',
  });
  const futuresRest = createBinanceRest({
    fetch: fetchImpl,
    now,
    baseUrlOf: () => bases.futures,
    credentialPrefixOf: () => 'BINANCE_FUTURES',
  });

  const [initialSpotData, initialFuturesData, initialSpot, initialFutures] = await Promise.all([
    probeDataCapability(spotDataRest, spotAccount, '/api/v3/ticker/price', BINANCE_CAPABILITIES.spotData),
    probeDataCapability(futuresRest, futuresAccount, '/fapi/v1/ticker/price', BINANCE_CAPABILITIES.futuresData),
    probeAccountCapability(spotRest, spotAccount, '/api/v3/account', credentials, BINANCE_CAPABILITIES.spotAccount),
    probeAccountCapability(futuresRest, futuresAccount, '/fapi/v2/account', credentials, BINANCE_CAPABILITIES.futuresAccount),
  ]);
  /*
   * 网络抖动一次不该让一个市场「不可用」:只有 `unreachable`(连接/超时)重试一次,
   * 权限错误(-2015 等)重试也不会变,没必要多打一轮。
   */
  const retryUnreachable = async (
    first: ExchangeProbeCapability,
    again: () => Promise<ExchangeProbeCapability>,
  ): Promise<ExchangeProbeCapability> =>
    (!first.available && first.state === 'unreachable') ? await again() : first;
  const [spotData, futuresData, spot, futures] = await Promise.all([
    retryUnreachable(initialSpotData, () => probeDataCapability(spotDataRest, spotAccount, '/api/v3/ticker/price', BINANCE_CAPABILITIES.spotData)),
    retryUnreachable(initialFuturesData, () => probeDataCapability(futuresRest, futuresAccount, '/fapi/v1/ticker/price', BINANCE_CAPABILITIES.futuresData)),
    retryUnreachable(initialSpot, () => probeAccountCapability(spotRest, spotAccount, '/api/v3/account', credentials, BINANCE_CAPABILITIES.spotAccount)),
    retryUnreachable(initialFutures, () => probeAccountCapability(futuresRest, futuresAccount, '/fapi/v2/account', credentials, BINANCE_CAPABILITIES.futuresAccount)),
  ]);
  const keyInfo = await probeKeyInfo(spotRest, spotAccount, credentials);
  return {
    capabilities: [spotData, futuresData, spot, futures],
    meta: { bases, ...(keyInfo === undefined ? {} : { keyInfo }) },
  };
}

/** 从 probe meta 里读 bases;形状不对时退回出厂 origin。 */
function basesOf(meta: unknown, mode: 'live' | 'testnet'): BinanceBases {
  const record = typeof meta === 'object' && meta !== null ? meta as Record<string, unknown> : {};
  const bases = typeof record['bases'] === 'object' && record['bases'] !== null
    ? record['bases'] as Record<string, unknown>
    : {};
  const read = (key: string): string | undefined =>
    typeof bases[key] === 'string' && (bases[key] as string).trim() !== '' ? bases[key] as string : undefined;
  return {
    spot: read('spot') ?? defaultBinanceBases(mode).spot,
    spotData: read('spotData') ?? defaultBinanceBases(mode).spotData,
    futures: read('futures') ?? defaultBinanceBases(mode).futures,
    futuresData: read('futuresData') ?? defaultBinanceBases(mode).futuresData,
  };
}

/** 能力是否可用。 */
function available(capabilities: readonly ExchangeCapabilitySettings[], id: string): boolean {
  return capabilities.some((capability) => capability.id === id && capability.available);
}

/** 造一个内置 Binance 适配器。 */
export function createBinanceExchange(options: { readonly credentialStore?: CredentialStoreFactory } = {}): ExchangeAdapter {
  return {
    id: 'binance',
    label: 'Binance',
    modes: ['live', 'testnet'],
    // 与 manifest 的执行器投影逐条对齐（含 paper）；交易账户页靠它隐藏「手工连接」。
    // 从 `binanceModesFor` / `binanceExecutorId` 派生；三个市场都有 paper，
    // 所以这里会出现 `paper:binance:inverse-btc`。
    executorIds: binanceExecutorIds(),
    credentialFields: BINANCE_CREDENTIAL_FIELDS,
    dataProviderIds: { live: 'binance' },
    ...(options.credentialStore === undefined
      ? {}
      : { credentials: binanceCredentials(options.credentialStore, SPOT_PREFIXES) }),
    capabilities: BINANCE_CAPABILITY_CATALOG,

    probe(input) {
      return probeBinance(input);
    },

    cards(input: ExchangeCardsInput) {
      const bases = basesOf(input.probeMeta, input.mode);
      const accounts: ExchangeAccountSpec[] = [];
      if (available(input.capabilities, BINANCE_CAPABILITIES.spotAccount)) {
        accounts.push({
          market: 'spot',
          label: `${input.label} · Spot`,
          executorId: binanceExecutorId(input.mode, SPOT_MARKET),
          ...(input.capabilities.find((capability) => capability.id === BINANCE_CAPABILITIES.spotAccount)?.state === undefined
            ? {}
            : { state: input.capabilities.find((capability) => capability.id === BINANCE_CAPABILITIES.spotAccount)!.state }),
        });
      }
      if (available(input.capabilities, BINANCE_CAPABILITIES.futuresAccount)) {
        accounts.push({
          market: 'perp',
          label: `${input.label} · Futures`,
          executorId: binanceExecutorId(input.mode, LINEAR_MARKET),
          ...(input.capabilities.find((capability) => capability.id === BINANCE_CAPABILITIES.futuresAccount)?.state === undefined
            ? {}
            : { state: input.capabilities.find((capability) => capability.id === BINANCE_CAPABILITIES.futuresAccount)!.state }),
        });
      }
      const sources: ExchangeSourceSpec[] = [];
      if (available(input.capabilities, BINANCE_CAPABILITIES.spotData)) {
        sources.push({ market: 'spot', label: `${input.label} · Spot`, baseUrl: bases.spotData });
      }
      if (available(input.capabilities, BINANCE_CAPABILITIES.futuresData)) {
        sources.push({ market: 'perp', label: `${input.label} · Futures`, baseUrl: bases.futuresData });
      }
      return { accounts, sources };
    },

    venue(source: ExchangeSourceSettings): Venue | undefined {
      const venue = source.market === 'perp'
        ? binanceFuturesVenue(source.baseUrl)
        : source.market === 'spot' ? binanceVenue(source.baseUrl) : undefined;
      return venue === undefined ? undefined : { ...venue, id: source.id };
    },
  };
}
