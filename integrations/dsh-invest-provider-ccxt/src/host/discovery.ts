// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 运行时发现 ccxt 导出的交易所 id 清单。
 *
 * ccxt 写在 `dependencies`,但这里不静态 import 它:变量说明符让 TypeScript 不解析
 * 它的类型、esbuild 也不把它打进产物,同时给 E2E 留出换成 mock 模块的位置。
 *
 * 失败语义是「抛一句可读的话」,由调用方只告警:发现失败不该让插件挂掉。
 *
 * @module dsh-invest-provider-ccxt/host/discovery
 */

import { marketKey } from 'dsh-invest/identity';
import { exchangeIdOfVenue, SOURCES } from '../shared/descriptor.ts';

/** 结算币未知时的后缀（与 venue 的规范 marketType 同一约定）。 */
const UNKNOWN_SETTLE = 'unknown';

/** 交易所清单加载器;测试注入,缺省动态 import('ccxt')。 */
export type ExchangeListLoader = () => Promise<unknown>;

/** 默认加载器:说明符是变量,ccxt 因此既不进类型图也不进产物。 */
async function loadCcxtExchanges(): Promise<unknown> {
  // 与 venue 的加载器共用同一个测试缝:E2E 指向 mock 模块时,发现与取数必须看到同一份表。
  const specifier = process.env.DSH_INVEST_CCXT_MODULE ?? 'ccxt';
  return import(specifier);
}

/**
 * 从加载结果里取出承载 exchanges 清单的那一层记录。
 *
 * Node 的 CJS 互操作会把 `module.exports` 挂在 `default` 上,而 ccxt 自己也可能被
 * 直接以命名空间形状加载 —— 两种都要认,否则同一份 ccxt 在不同运行时下行为不同。
 * 返回整层记录而不只是数组:构造函数按交易所 id 挂在同一层上。
 */
function namespaceOf(module: unknown): Record<string, unknown> | undefined {
  if (typeof module !== 'object' || module === null) return undefined;
  const record = module as Record<string, unknown>;
  const interop = record['default'];
  if (typeof interop === 'object' && interop !== null) {
    const table = (interop as Record<string, unknown>)['exchanges'];
    // 仅在确实有这一项时才取它;否则回落到顶层,免得 default 是空壳时误判形状。
    if (table !== undefined) return interop as Record<string, unknown>;
  }
  return record;
}

/**
 * 把 exchanges 清单归一成交易所 id。
 *
 * 只收非空字符串,并 trim、转小写、去重保序:这些 id 会直接变成 venue id 与设置里的
 * 键,大小写或空白差异会注册出两个指向同一交易所的源。
 *
 * @throws 清单不是数组或为空时抛可读错误。
 */
function normalizedIdsOf(table: unknown): readonly string[] {
  if (!Array.isArray(table)) {
    throw new Error('ccxt 没有导出 exchanges 清单(是否已安装 ccxt?)');
  }

  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of table as readonly unknown[]) {
    // 单条坏数据不代表整张表不可用:跳过它,别让一个 null 丢掉全部交易所。
    if (typeof entry !== 'string') continue;
    const id = entry.trim().toLowerCase();
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }

  // 空清单多半是装错了包或版本过旧;静默返回空数组会让调用方以为「ccxt 只有 curated 那几个」。
  if (ids.length === 0) {
    throw new Error('ccxt 的 exchanges 清单里没有可用的交易所 id(是否已安装 ccxt?)');
  }
  return ids;
}

/**
 * 读出 ccxt 的交易所 id 清单。
 *
 * @param load - 清单加载器;缺省动态加载 ccxt。
 * @returns 归一化后的交易所 id 清单。
 * @throws 加载结果形状不认或清单为空时抛可读错误。
 */
export async function discoverExchangeIds(load?: ExchangeListLoader): Promise<readonly string[]> {
  const module = await (load ?? loadCcxtExchanges)();
  return normalizedIdsOf(namespaceOf(module)?.['exchanges']);
}

