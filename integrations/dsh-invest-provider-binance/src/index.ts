// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口:把 Binance 的七个面注册进 dsh-invest 的微内核。
 *
 * 核心不认识 `klines` / `exchangeInfo` / `PERPETUAL`,也不知道 HMAC 签名怎么拼;
 * 它只提供注册面。缺了这个包,图表里没有 `BINANCE`,交易账户页没有
 * Binance 适配器,行情湖也没有 `binance:spot|linear-usdt|inverse-btc` 这几格,标的详情没有盘口。
 *
 * 本模块**不** value-import 核心,也不被核心 import —— 两侧只共享类型契约。
 *
 * @module dsh-invest-provider-binance
 */

import type {
  CredentialStoreFactory,
  EgressFetch,
  ProviderConfigBackend,
  ProviderConfigField,
  ExecutionFacet,
  ExecutionMode,
  ExecutorScope,
  InvestHostCtx,
  TradingAccount,
} from 'dsh-invest';
import { executorIdOf } from 'dsh-invest/identity';
import type { BinanceFetch } from './host/binance-rest.ts';
import { createBinanceExecutor } from './host/binance-spot.ts';
import { createBinanceFuturesExecutor } from './host/binance-futures.ts';
import { createBinanceCoinmExecutor } from './host/binance-coinm.ts';
import { createBinanceSpotPaperExecutor } from './host/binance-spot-paper.ts';
import { createBinanceCoinmPaperExecutor } from './host/binance-coinm-paper.ts';
import { createBinanceUsdmPaperExecutor } from './host/binance-usdm-paper.ts';
import { createBinanceOnlineFunding } from './host/binance-online-funding.ts';
import { createBinancePaperPublic } from './host/binance-paper-public.ts';
import { createBinancePaperAccountData } from './host/binance-paper-account.ts';
import { BINANCE_CREDENTIAL_FIELDS, createBinanceExchange } from './host/binance-exchange.ts';
import { binanceCredentialFields, binanceCredentials } from './host/binance-credentials.ts';
import { SPOT_PREFIXES } from './host/binance-spot.ts';
import { FUTURES_PREFIXES } from './host/binance-futures.ts';
import { COINM_PREFIXES } from './host/binance-coinm.ts';
import { INVERSE_MARKET, LINEAR_MARKET, SPOT_MARKET } from './shared/market.ts';
import {
  EXECUTION_MARKETS,
  EXECUTION_MODES,
  PLUGIN_NAME,
  binanceExecutorId,
  binanceModesFor,
} from './shared/descriptor.ts';
import { binanceManifests } from './shared/manifest.ts';
import { createBinancePrivateStream } from './host/private-stream.ts';
import { BINANCE_TOP_TICKERS_DATASET, createTopTickersDataset } from './host/top-tickers.ts';
import { createPremiumIndexDataset } from './host/premium-index.ts';

