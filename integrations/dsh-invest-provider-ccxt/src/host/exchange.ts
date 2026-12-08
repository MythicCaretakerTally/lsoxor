// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 通用 ccxt 交易所适配器：把一把 API Key 折成「能力 → 账户卡/数据源卡 → venue」。
 *
 * 核心的 `ExchangeAdapter` 只问三件事：能不能用（probe）、该建哪些卡（cards）、
 * 卡怎么变成行情源（venue）。ccxt 的 `requiredCredentials` / `has.sandbox` /
 * `fetchBalance` 正好覆盖这三件事，所以所有交易所共用同一份实现，差异全部来自
 * 发现阶段读到的静态能力。
 *
 * @module dsh-invest-provider-ccxt/host/exchange
 */

import { createHash } from 'node:crypto';
import type {
  CredentialStoreOptions,
  EgressFetch,
  ExchangeAdapter,
  ExchangeCapabilitySettings,
  ExchangeCardsInput,
  ExchangeCredentialField,
  ExchangeProbeCapability,
  ExchangeProbeInput,
  ExchangeProbeResult,
  ExchangeSourceSettings,
  ExchangeSourceSpec,
  ProviderCredentials,
  Venue,
} from 'dsh-invest';
import { executorIdOf } from 'dsh-invest/identity';
import type { CcxtExchangeInfo } from './discovery.ts';
import { canonicalMarketKeyOf } from './discovery.ts';
import { venueIdOfExchange } from '../shared/descriptor.ts';
import { ccxtVenue, loadCcxtExchange, type CcxtFetch, type CcxtLoader, type CcxtExchangeLike } from './venue.ts';

/** 能力目录 id;测试与适配器共用。 */
export const CCXT_CAPABILITIES = {
  spotData: 'spot-data',
  perpData: 'perp-data',
  spotAccount: 'spot-account',
  perpAccount: 'perp-account',
} as const;

/** 执行器可服务的模式。一个工厂只服务其中一个。 */
export type CcxtExecutorMode = 'live' | 'testnet';

/**
 * 账户执行器的 id。
 *
 * 同时带模式与规范市场身份：`live:ccxt.okx:spot` / `testnet:ccxt.okx:linear-usdt`。
 * M4 的工厂用同一个函数，保证账户卡指得到执行器。
 *
 * 中间那段是 **venue id**（ccxt 命名空间里的 `ccxt.<exchange>`），不是上游交易所
 * id：客户端用 `mode:venue:market` 与图表标的的 provider 段做匹配，两处必须是同
 * 一个身份。命名空间在这里拼，调用方只管给上游 id。
 * @param exchange - ccxt 交易所 id。
 * @param marketType - `spot` / `linear-<settle>` / `inverse-<settle>` …
 * @param mode - live 或 testnet。
 * @returns 执行器 id。
 */
export function executorIdFor(exchange: string, marketType: string, mode: CcxtExecutorMode): string {
  return executorIdOf(mode, venueIdOfExchange(exchange), marketType);
}

/**
 * 一个交易所该注册哪些执行器模式。
 *
 * testnet 只在 ccxt 声明 `has.sandbox` 时出现：没有沙箱的交易所只注册 live，
 * 否则会在 `/executors` 里给出一个切不过去的模式。
 * @param info - 发现阶段读到的静态能力。
 * @returns 模式清单（stable：live 在前）。
 */
export function ccxtExecutorModes(info: CcxtExchangeInfo): readonly CcxtExecutorMode[] {
  return info.sandbox ? ['live', 'testnet'] : ['live'];
}

/**
 * 一个粗粒度能力（spot/perp）落到真实市场身份。
 *
 * M3 的能力目录与账户卡仍用核心的 spot/perp 两档；这里把卡片折到该交易所真实存在
 * 的某个市场身份上，执行器 id 才对得上。衍生品优先 linear（多数账户在 linear），
 * 并且只取能落成 marketKey 的那条：settle 未知的粗身份对应不到任何已注册的执行器，
 * 拿它当卡片目标只会得到一个点不动的账户。
 * @param info - 交易所能力。
 * @param kind - 粗粒度能力。
 * @returns 规范 marketKey（`spot` / `linear-usdt` …）；没有可注册市场时 undefined。
 */
function marketTypeOfKind(info: CcxtExchangeInfo, kind: 'spot' | 'perp'): string | undefined {
  if (kind === 'spot') return info.marketTypes.includes('spot') ? 'spot' : undefined;
  const derivatives = info.marketTypes.filter((marketType) => marketType !== 'spot');
  const ordered = [...derivatives.filter((marketType) => marketType.startsWith('linear-')), ...derivatives];
  for (const marketType of ordered) {
    const marketKey = canonicalMarketKeyOf(marketType);
    if (marketKey !== undefined) return marketKey;
  }
  return undefined;
}