/**
 * ccxt `has` 里属于执行切面的那组旗标。
 *
 * ccxt 的值可能是 `true` / `'emulated'` / `false`；`'emulated'` 表示 ccxt 自己用
 * 别的端点拼出来，能力上算有，所以在发现阶段已经折算成 boolean。
 */
export interface CcxtExecutionHas {
  readonly createOrder: boolean;
  readonly createStopOrder: boolean;
  readonly createStopLimitOrder: boolean;
  readonly createStopMarketOrder: boolean;
  readonly createTakeProfitOrder: boolean;
  readonly createTrailingPercentOrder: boolean;
  readonly createPostOnlyOrder: boolean;
  readonly cancelOrder: boolean;
  readonly fetchBalance: boolean;
  readonly fetchPositions: boolean;
  readonly fetchOrders: boolean;
  readonly fetchMyTrades: boolean;
  readonly setLeverage: boolean;
  readonly setMarginMode: boolean;
}

/** 一个交易所的静态能力(不联网)。 */
export interface CcxtExchangeInfo {
  readonly id: string;
  /** ccxt 原始 timeframe key(1m/1h/1d…),由 catalog 映射成 Vela 写法。 */
  readonly timeframes: readonly string[];
  /** ccxt `has.fetchOHLCV` 是否可用(true 或 'emulated' 都算可用)。 */
  readonly hasFetchOHLCV: boolean;
  /** ccxt `has.watchOHLCV` 是否可用：为 true 时才声明原生 bars 推送。 */
  readonly hasWatchOHLCV?: boolean;
  /** ccxt `has.watchTicker`；只有 true 时才出现在 `stream.caps.channels`。 */
  readonly hasWatchTicker?: boolean;
  /** ccxt `has.watchTrades`；只有 true 时才出现在 `stream.caps.channels`。 */
  readonly hasWatchTrades?: boolean;
  /** ccxt `has.watchOrderBook`；只有 true 时才声明 orderbook 推送。 */
  readonly hasWatchOrderBook?: boolean;
  readonly hasWatchMarkPrice?: boolean;
  readonly hasWatchFundingRate?: boolean;
  readonly hasWatchLiquidations?: boolean;
  readonly hasWatchBidsAsks?: boolean;
  readonly hasWatchBalance?: boolean;
  readonly hasWatchOrders?: boolean;
  readonly hasWatchPositions?: boolean;
  readonly hasWatchMyTrades?: boolean;
  /** ccxt `has.sandbox`:能否切 testnet。 */
  readonly sandbox: boolean;
  /**
   * 这家交易所**本 provider 能注册**的市场身份（`spot` / `linear-usdt` / `inverse-usd` …），
   * 已去重并按字典序排序。空集合 = 只有 future / option，本 provider 一个都不声明。
   *
   * 它来自 ccxt **静态**元数据（`options.fetchMarkets.types` / `options.defaultSubType`
   * / `options.defaultSettle`，缺这些时退回 `has` 旗标）。不联网读不到市场表，所以
   * 结算币未知时后缀是 `unknown`；这是诚实的「不知道」，不是默认 USDT。
   *
   * future / option 不在这里：它们的 expiry / strike 只有 `loadMarkets` 之后才有，
   * 静态注册只能给出半张表（见 `shared/manifest` 的模块注释）。
   *
   * 运行环境的 ccxt 形状若只暴露 `has.fetchOHLCV`/`has.sandbox`、没有任何市场族旗标，
   * 这里退到 `['spot']`（ccxt unified 的缺省市场）；声明了却只有 future / option 时
   * 保持空集合 —— 不能把「不注册的市场」猜成现货。
   */
  readonly marketTypes: readonly string[];
  /**
   * 本 provider 是否注册现货市场（取自 {@link marketTypes}）。
   */
  readonly spot: boolean;
  /**
   * 是否有任何非现货市场身份（含 settle 未知的永续，它们会出现在 {@link marketTypes}
   * 里但未必注册；future / option 不算）。
   *
   * 只用于能力目录/诊断；执行器与湖按 {@link marketTypes} 逐市场注册。
   */
  readonly perp: boolean;
  /**
   * 执行切面的能力来源：`shared/manifest` 的 `caps.methods` 由它投影。
   *
   * 没声明的能力不进 `/executors`，而不是列出一条下单时才失败的条目。
   */
  readonly has: CcxtExecutionHas;
  /** ccxt `requiredCredentials` 里为 true 的字段名。 */
  readonly requiredCredentials: readonly string[];
  /** ccxt 的节流间隔(ms);0 表示未知。 */
  readonly rateLimitMs: number;
  /**
   * 一个可展示的 API origin。
   *
   * 交易所 Key 派生出的数据源卡需要一个 http(s) baseUrl。ccxt 的 `urls.api` 可能
   * 是字符串也可能是按市场分组的对象;取不到时用 `.invalid` 占位(卡片的取数不走
   * 这个 URL,ccxt venue 自己拼端点)。
   */
  readonly apiUrl: string;
}