/** 本次 apply 的 logger;宿主没提供时退回 console 后备。 */
function logOf(ctx: unknown, name: string): { warn(message: string): void; info(message: string): void } {
  const source = (ctx as { logger?: unknown } | undefined)?.logger;
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof source === 'function') {
    try {
      named = (source as (n?: string) => { warn?(message: string): void; info?(message: string): void })(name);
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[${name}] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[${name}] ${message}`); },
  };
}

/**
 * 在 `ctx.effect` 里注册；effect 在回调之后抛错时显式撤销，避免注册活过插件生命周期。
 * @param ctx - 宿主 context（只需要 effect）。
 * @param label - effect 的诊断名。
 * @param register - 实际注册；返回值就是它的 disposer。
 */
function registerVenueEffect(
  ctx: { effect(callback: () => (() => void) | void, label: string): unknown },
  label: string,
  register: () => (() => void) | undefined,
): void {
  let dispose: (() => void) | undefined;
  try {
    ctx.effect(() => {
      dispose = register();
      return dispose;
    }, label);
  } catch (error) {
    if (typeof dispose === 'function') dispose();
    throw error;
  }
}

/** 插件名(宿主 loader 诊断用)。 */
export const name = PLUGIN_NAME;

/** 行情源走静态注册面；其余面随 manifest 一起注册。 */
export const inject = ['invest'];

/**
 * 把执行器的工作区出站面折成 Binance REST 的形状。
 *
 * 每次下单/probe 都重新取一次 `egress`:代理是用户随时会改的设置。
 * @param scope - 工作区作用域。
 * @returns `fetchOf`。
 */
function fetchOf(scope: ExecutorScope): (account: TradingAccount) => Promise<BinanceFetch> {
  return async (account) => {
    const egress: EgressFetch = await scope.egress(account.connectionId);
    return async (url, init) => {
      const response = await egress(url, init);
      return { ok: response.ok, status: response.status, json: () => response.json() };
    };
  };
}

/** 现货执行器（paper 走本地账本，testnet/live 共用一个实现）。 */
type PaperDataReader = () => Promise<{ readonly apiKey: string; readonly apiSecret: string } | undefined>;

function spotExecutor(
  mode: ExecutionMode,
  scope: ExecutorScope,
  credentials?: import('dsh-invest').ProviderCredentials,
  paperData?: PaperDataReader,
) {
  if (mode === 'paper') {
    return createBinanceSpotPaperExecutor({
      scope,
      id: binanceExecutorId('paper', SPOT_MARKET),
      venue: 'binance',
      now: scope.now,
      publicData: createBinancePaperPublic({
        egress: () => scope.egress(),
        kind: 'spot',
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      }),
      accountData: createBinancePaperAccountData({
        egress: () => scope.egress(),
        kind: 'spot',
        ...(paperData === undefined ? {} : { credentials: paperData }),
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      }),
    });
  }
  return {
    ...createBinanceExecutor({
      fetchOf: fetchOf(scope),
      now: scope.now,
      ...(credentials === undefined ? {} : { credentials }),
    }),
    id: binanceExecutorId(mode, SPOT_MARKET),
    venue: 'binance',
    marketType: SPOT_MARKET,
    accountKind: 'cash' as const,
    supportsLeverage: false,
    supportsShort: false,
    credentialFields: binanceCredentialFields(mode, SPOT_PREFIXES),
    settlementDays: 0,
    description: { zh: 'Binance 现货（testnet/live）', en: 'Binance spot (testnet/live)' },
    mode,
    modes: [mode],
  };
}

/** USDⓈ-M 执行器；id 的市场段是 `linear-usdt`。 */
function usdmExecutor(
  mode: ExecutionMode,
  scope: ExecutorScope,
  credentials?: import('dsh-invest').ProviderCredentials,
  paperData?: PaperDataReader,
) {
  if (mode === 'paper') {
    return createBinanceUsdmPaperExecutor({
      scope,
      id: binanceExecutorId('paper', LINEAR_MARKET),
      venue: 'binance',
      now: scope.now,
      onlineFunding: createBinanceOnlineFunding({
        egress: () => scope.egress(),
        kind: 'usdm',
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      }),
      publicData: createBinancePaperPublic({
        egress: () => scope.egress(),
        kind: 'usdm',
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      }),
      accountData: createBinancePaperAccountData({
        egress: () => scope.egress(),
        kind: 'usdm',
        ...(paperData === undefined ? {} : { credentials: paperData }),
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      }),
    });
  }
  return {
    ...createBinanceFuturesExecutor({
      fetchOf: fetchOf(scope),
      now: scope.now,
      ...(scope.connect === undefined ? {} : { connectOf: scope.connect }),
      ...(credentials === undefined ? {} : { credentials }),
    }),
    id: binanceExecutorId(mode, LINEAR_MARKET),
    venue: 'binance',
    marketType: LINEAR_MARKET,
    accountKind: 'derivative' as const,
    supportsLeverage: true,
    supportsShort: true,
    settleCurrency: 'USDT',
    credentialFields: binanceCredentialFields(mode, FUTURES_PREFIXES),
    settlementDays: 0,
    description: { zh: 'Binance USDⓈ-M 永续（testnet/live）', en: 'Binance USDⓈ-M perpetual (testnet/live)' },
    mode,
    modes: [mode],
  };
}

/** COIN-M 反向永续执行器（paper 走本地账本，币本位记账；id 段 `inverse-btc`）。 */
function coinmExecutor(
  mode: ExecutionMode,
  scope: ExecutorScope,
  credentials?: import('dsh-invest').ProviderCredentials,
  paperData?: PaperDataReader,
) {
  if (mode === 'paper') {
    return createBinanceCoinmPaperExecutor({
      scope,
      id: binanceExecutorId('paper', INVERSE_MARKET),
      venue: 'binance',
      now: scope.now,
      onlineFunding: createBinanceOnlineFunding({
        egress: () => scope.egress(),
        kind: 'coinm',
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      }),
      publicData: createBinancePaperPublic({
        egress: () => scope.egress(),
        kind: 'coinm',
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      }),
      accountData: createBinancePaperAccountData({
        egress: () => scope.egress(),
        kind: 'coinm',
        ...(paperData === undefined ? {} : { credentials: paperData }),
        ...(scope.warn === undefined ? {} : { warn: scope.warn }),
      }),
    });
  }
  return {
    ...createBinanceCoinmExecutor({
      fetchOf: fetchOf(scope),
      now: scope.now,
      ...(credentials === undefined ? {} : { credentials }),
    }),
    id: binanceExecutorId(mode, INVERSE_MARKET),
    venue: 'binance',
    marketType: INVERSE_MARKET,
    accountKind: 'derivative' as const,
    supportsLeverage: true,
    supportsShort: true,
    settleCurrency: 'BTC',
    credentialFields: binanceCredentialFields(mode, COINM_PREFIXES),
    settlementDays: 0,
    description: { zh: 'Binance COIN-M 反向永续（paper/testnet/live）', en: 'Binance COIN-M inverse perpetual (paper/testnet/live)' },
    mode,
    modes: [mode],
  };
}

/**
 * 合并后的单份执行切面：一个身份、三个市场，模式按市场收窄。
 *
 * 导出给一致性测试：它需要与 `apply()` 注册的**同一份**参数，而不是为了跑
 * `describeVenue` 再手搓一份空 execution（空构造会放过投影缺陷）。
 * @returns 执行切面。
 */
/**
 * 日线变体：`paper:binance:spot:1d`，只读 `binance/spot` 的 1d 序列。
 *
 * 与 `binanceExecutionFacet` 分开：它只声明 paper、只覆盖现货，执行器的身份
 * 是 `binance-1d`，行情仍从 `binance` 读。
 * @returns 只含 paper 的执行切面。
 */
export function binanceDailyExecutionFacet(): ExecutionFacet {
  return {
    perMarket: true,
    caps: {
      modes: ['paper'],
      markets: [SPOT_MARKET, LINEAR_MARKET, INVERSE_MARKET],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    },
    credential: [],
    modesFor: () => ['paper'],
    executorId: (mode, one) => executorIdOf(mode, 'binance', `${one}:1d`),
    createIn: (mode, one, scope) => {
      const id = `${mode}:binance:${one}:1d`;
      const common = { scope, id, venue: 'binance', dataVenue: 'binance', timeframe: '1d', now: scope.now } as const;
      if (one === SPOT_MARKET) {
        return createBinanceSpotPaperExecutor({
          ...common,
          publicData: createBinancePaperPublic({
            egress: () => scope.egress(),
            kind: 'spot',
            ...(scope.warn === undefined ? {} : { warn: scope.warn }),
          }),
        });
      }
      if (one === LINEAR_MARKET) {
        return createBinanceUsdmPaperExecutor({
          ...common,
          onlineFunding: createBinanceOnlineFunding({
            egress: () => scope.egress(),
            kind: 'usdm',
            ...(scope.warn === undefined ? {} : { warn: scope.warn }),
          }),
          publicData: createBinancePaperPublic({
            egress: () => scope.egress(),
            kind: 'usdm',
            ...(scope.warn === undefined ? {} : { warn: scope.warn }),
          }),
        });
      }
      if (one === INVERSE_MARKET) {
        return createBinanceCoinmPaperExecutor({
          ...common,
          onlineFunding: createBinanceOnlineFunding({
            egress: () => scope.egress(),
            kind: 'coinm',
            ...(scope.warn === undefined ? {} : { warn: scope.warn }),
          }),
          publicData: createBinancePaperPublic({
            egress: () => scope.egress(),
            kind: 'coinm',
            ...(scope.warn === undefined ? {} : { warn: scope.warn }),
          }),
        });
      }
      throw new Error(`binance-1d: 不认识的市场 ${one}`);
    },
  };
}

export function binanceExecutionFacet(
  credentialStore?: CredentialStoreFactory,
  paperData?: PaperDataReader,
): ExecutionFacet {
  const credentialsFor = (prefixes: typeof SPOT_PREFIXES) =>
    credentialStore === undefined ? undefined : binanceCredentials(credentialStore, prefixes);
  return {
    perMarket: true,
    caps: {
      modes: [...EXECUTION_MODES],
      markets: [...EXECUTION_MARKETS],
      methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
    },
    credential: BINANCE_CREDENTIAL_FIELDS,
    adapter: createBinanceExchange(credentialStore === undefined ? {} : { credentialStore }),
    executorId: binanceExecutorId,
    // 按市场解析可用模式，三类市场都提供本地模拟。
    modesFor: binanceModesFor,
    createIn(mode, market, scope) {
      if (market === SPOT_MARKET) return spotExecutor(mode, scope, credentialsFor(SPOT_PREFIXES), paperData);
      if (market === LINEAR_MARKET) return usdmExecutor(mode, scope, credentialsFor(FUTURES_PREFIXES), paperData);
      if (market === INVERSE_MARKET) return coinmExecutor(mode, scope, credentialsFor(COINM_PREFIXES), paperData);
      throw new Error(`binance: 不认识的市场 ${market}`);
    },
  };
}

/**
 * 全局 API Key 的 provider 配置（live / testnet 各一张卡）。
 *
 * 与 ccxt 同一条：值写进 DSH 官方凭据域，覆盖启动环境；账户/连接仍可按 id 覆盖。
 * @param ctx - 宿主 context。
 */
/**
 * 读 paper 的只读账户凭据（`BINANCE_PAPER_API_KEY` / `BINANCE_PAPER_API_SECRET`）。
 *
 * 只用于费率/杠杆/保证金读取，不参与下单；没配就返回 undefined，paper 用 preset。
 * @param ctx - 宿主 context。
 * @returns 只读 Key；没有时 undefined。
 */
async function readPaperDataCredentials(
  ctx: InvestHostCtx,
): Promise<{ readonly apiKey: string; readonly apiSecret: string } | undefined> {
  const seam = ctx.invest.credentials;
  if (seam === undefined) return undefined;
  const [apiKey, apiSecret] = await Promise.all([
    seam.resolve('BINANCE_PAPER_API_KEY'),
    seam.resolve('BINANCE_PAPER_API_SECRET'),
  ]);
  if (apiKey?.value === undefined || apiKey.value === '' || apiSecret?.value === undefined || apiSecret.value === '') {
    return undefined;
  }
  return { apiKey: apiKey.value, apiSecret: apiSecret.value };
}

function registerProviderConfigs(ctx: InvestHostCtx, log: ReturnType<typeof logOf>): void {
  if (typeof ctx.invest.provideProviderConfig !== 'function' || ctx.invest.credentials === undefined) return;
  const seam = ctx.invest.credentials;
  const variants = [
    { id: 'binance', label: { zh: 'Binance · 实盘', en: 'Binance · live' }, prefix: SPOT_PREFIXES.live },
    { id: 'binance-testnet', label: { zh: 'Binance · 测试网', en: 'Binance · testnet' }, prefix: SPOT_PREFIXES.testnet },
    { id: 'binance-paper-data', label: { zh: 'Binance · paper 只读', en: 'Binance · paper read-only' }, prefix: 'BINANCE_PAPER' },
  ] as const;
  for (const variant of variants) {
    const fields: ProviderConfigField[] = [
      { key: 'apiKey', label: { zh: 'API Key', en: 'API Key' }, kind: 'secret', env: `${variant.prefix}_API_KEY` },
      { key: 'apiSecret', label: { zh: 'API Secret', en: 'API Secret' }, kind: 'secret', env: `${variant.prefix}_API_SECRET` },
    ];
    const backend: ProviderConfigBackend = {
      id: variant.id,
      label: variant.label,
      plugin: PLUGIN_NAME,
      fields,
      async read(workspaceRoot) {
        const [apiKey, apiSecret] = await Promise.all(
          fields.map((field) => seam.resolve(field.env!, workspaceRoot)),
        );
        return { apiKey: apiKey?.value ?? '', apiSecret: apiSecret?.value ?? '' };
      },
      async write(values, workspaceRoot) {
        for (const field of fields) {
          const value = values[field.key];
          if (typeof value !== 'string' || value.trim() === '') continue;
          await seam.set(field.env!, value.trim());
        }
        const [apiKey, apiSecret] = await Promise.all(
          fields.map((field) => seam.resolve(field.env!, workspaceRoot)),
        );
        return { apiKey: apiKey?.value ?? '', apiSecret: apiSecret?.value ?? '' };
      },
    };
    try {
      ctx.effect(() => ctx.invest.provideProviderConfig(backend), `binance:config:${variant.id}`);
    } catch (error) {
      log.warn(`配置 ${variant.id} 未注册:${String(error)}`);
    }
  }
}

/**
 * 插件入口。
 *
 * 任一服务缺席都不该把宿主启动链拖下去：行情面随 manifest 注册，其余能力
 * 由 manifest 的切面声明。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  const log = logOf(ctx, 'dsh-invest-provider-binance');
  registerProviderConfigs(ctx, log);
  registerVenueEffect(
    ctx,
    'binance:venues',
    () => {
      const credentialStore = typeof ctx.invest.credentialStore === 'function'
        ? (options: Parameters<NonNullable<typeof ctx.invest.credentialStore>>[0]) => ctx.invest.credentialStore!(options)
        : undefined;
      const privateStream = credentialStore === undefined
        ? undefined
        : createBinancePrivateStream({
          credentials: binanceCredentials(credentialStore, FUTURES_PREFIXES),
          warn: (message) => log.warn(message),
        });
      return ctx.invest.provideVenues(binanceManifests(
        binanceExecutionFacet(credentialStore, () => readPaperDataCredentials(ctx)),
        undefined,
        privateStream,
      ).map((manifest) => ({ ...manifest, plugin: PLUGIN_NAME })));
    },
  );

  // 首页加密两榜：一次 24h ticker 全量，按币种去重后排序。
  ctx.effect(() => {
    if (typeof ctx.invest.provideDatasets !== 'function') return undefined;
    return ctx.invest.provideDatasets([
      { ...createTopTickersDataset(), plugin: PLUGIN_NAME },
      { ...createPremiumIndexDataset(), plugin: PLUGIN_NAME },
    ]);
  }, 'binance:datasets');

  if (typeof ctx.invest.provideSceneBinding === 'function') {
    ctx.effect(() => {
      // 成交额与涨幅两榜。涨幅榜的市值列 Binance 没有，消费端按实际数据隐藏该列。
      const disposers = [
        'home:ranking:dsh-invest-home.crypto-volume',
        'home:ranking:dsh-invest-home.crypto-gainers',
      ].map((scene) => ctx.invest.provideSceneBinding!({
        scene,
        sceneVersion: 1,
        source: BINANCE_TOP_TICKERS_DATASET,
        plugin: PLUGIN_NAME,
      }));
      return () => {
        for (const dispose of disposers) {
          if (typeof dispose === 'function') dispose();
        }
      };
    }, 'binance:scene');
  }
}