/** ccxt 的凭据字段 → 界面字段。 */
const CREDENTIAL_FIELDS: Readonly<Record<string, ExchangeCredentialField>> = {
  apiKey: { key: 'apiKey', label: 'API Key', required: true, secret: false },
  secret: { key: 'secret', label: 'API Secret', required: true, secret: true },
  password: { key: 'password', label: 'Passphrase', required: true, secret: true },
  uid: { key: 'uid', label: 'UID', required: true, secret: false },
  token: { key: 'token', label: 'Token', required: true, secret: true },
};

/** ccxt 字段名 → 环境变量后缀（与 Binance 原生 provider 的约定一致）。 */
const ENV_SUFFIX: Readonly<Record<string, string>> = {
  apiKey: 'API_KEY',
  secret: 'API_SECRET',
  password: 'PASSWORD',
  uid: 'UID',
  token: 'TOKEN',
};

/** `<EXCHANGE>[_TESTNET]_<FIELD>`：provider 自己的启动环境约定，不是协议知识。 */
export function credentialEnvOf(
  info: CcxtExchangeInfo,
  mode: CcxtExecutorMode,
  key: string,
): string {
  const prefix = info.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const suffix = ENV_SUFFIX[key] ?? key.replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
  return `${prefix}${mode === 'testnet' ? '_TESTNET' : ''}_${suffix}`;
}

/**
 * 从发现到的 `requiredCredentials` 生成凭据字段。
 * @param info - 交易所能力。
 * @param mode - live 或 testnet；环境变量默认值跟着模式走。
 * @returns 界面字段(必填项来自 ccxt)。
 */
export function credentialFieldsOf(info: CcxtExchangeInfo, mode: CcxtExecutorMode = 'live'): ExchangeCredentialField[] {
  return info.requiredCredentials
    .map((key) => CREDENTIAL_FIELDS[key] ?? { key, label: key, required: true, secret: true })
    .map((field) => ({ ...field, env: credentialEnvOf(info, mode, field.key) }));
}

/** provider 造默认凭据存储的入口（由宿主经 `ctx.invest` / 执行器作用域注入）。 */
export type CredentialStoreFactory = (options: CredentialStoreOptions) => ProviderCredentials;

/**
 * 一个交易所的凭据面：live 与 testnet 各自一组环境变量、各自一条记录。
 *
 * 记录按连接 id（受管账户与连接共用）存；记录里没有的字段落到环境变量。这样
 * 「`.env` 里已经有一把 Key」与「用户在界面上按账户又配了一把」可以共存。
 * @param info - 交易所能力。
 * @param credentialStore - 宿主注入的默认存储工厂。
 * @returns provider 自己的凭据读写面。
 */
export function ccxtCredentials(
  info: CcxtExchangeInfo,
  credentialStore: CredentialStoreFactory,
): ProviderCredentials {
  // 宿主会小写、替换符号并截断到 64 字符。散列原始身份，避免不同连接写到同一记录。
  const storeFor = (mode: CcxtExecutorMode) => credentialStore({
    scope: 'dsh-invest-provider-ccxt',
    fields: credentialFieldsOf(info, mode),
    idOf: (target) => 'c' + createHash('sha256')
      .update(JSON.stringify([info.id, mode, target.connectionId ?? target.id]))
      .digest('hex').slice(0, 63),
  });
  const stores = { live: storeFor('live'), testnet: storeFor('testnet') };
  const pick = (mode: string): ProviderCredentials => {
    if (mode !== 'live' && mode !== 'testnet') throw new Error('ccxt-invalid-credential-mode');
    return stores[mode];
  };
  return {
    read: async (target) => pick(target.mode).read(target),
    write: async (target, values) => pick(target.mode).write(target, values),
    remove: async (target) => pick(target.mode).remove(target),
    describe: async (target) => pick(target.mode).describe?.(target) ?? [],
  };
}

/** SDK 规定这是构造后第一次调用。开关缺失或失败时禁止继续探测、交易或订阅。 */
export async function enableSandbox(exchange: CcxtExchangeLike): Promise<void> {
  try {
    if (typeof exchange.setSandboxMode !== 'function') throw new Error();
    await exchange.setSandboxMode(true);
  } catch {
    try { await exchange.close?.(); } catch { /* 丢弃不可用的实例。 */ }
    throw new Error('ccxt-sandbox-unavailable');
  }
}

/** 能力目录:即使探针失败，界面也要能按它逐项显示。 */
const CAPABILITY_CATALOG = [
  { id: CCXT_CAPABILITIES.spotData, label: 'Spot market data', kind: 'data' as const, market: 'spot' },
  { id: CCXT_CAPABILITIES.perpData, label: 'Perp market data', kind: 'data' as const, market: 'perp' },
  { id: CCXT_CAPABILITIES.spotAccount, label: 'Spot account', kind: 'account' as const, market: 'spot' },
  { id: CCXT_CAPABILITIES.perpAccount, label: 'Perp account', kind: 'account' as const, market: 'perp' },
] as const;