/**
 * 构造失败时的保守默认。
 *
 * 能力读不到不等于交易所不存在,所以 hasFetchOHLCV 给 true:让调用方去试一次,
 * 比因为元数据缺失就把这个交易所从清单里藏起来好。sandbox 反过来给 false:
 * 谎称支持 testnet 比不提供更糟。交易能力同理全给 false:没有 ccxt 旗标就不往
 * `/executors` 里放一条下单时才失败的条目。
 *
 * marketTypes 给 `['spot']` 是同一档保守默认：ccxt unified 的缺省市场是现货，而
 * 空集合会让这家交易所从长尾注册里整个消失 —— 与「元数据缺失」不等价。
 */
function conservativeInfo(id: string): CcxtExchangeInfo {
  return {
    id,
    timeframes: [],
    hasFetchOHLCV: true,
    // 保守默认：不知道就是没有推送，不要为不存在的 WS 建一条永远不 ready 的连接。
    hasWatchOHLCV: false,
    sandbox: false,
    marketTypes: ['spot'],
    spot: true,
    perp: false,
    has: {
      createOrder: false,
      createStopOrder: false,
      createStopLimitOrder: false,
      createStopMarketOrder: false,
      createTakeProfitOrder: false,
      createTrailingPercentOrder: false,
      createPostOnlyOrder: false,
      cancelOrder: false,
      fetchBalance: false,
      fetchPositions: false,
      fetchOrders: false,
      fetchMyTrades: false,
      setLeverage: false,
      setMarginMode: false,
    },
    requiredCredentials: [],
    rateLimitMs: 0,
    apiUrl: `https://${id}.ccxt.invalid`,
  };
}

/** ccxt 的能力旗标：`true` 与 `'emulated'` 都算有；缺省、`false` 与其它值算没有。 */
function hasFlag(has: Readonly<Record<string, unknown>>, name: string): boolean {
  const value = has[name];
  return value === true || value === 'emulated';
}

/**
 * 从 ccxt `urls.api` 里挑一个 http(s) 地址。
 * @param id - 交易所 id(占位 URL 用)。
 * @param urls - ccxt 的 urls 对象。
 * @returns 第一个可用的 http(s) 地址,或 `.invalid` 占位。
 */