/** `probe` 交给 `cards` 的元数据；只活在这一次连接流程里，不落盘。 */
interface CcxtProbeMeta {
  readonly spot: boolean;
  readonly perp: boolean;
}

/**
 * 核心的 `EgressFetch` → ccxt 的 fetch 形状。
 *
 * 适配器拿到的是**已经按连接/代理选好**的出站面；ccxt 只要 `ok/status/json/text`。
 * @param fetch - 核心出站面。
 * @returns ccxt fetch。
 */
export function ccxtFetchOf(fetch: EgressFetch): CcxtFetch {
  return async (url, init) => {
    const response = await fetch(url, init as {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
    });
    return {
      ok: response.ok,
      status: response.status,
      json: () => response.json(),
      text: () => response.text(),
      headers: {},
    };
  };
}

/** 只看非空的凭据。 */
export function credentialConfig(info: CcxtExchangeInfo, credentials: Readonly<Record<string, string>>): Record<string, string> {
  const config: Record<string, string> = {};
  for (const [key, value] of Object.entries(credentials)) {
    if (info.requiredCredentials.includes(key) && typeof value === 'string' && value.trim() !== '') config[key] = value.trim();
  }
  return config;
}

/** 认证/权限类失败；其余归到「连不上」。 */
function isAuthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /api.?key|signature|unauthori[sz]ed|authentication|permission|invalid key|forbidden|401|403/i.test(message);
}

/** 一个失败能力的简写。 */
function unavailable(
  id: string,
  message: string,
  state?: ExchangeCapabilitySettings['state'],
): ExchangeProbeCapability {
  return {
    id,
    available: false,
    ...(state === undefined ? {} : { state }),
    message,
  };
}

/**
 * 造一个 ccxt 交易所适配器。
 * @param info - 发现阶段读到的静态能力。
 * @param options - 加载器（测试注入）。
 * @returns `ExchangeAdapter`。
 */
export function createCcxtExchangeAdapter(
  info: CcxtExchangeInfo,
  options: { readonly load?: CcxtLoader; readonly credentialStore?: CredentialStoreFactory } = {},
): ExchangeAdapter {
  const load = options.load ?? loadCcxtExchange;
  const label = info.id.charAt(0).toUpperCase() + info.id.slice(1);

  const modes = ccxtExecutorModes(info);
  /*
   * 适配器要声明它那一组市场里的**全部**执行器 id，paper 也算：manifest 的
   * execution facet 把 paper 与 live/testnet 放进同一份切面，校验会逐条核对
   * 「facet 会创建的 id 都在 adapter.executorIds 里」。
   */
  const declaredModes: readonly string[] = ['paper', ...modes];
  return {
    id: info.id,
    label,
    modes,
    /*
     * 每个可注册的市场身份 × 每个模式一条；settle 未知 / future / option 不产生 id。
     * 这里与 manifest 共用 `canonicalMarketKeyOf`，否则适配器会声明一条 manifest
     * 永远不会创建的执行器。
     */
    executorIds: info.marketTypes.flatMap((marketType) => {
      const marketKey = canonicalMarketKeyOf(marketType);
      return marketKey === undefined
        ? []
        : declaredModes.map((mode) => executorIdFor(info.id, marketKey, mode as never));
    }),
    credentialFields: credentialFieldsOf(info, 'live'),
    // 全局配置卡只有 live 一套前缀；testnet 连接没有对应的卡片，不提示。
    dataProviderIds: { live: `ccxt-${info.id}` },
    ...(options.credentialStore === undefined
      ? {}
      : { credentials: ccxtCredentials(info, options.credentialStore) }),
    capabilities: CAPABILITY_CATALOG.map((capability) => ({ ...capability })),

    async probe(input: ExchangeProbeInput): Promise<ExchangeProbeResult> {
      const credentials = credentialConfig(info, input.credentials);
      let exchange;
      try {
        if (!modes.includes(input.mode)) throw new Error('ccxt-mode-unavailable');
        exchange = await load(info.id, ccxtFetchOf(input.fetch), {
          ...credentials,
          ...(input.mode === 'testnet' ? { sandbox: true } : {}),
        });
        if (input.mode === 'testnet') await enableSandbox(exchange);
      } catch {
        const message = input.mode === 'testnet' ? 'ccxt-sandbox-unavailable' : '无法加载交易所，可能没有 ccxt 或配置不可用';
        return {
          capabilities: CAPABILITY_CATALOG.map((capability) => unavailable(capability.id, message)),
        };
      }

      let markets: readonly import('./venue.ts').CcxtMarket[] = [];
      try {
        if (exchange.markets === undefined && typeof exchange.loadMarkets === 'function') {
          await exchange.loadMarkets();
        }
        markets = Object.values(exchange.markets ?? {});
      } catch {
        const message = '行情目录不可用';
        return {
          capabilities: CAPABILITY_CATALOG.map((capability) => unavailable(
            capability.id,
            message,
            capability.kind === 'account' ? 'unreachable' : undefined,
          )),
        };
      }

      const spot = markets.some((market) => market.spot === true);
      const perp = markets.some((market) => market.contract === true || market.swap === true);
      const hasOHLCV = exchange.has?.['fetchOHLCV'] === true || exchange.has?.['fetchOHLCV'] === 'emulated';
      const capabilities: ExchangeProbeCapability[] = [];

      for (const market of ['spot', 'perp'] as const) {
        const present = market === 'spot' ? spot : perp;
        if (present && hasOHLCV) {
          capabilities.push({ id: `${market}-data`, available: true });
        } else {
          capabilities.push(unavailable(
            `${market}-data`,
            present ? '该交易所不支持 K 线接口' : `该交易所没有 ${market} 市场`,
          ));
        }
      }

      const withCredentials = info.requiredCredentials.length > 0 && info.requiredCredentials.every((key) => !!credentials[key]);
      /*
       * 账户能力是交易所级的,只探一次。逐市场各调一次 fetchBalance 会把私有端点
       * 的配额翻倍,而且两边的失败原因本来就会一样。
       */
      type AccountAnswer = { readonly ok: true } | { readonly ok: false; readonly state: 'unauthorized' | 'unreachable'; readonly message: string };
      let account: AccountAnswer | undefined;
      if (withCredentials) {
        if (typeof exchange.fetchBalance !== 'function') {
          account = { ok: false, state: 'unauthorized', message: 'ccxt 未提供 fetchBalance' };
        } else {
          try {
            await exchange.fetchBalance();
            account = { ok: true };
          } catch (error) {
            account = {
              ok: false,
              state: isAuthError(error) ? 'unauthorized' : 'unreachable',
              message: isAuthError(error) ? 'ccxt-unauthorized' : 'ccxt-unreachable',
            };
          }
        }
      }

      for (const market of ['spot', 'perp'] as const) {
        const present = market === 'spot' ? spot : perp;
        const id = `${market}-account`;
        if (!present) {
          capabilities.push(unavailable(id, `该交易所没有 ${market} 市场`));
        } else if (!withCredentials) {
          capabilities.push(unavailable(id, '需要 API Key', 'unauthorized'));
        } else if (account === undefined || !account.ok) {
          capabilities.push(unavailable(
            id,
            account?.message ?? '账户探针不可用',
            account?.state ?? 'unauthorized',
          ));
        } else {
          capabilities.push({ id, available: true, state: 'connected' });
        }
      }

      const meta: CcxtProbeMeta = { spot, perp };
      return { capabilities, meta };
    },

    cards(input: ExchangeCardsInput): {
      readonly accounts: readonly import('dsh-invest').ExchangeAccountSpec[];
      readonly sources: readonly ExchangeSourceSpec[];
    } {
      const meta = input.probeMeta as CcxtProbeMeta | undefined;
      const accounts: import('dsh-invest').ExchangeAccountSpec[] = [];
      const sources: ExchangeSourceSpec[] = [];
      for (const capability of input.capabilities) {
        if (!capability.available) continue;
        const market = capability.market === 'perp' ? 'perp' as const : 'spot' as const;
        if (meta !== undefined && (market === 'spot' ? !meta.spot : !meta.perp)) continue;
        const marketKey = marketTypeOfKind(info, market);
        if (marketKey === undefined) continue;
        const suffix = market === 'spot' ? 'Spot' : 'Perp';
        if (capability.kind === 'account') {
          accounts.push({
            market,
            label: `${input.label} · ${suffix}`,
            executorId: executorIdFor(info.id, marketKey, input.mode),
            state: 'connected',
          });
        } else if (capability.kind === 'data' && input.mode === 'live') {
          sources.push({
            market,
            label: `${input.label} · ${suffix}`,
            baseUrl: info.apiUrl,
          });
        }
      }
      return { accounts, sources };
    },

    venue(source: ExchangeSourceSettings): Venue | undefined {
      const marketKey = marketTypeOfKind(info, source.market === 'perp' ? 'perp' : 'spot');
      if (marketKey === undefined) return undefined;
      // 派生源的 id 是 `okx_spot_<connection>`;ccxt 交易所 id 仍是 `okx`。
      return ccxtVenue({
        id: source.id,
        exchange: info.id,
        market: marketKey,
      });
    },
  };
}