function apiUrlOf(id: string, urls: unknown): string {
  const fallback = `https://${id}.ccxt.invalid`;
  if (!isRecord(urls)) return fallback;
  const api = urls['api'];
  if (typeof api === 'string' && /^https?:\/\//.test(api)) return api;
  if (!isRecord(api)) return fallback;
  // ccxt 常见形状: { public, private, spot, ... };优先公开/现货,再退回第一个。
  for (const key of ['public', 'spot', 'www', 'default']) {
    const value = api[key];
    if (typeof value === 'string' && /^https?:\/\//.test(value)) return value;
  }
  for (const value of Object.values(api)) {
    if (typeof value === 'string' && /^https?:\/\//.test(value)) return value;
  }
  return fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * curated 源手写的市场身份。
 *
 * 只有 curated 源有这类协议知识（例如 Hyperliquid 的永续以 USDC 结算），
 * 长尾交易所不抄第二份。它比静态推断更准：ccxt 的 `defaultSettle` 并不覆盖所有
 * 交易所，而 venue 的湖映射必须和驱动声明的 marketType 对上。
 */
const CURATED_MARKET_TYPES: ReadonlyMap<string, string> = new Map(
  SOURCES.map((source) => [exchangeIdOfVenue(source.id) ?? source.id, source.market]),
);

/** 从 ccxt 的任意字段里读出非空小写字符串。 */
function lowerStringsOf(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const strings: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const normalized = entry.trim().toLowerCase();
    if (normalized !== '') strings.push(normalized);
  }
  return strings;
}

/** 合并静态推断与 curated 提示；提示会替换同方向的 `-unknown`。 */
function withCuratedHint(id: string, marketTypes: readonly string[]): readonly string[] {
  const hint = CURATED_MARKET_TYPES.get(id);
  if (hint === undefined) return marketTypes;
  const prefix = hint.includes('-') ? hint.slice(0, hint.indexOf('-')) : hint;
  const kept = marketTypes.filter((marketType) => marketType !== `${prefix}-${UNKNOWN_SETTLE}`);
  return [...new Set([...kept, hint])].sort();
}

/**
 * 从 ccxt 的静态元数据推出市场身份集合。
 *
 * 优先读 `options.fetchMarkets.types`（交易所自己声明的市场族：spot / linear /
 * inverse / swap / future / option / contract）；没有它时退回 `has` 旗标。方向
 * （linear/inverse）取 `types` 里的显式项与 `options.defaultSubType`，两者都没有
 * 时才按 ccxt 的默认方向记 linear —— **结算币仍然只能来自 `options.defaultSettle`，
 * 缺失即 `unknown`，不默认 USDT**。
 *
 * future / option 被有意排除在返回值之外：它们的 expiry / strike 不在静态元数据里，
 * 本 provider 永远不注册（见 `shared/manifest` 的模块注释）。这是能力边界，不是
 * 核心的错误；`sawFamily` 仍把它们算作「元数据谈到过市场族」，免得只有 future /
 * option 的交易所被误退到现货。
 *
 * @param has - ccxt `has` 旗标。
 * @param options - ccxt `options`。
 * @returns 可注册的市场身份（去重、排序）+ 是否谈到过任何市场族。
 */
function staticMarketTypesOf(
  has: Readonly<Record<string, unknown>>,
  options: Record<string, unknown>,
): { readonly types: readonly string[]; readonly sawFamily: boolean } {
  const fetchMarkets = isRecord(options['fetchMarkets']) ? options['fetchMarkets'] : {};
  const declared = lowerStringsOf(fetchMarkets['types']);
  const declaredSet = new Set(declared);

  const hasSpot = declaredSet.has('spot') || has['spot'] === true;
  const hasSwap = declaredSet.has('swap')
    || declaredSet.has('contract')
    || declaredSet.has('linear')
    || declaredSet.has('inverse')
    || has['swap'] === true;
  const hasFuture = declaredSet.has('future') || has['future'] === true;
  const hasOption = declaredSet.has('option') || has['option'] === true;

  const settle = typeof options['defaultSettle'] === 'string'
    && options['defaultSettle'].trim() !== ''
    ? options['defaultSettle'].trim().toLowerCase()
    : UNKNOWN_SETTLE;

  const subtypes = new Set<'linear' | 'inverse'>();
  for (const type of declared) {
    if (type === 'linear' || type === 'inverse') subtypes.add(type);
  }
  const defaultSubType = options['defaultSubType'];
  // defaultSubType 是**合约**的缺省方向；交易所没有合约族时它不该造出一个市场身份
  // （bybiteu 声明 types: ['spot']、has.swap: false，却带着 defaultSubType: 'linear'）。
  if (hasSwap && (defaultSubType === 'linear' || defaultSubType === 'inverse')) subtypes.add(defaultSubType);
  // has.swap 但两边都没声明：ccxt 的默认方向是 linear，不是「两边都注册」。
  if (hasSwap && subtypes.size === 0) subtypes.add('linear');

  const types: string[] = [];
  if (hasSpot) types.push('spot');
  for (const subtype of subtypes) types.push(`${subtype}-${settle}`);
  return {
    types: [...new Set(types)].sort(),
    sawFamily: declared.length > 0 || hasSpot || hasSwap || hasFuture || hasOption,
  };
}

/**
 * Pro 类是否声明了某个 watch 能力。
 *
 * `has.watchOHLCV` 只在 `ccxt.pro.<id>` 上，REST 类上那个同名方法只是
 * `NotSupported` 桩；所以能力探测必须实例化 Pro 类，不能看 REST 类的 `has`。
 */
interface ProWatchFlags {
  readonly watchOHLCV: boolean;
  readonly watchTicker: boolean;
  readonly watchTrades: boolean;
  readonly watchOrderBook: boolean;
  readonly watchMarkPrice: boolean;
  readonly watchFundingRate: boolean;
  readonly watchLiquidations: boolean;
  readonly watchBidsAsks: boolean;
  readonly watchBalance: boolean;
  readonly watchOrders: boolean;
  readonly watchPositions: boolean;
  readonly watchMyTrades: boolean;
}

function proFlagsOf(Constructor: unknown): ProWatchFlags {
  const none: ProWatchFlags = {
    watchOHLCV: false, watchTicker: false, watchTrades: false, watchOrderBook: false,
    watchMarkPrice: false, watchFundingRate: false, watchLiquidations: false, watchBidsAsks: false,
    watchBalance: false, watchOrders: false, watchPositions: false, watchMyTrades: false,
  };
  if (typeof Constructor !== 'function') return none;
  try {
    const instance: unknown = new (Constructor as new (config: { enableRateLimit: boolean }) => unknown)({
      enableRateLimit: false,
    });
    if (!isRecord(instance)) return none;
    const has = isRecord(instance['has']) ? instance['has'] : {};
    return {
      watchOHLCV: hasFlag(has, 'watchOHLCV'),
      watchTicker: hasFlag(has, 'watchTicker'),
      watchTrades: hasFlag(has, 'watchTrades'),
      watchOrderBook: hasFlag(has, 'watchOrderBook'),
      watchMarkPrice: hasFlag(has, 'watchMarkPrice'),
      watchFundingRate: hasFlag(has, 'watchFundingRate'),
      watchLiquidations: hasFlag(has, 'watchLiquidations'),
      watchBidsAsks: hasFlag(has, 'watchBidsAsks'),
      watchBalance: hasFlag(has, 'watchBalance'),
      watchOrders: hasFlag(has, 'watchOrders'),
      watchPositions: hasFlag(has, 'watchPositions'),
      watchMyTrades: hasFlag(has, 'watchMyTrades'),
    };
  } catch {
    // Pro 类构造失败（缺少可选依赖）按「没有推送」处理，不挡注册。
    return none;
  }
}

/**
 * 用构造函数实例化一个交易所并读它的静态能力。
 *
 * 不调 loadMarkets:构造函数只填元数据,联网发生在 loadMarkets 里。
 */
function infoOf(id: string, Constructor: unknown, proConstructor?: unknown): CcxtExchangeInfo {
  // 清单里有 id 而表里没有对应导出(版本差异、构建裁剪),按构造失败处理。
  if (typeof Constructor !== 'function') return conservativeInfo(id);

  try {
    // enableRateLimit 关掉:这里只读元数据,不发请求,限流器没有存在意义。
    const instance: unknown = new (Constructor as new (config: { enableRateLimit: boolean }) => unknown)({
      enableRateLimit: false,
    });
    if (!isRecord(instance)) return conservativeInfo(id);

    // has 在个别交易所上缺省;缺省当作「没有这项能力」,不是构造失败。
    const has = isRecord(instance['has']) ? instance['has'] : {};
    const options = isRecord(instance['options']) ? instance['options'] : {};
    const proFlags = proFlagsOf(proConstructor);
    const statics = staticMarketTypesOf(has, options);
    const declared = withCuratedHint(id, statics.types);
    /*
     * 有些运行环境的 ccxt 形状只暴露 `has.fetchOHLCV`/`has.sandbox`，没有
     * spot/swap/future/option 旗标（mock、裁剪过的构建、较旧的包装层都出现过）。
     * 这时不能返回空集合：ccxt unified 的缺省市场是现货，退到 `spot` 是唯一有依据
     * 的一档。元数据谈到过市场族、但只剩 future / option 时保持空集合 —— 那些市场
     * 本 provider 不注册，不能猜成现货。
     */
    const marketTypes = declared.length === 0 && !statics.sawFamily ? ['spot'] : declared;
    const timeframes = isRecord(instance['timeframes'])
      ? Object.keys(instance['timeframes']).filter((key) => key.trim() !== '')
      : [];
    const credentials = instance['requiredCredentials'];
    const requiredCredentials = isRecord(credentials)
      ? Object.keys(credentials).filter((key) => credentials[key] === true)
      : [];

    const rawRateLimit = instance['rateLimit'];
    const rateLimitMs = typeof rawRateLimit === 'number' && Number.isFinite(rawRateLimit) && rawRateLimit >= 0
      ? rawRateLimit
      : 0;

    return {
      id,
      timeframes,
      hasFetchOHLCV: hasFlag(has, 'fetchOHLCV'),
      hasWatchOHLCV: proFlags.watchOHLCV,
      ...(proFlags.watchTicker ? { hasWatchTicker: true } : {}),
      ...(proFlags.watchTrades ? { hasWatchTrades: true } : {}),
      ...(proFlags.watchOrderBook ? { hasWatchOrderBook: true } : {}),
      ...(proFlags.watchMarkPrice ? { hasWatchMarkPrice: true } : {}),
      ...(proFlags.watchFundingRate ? { hasWatchFundingRate: true } : {}),
      ...(proFlags.watchLiquidations ? { hasWatchLiquidations: true } : {}),
      ...(proFlags.watchBidsAsks ? { hasWatchBidsAsks: true } : {}),
      ...(proFlags.watchBalance ? { hasWatchBalance: true } : {}),
      ...(proFlags.watchOrders ? { hasWatchOrders: true } : {}),
      ...(proFlags.watchPositions ? { hasWatchPositions: true } : {}),
      ...(proFlags.watchMyTrades ? { hasWatchMyTrades: true } : {}),
      sandbox: has['sandbox'] === true,
      marketTypes,
      spot: marketTypes.includes('spot'),
      perp: marketTypes.some((marketType) => marketType !== 'spot'),
      has: {
        createOrder: hasFlag(has, 'createOrder'),
        createStopOrder: hasFlag(has, 'createStopOrder'),
        createStopLimitOrder: hasFlag(has, 'createStopLimitOrder'),
        createStopMarketOrder: hasFlag(has, 'createStopMarketOrder'),
        createTakeProfitOrder: hasFlag(has, 'createTakeProfitOrder'),
        createTrailingPercentOrder: hasFlag(has, 'createTrailingPercentOrder'),
        createPostOnlyOrder: hasFlag(has, 'createPostOnlyOrder'),
        cancelOrder: hasFlag(has, 'cancelOrder'),
        fetchBalance: hasFlag(has, 'fetchBalance'),
        fetchPositions: hasFlag(has, 'fetchPositions'),
        fetchOrders: hasFlag(has, 'fetchOrders'),
        fetchMyTrades: hasFlag(has, 'fetchMyTrades'),
        setLeverage: hasFlag(has, 'setLeverage'),
        setMarginMode: hasFlag(has, 'setMarginMode'),
      },
      requiredCredentials,
      rateLimitMs,
      apiUrl: apiUrlOf(id, instance['urls']),
    };
  } catch {
    // 属性可能是 getter,读它们同样可能抛错;一个交易所的问题只该让它自己那一条变保守。
    return conservativeInfo(id);
  }
}

/**
 * 读出全部交易所及其静态能力。
 *
 * @param load - 清单加载器;缺省动态加载 ccxt。
 * @returns 每条都带静态能力的交易所清单,顺序与 id 清单一致。
 * @throws 加载结果形状不认或清单为空时抛与 `discoverExchangeIds` 相同的错误。
 */
/**
 * 可注册的市场身份。
 *
 * `*-unknown` 是“结算币静态元数据缺失”，不是产品应该展示的名字。注册时退到
 * 市场族本身（`linear` / `inverse`），保留方向、不把 unknown 暴露给用户；有明确
 * settle 的同一族仍然优先。future / option 不会出现在发现输出里，这里也就不再
 * 为它们保留族名（见 `shared/manifest` 的模块注释）。
 */
export function resolvedMarketTypes(marketTypes: readonly string[]): readonly string[] {
  const out = new Set<string>();
  for (const marketType of marketTypes) {
    out.add(marketType.endsWith('-unknown') ? marketType.slice(0, -'-unknown'.length) : marketType);
  }
  /*
   * 同一族既有 `linear`（unknown 归一）又有 `linear-usdt` 时，后者更具体；
   * 两者都注册会让同一个市场出现两次，因此去掉较粗的那条。
   */
  for (const marketType of [...out]) {
    if (!marketType.includes('-')) continue;
    if ([...out].some((other) => other !== marketType && other.startsWith(`${marketType}-`))) out.delete(marketType);
  }
  return [...out].sort();
}

/**
 * 一个 ccxt 市场身份 → 注册用的规范 marketKey；不注册的身份得到 undefined。
 *
 * 这是「哪些市场能注册」的唯一判据：manifest 的市场声明、执行面的市场集合、
 * 适配器声明的 executor id 都从它派生，避免一边猜 settle 一边不猜。
 *
 * 返回 undefined 的三类：settle 未知（`linear` / `linear-unknown`）、future、
 * option —— 前者的结算币只能来自静态元数据，后两者的 expiry / strike 只有
 * `loadMarkets` 之后才有（见 `shared/manifest` 的模块注释）。
 *
 * @param marketType - `spot` / `linear-usdt` / `inverse-unknown` …
 */
export function canonicalMarketKeyOf(marketType: string): string | undefined {
  if (marketType === 'spot') return marketKey('spot');
  const [margin, settle] = marketType.split('-');
  if (margin !== 'linear' && margin !== 'inverse') return undefined;
  if (settle === undefined || settle === '' || settle === UNKNOWN_SETTLE) return undefined;
  return marketKey('perp', { margin, settle: settle.toUpperCase() });
}

export async function discoverExchanges(load?: ExchangeListLoader): Promise<readonly CcxtExchangeInfo[]> {
  const module = await (load ?? loadCcxtExchanges)();
  const namespace = namespaceOf(module) ?? {};
  const ids = normalizedIdsOf(namespace['exchanges']);
  const pro = namespace['pro'];
  const proTable = typeof pro === 'object' && pro !== null ? pro as Record<string, unknown> : undefined;
  return ids.map((id) => infoOf(id, namespace[id], proTable?.[id]));
}
