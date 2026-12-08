/**
 * CCXT venue:把「一个 ccxt 交易所有状态客户端」折成核心的 `Venue`。
 *
 * 核心的纯 REST 契约是 `request`/`parse`;ccxt 不适合拆成这两个纯函数(它自己
 * 维护 markets、签名与分页)。所以这里走核心的另一条接缝:`bars(query, ports)` /
 * `symbols()` —— 端口只给**唯一出站面**,源不许自己造第二个。
 *
 * ccxt 是**动态加载**的运行时依赖:加载失败时首次取数得到一条可读的失败说明,插件
 * 本身照常加载。
 *
 * @module dsh-invest-provider-ccxt/host/venue
 */

import type { FeedBar, FetchJson, Venue, VenueSymbol } from 'dsh-invest';
import { exchangeIdOfVenue } from '../shared/descriptor.ts';
import { encodeLakeSymbol } from './lake.ts';

/** ccxt 的一个市场。 */
export interface CcxtMarket {
  readonly symbol: string;
  readonly base?: string;
  readonly quote?: string;
  readonly spot?: boolean;
  readonly swap?: boolean;
  readonly future?: boolean;
  readonly option?: boolean;
  readonly contract?: boolean;
  /** ccxt 的 market.type（spot/swap/future/option）；部分交易所没有。 */
  readonly type?: string;
  /** ccxt 的线性/反向旗标；合约市场才有。 */
  readonly linear?: boolean;
  readonly inverse?: boolean;
  /** 交割/期权的到期时刻（毫秒）。ccxt 的字段名是 `expiry`。 */
  readonly expiry?: number;
  /** 期权的行权价。 */
  readonly strike?: number;
  /** 期权的方向：ccxt 写 `call` / `put`，也有交易所写 `C` / `P`。 */
  readonly optionType?: string;
  /**
   * 结算币（`USDT` / `USDC` / `BTC` …）。
   *
   * 它是市场身份的一半：同一交易所的 `linear-usdt` 与 `linear-usdc` 是两个市场，
   * 不能合成一个。缺失时身份里写 `unknown`，**不默认 USDT**。
   */
  readonly settle?: string;
  readonly active?: boolean;
  /**
   * ccxt 的精度表。`price` 的含义由交易所的 `precisionMode` 决定 —— 是「小数位数」
   * 还是「tick 本身」;ccxt 里两种写法都存在(number 或数字字符串)。
   */
  readonly precision?: {
    readonly price?: number | string;
    readonly amount?: number | string;
  };
  /** ccxt 的数量、价格及名义金额范围。 */
  readonly limits?: {
    readonly amount?: { readonly min?: number; readonly max?: number };
    readonly price?: { readonly min?: number; readonly max?: number };
    readonly cost?: { readonly min?: number; readonly max?: number };
  };
  /** 反向/合约市场每张合约的价值（USD 或 base）；ccxt 的 `contractSize`。 */
  readonly contractSize?: number;
}

/** 结算币未知时的后缀。 */
export const UNKNOWN_SETTLE = 'unknown';

/**
 * 一个市场的结算币。
 * @param market - ccxt 市场。
 * @returns 小写结算币；缺失/空白时 `unknown`。
 */
function settleOf(market: CcxtMarket): string {
  if (typeof market.settle !== 'string') return UNKNOWN_SETTLE;
  const settle = market.settle.trim().toLowerCase();
  return settle === '' ? UNKNOWN_SETTLE : settle;
}

/**
 * 保证金方向。
 *
 * `inverse` 旗标优先：同一张市场表里偶尔会同时带 `linear` 与 `inverse`，此时按
 * 反向处理才和 ccxt 的 `inverse` 语义一致。两者都没有时不猜 —— 方向写错会把
 * 币本位数据记进 U 本位序列。
 * @param market - ccxt 市场。
 * @returns `inverse` / `linear`；没有方向证据时 `undefined`。
 */
function marginOf(market: CcxtMarket): 'inverse' | 'linear' | undefined {
  if (market.inverse === true || market.type === 'inverse') return 'inverse';
  if (market.linear === true || market.type === 'linear') return 'linear';
  return undefined;
}

/**
 * 到期日 → 键里的 `YYYYMMDD`。
 *
 * 用 UTC 而不是本地时区：同一个合约不该因运行机器的时区而得到两个键。
 * 非有限数、或超出 Date 可表示范围的数都当作没给 —— 编一个日期会让不同合约撞键。
 * @param expiry - ccxt 的 `expiry`（毫秒）。
 * @returns `YYYYMMDD`；取不到合法到期日时 `undefined`。
 */
function expiryDayOf(expiry: number | undefined): string | undefined {
  if (typeof expiry !== 'number' || !Number.isFinite(expiry)) return undefined;
  const date = new Date(expiry);
  if (!Number.isFinite(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10).replaceAll('-', '');
}

/**
 * 有限行权价。
 * @param strike - ccxt 的 `strike`。
 * @returns 有限数；否则 `undefined`（键里不写 NaN/Infinity）。
 */
function strikeOf(strike: number | undefined): number | undefined {
  return typeof strike === 'number' && Number.isFinite(strike) ? strike : undefined;
}

/**
 * 期权方向 → 键里的 `C` / `P`。
 * @param optionType - ccxt 的 `optionType`。
 * @returns `C` / `P`；认不出时 `undefined`（不默认方向）。
 */
function rightCodeOf(optionType: string | undefined): 'C' | 'P' | undefined {
  if (typeof optionType !== 'string') return undefined;
  const normalized = optionType.trim().toLowerCase();
  if (normalized === 'call' || normalized === 'c') return 'C';
  if (normalized === 'put' || normalized === 'p') return 'P';
  return undefined;
}

/**
 * 一个 ccxt 市场的规范市场身份。
 *
 * 分类只看市场自己的旗标（`spot` / `type` / `linear` / `inverse` / `expiry` …）与结算币，
 * 不看「这个交易所有没有衍生品」这种交易所级粗分：同一个交易所里 `linear-usdt`、
 * `inverse-btc` 与 `spot` 是三个互不相干的市场。
 *
 * **先认机制、再认方向**：交割合约也带 `linear` 旗标，若先判 linear 就会把它写成
 * 永续键，和同方向的永续撞进同一条序列。所以 `type === 'future'` / `option` 必须
 * 在 linear/inverse 之前判。到期日与行权价进键，永续键保持原样（已有湖数据不迁移）。
 *
 * 认不出的市场返回 `undefined` —— 给它编一个身份会把数据写进错的序列，比漏掉更难查。
 * @param market - ccxt 市场。
 * @returns `spot` / `linear-<settle>` / `inverse-<settle>` /
 * `future-<margin>-<settle>-<YYYYMMDD>` /
 * `option-<margin>-<settle>-<YYYYMMDD>-<strike>-<C|P>`；认不出时 `undefined`。
 */
export function marketTypeOf(market: CcxtMarket): string | undefined {
  if (market.spot === true || market.type === 'spot') return 'spot';
  const settle = settleOf(market);
  const margin = marginOf(market);
  const expiryDay = expiryDayOf(market.expiry);

  if (market.type === 'option' || market.option === true) {
    const strike = strikeOf(market.strike);
    const right = rightCodeOf(market.optionType);
    if (margin === undefined || expiryDay === undefined || strike === undefined || right === undefined) {
      return undefined;
    }
    return `option-${margin}-${settle}-${expiryDay}-${strike}-${right}`;
  }

  /*
   * `contract === true && expiry !== undefined` 是给不写 `type`/`future` 旗标的交易所
   * 留的判据：到期轴本身已经说明这是交割合约。永续没有 expiry，不会被这条吃掉。
   */
  if (market.type === 'future' || market.future === true || (market.contract === true && expiryDay !== undefined)) {
    if (margin === undefined || expiryDay === undefined) return undefined;
    return `future-${margin}-${settle}-${expiryDay}`;
  }

  if (market.type === 'swap' || market.swap === true || market.type === 'linear' || market.type === 'inverse') {
    if (margin === undefined) return undefined;
    return `${margin}-${settle}`;
  }

  return undefined;
}

/**
 * 一组市场的规范身份（去重、按字典序排序：驱动的 `marketTypes` 必须是稳定顺序）。
 * @param markets - ccxt 市场表。
 * @returns 排序后的 marketType。
 */
export function marketTypesOf(markets: Iterable<CcxtMarket>): readonly string[] {
  const types = new Set<string>();
  for (const market of markets) {
    const marketType = marketTypeOf(market);
    if (marketType !== undefined) types.add(marketType);
  }
  return [...types].sort();
}

/**
 * 市场身份是不是衍生品。
 *
 * 判据是身份本身（`spot` vs 非 `spot`），不是 `swap`/`contract` 旗标 —— 把所有
 * 永续都叫 `perp` 正是这次要拆掉的东西。
 * @param marketType - {@link marketTypeOf} 的结果。
 * @returns 非现货时为 true。
 */
export function isDerivativeMarketType(marketType: string): boolean {
  return marketType !== 'spot';
}

/** 我们真正用到的那一面(其余方法不声明,避免把 ccxt 的类型面拖进来)。 */
export interface CcxtExchangeLike {
  readonly markets?: Record<string, CcxtMarket>;
  /**
   * ccxt 的 `DECIMAL_PLACES`(2)或 `TICK_SIZE`(4);其它模式不映射。
   *
   * 这是**交易所级**的常量,不是市场级的:同一个交易所的所有市场共用一套解释方式。
   */
  readonly precisionMode?: number;
  /** ccxt 的节流间隔(ms);0/缺省表示未知。 */
  readonly rateLimit?: number;
  readonly has?: Readonly<Record<string, unknown>>;
  readonly urls?: unknown;
  /** testnet 开关;只有 `has.sandbox` 的交易所会用到。 */
  setSandboxMode?(enabled: boolean): void;
  /** 账户探针;没有凭据能力时不会调用。 */
  fetchBalance?(params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** 下单/查单/撤单/挂单(账户面;M4 用)。 */
  createOrder?(
    symbol: string,
    type: string,
    side: string,
    amount: number,
    price?: number,
    params?: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
  fetchOrder?(
    id: string,
    symbol?: string,
    params?: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
  fetchOpenOrders?(symbol?: string, since?: number, limit?: number): Promise<readonly unknown[]>;
  cancelOrder?(id: string, symbol?: string): Promise<unknown>;
  /** CCXT unified 改单（editOrder）；不是每家交易所都支持。 */
  editOrder?(
    id: string,
    symbol: string,
    type: string,
    side: string,
    amount: number,
    price?: number,
    params?: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
  fetchPositions?(symbols?: readonly string[]): Promise<readonly unknown[]>;
  /** 关闭客户端（CCXT Pro 的 watch 循环靠它唤醒并退出）。 */
  close?(): Promise<void> | void;
  fetchFundingRate?(symbol: string): Promise<unknown>;
  /** 资金费历史（公开）；paper 的结算记录从这里来。 */
  fetchFundingRateHistory?(symbol: string, since?: number, limit?: number, params?: Readonly<Record<string, unknown>>): Promise<readonly unknown[]>;
  /** 账户级费率（签名）；paper 只读。 */
  fetchTradingFee?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** 杠杆档位（签名或公开，视交易所）；paper 只读。 */
  fetchLeverageTiers?(symbols?: readonly string[], params?: Readonly<Record<string, unknown>>): Promise<readonly unknown[]>;
  /** 标记价（公开；不是每家有）。 */
  fetchMarkPrice?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  fetchTicker?(symbol: string): Promise<unknown>;
  fetchTickers?(symbols?: readonly string[]): Promise<unknown>;
  /** 盘口(公开数据);标的详情面板的 depth 用它。 */
  fetchOrderBook?(symbol: string, limit?: number): Promise<unknown>;
  /** CCXT Pro 的原生盘口推送；没有它时 detail.live 返回 undefined，调用方回退轮询。 */
  watchOrderBook?(symbol: string, limit?: number, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** 退订原生盘口推送；缺省时 close 只能断开整条客户端。 */
  unwatchOrderBook?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** CCXT Pro 的原生 K 线推送；`timeframe` 是 ccxt unified 写法（1m/1h/1d）。 */
  watchOHLCV?(
    symbol: string,
    timeframe?: string,
    since?: number,
    limit?: number,
    params?: Readonly<Record<string, unknown>>,
  ): Promise<readonly unknown[][]>;
  /** 退订原生 K 线推送。 */
  unwatchOHLCV?(symbol: string, timeframe?: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** CCXT Pro 的实时报价推送。 */
  watchTicker?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  unwatchTicker?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** CCXT Pro 的逐笔成交推送；每次 resolve 通常是一批新成交。 */
  watchTrades?(symbol: string, since?: number, limit?: number, params?: Readonly<Record<string, unknown>>): Promise<readonly unknown[]>;
  unwatchTrades?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** 衍生品标记价。 */
  watchMarkPrice?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  unwatchMarkPrice?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** 资金费率。 */
  watchFundingRate?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  unwatchFundingRate?(symbol: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** 全市场强平；没有 symbol 参数。 */
  watchLiquidations?(params?: Readonly<Record<string, unknown>>): Promise<readonly unknown[]>;
  unwatchLiquidations?(params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** 最优买卖档；ccxt 通常要求传 symbols（或空数组表示全部）。 */
  watchBidsAsks?(symbols?: readonly string[], params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  unwatchBidsAsks?(symbols?: readonly string[], params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  watchBalance?(): Promise<unknown>;
  unwatchBalance?(): Promise<unknown>;
  watchOrders?(symbol?: string, since?: number, limit?: number, params?: Readonly<Record<string, unknown>>): Promise<readonly unknown[]>;
  unwatchOrders?(symbol?: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  watchPositions?(symbols?: readonly string[], since?: number, limit?: number, params?: Readonly<Record<string, unknown>>): Promise<readonly unknown[]>;
  unwatchPositions?(symbols?: readonly string[], params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  watchMyTrades?(symbol?: string, since?: number, limit?: number, params?: Readonly<Record<string, unknown>>): Promise<readonly unknown[]>;
  unwatchMyTrades?(symbol?: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
  setLeverage?(leverage: number, symbol?: string): Promise<unknown>;
  amountToPrecision?(symbol: string, amount: number): string;
  priceToPrecision?(symbol: string, price: number): string;
  loadMarkets?(): Promise<unknown>;
  /** 市场表（`loadMarkets` 会先拉 currencies，那个端点挂掉时用它兜底）。 */
  fetchMarkets?(): Promise<readonly CcxtMarket[]>;
  /** 把 `fetchMarkets` 的结果装进实例，后续 `loadMarkets` 直接命中缓存。 */
  setMarkets?(markets: readonly CcxtMarket[], currencies?: unknown): Record<string, CcxtMarket>;
  fetchOHLCV(symbol: string, timeframe?: string, since?: number, limit?: number): Promise<readonly unknown[][]>;
}

/** ccxt 期望的 fetch 形状(只需要 `ok/status/json/text`)。 */
export type CcxtFetch = (
  url: string,
  init?: Record<string, unknown>,
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
  headers?: unknown;
}>;

/** 交易所加载器(测试注入;缺省动态加载 ccxt)。 */
export type CcxtLoader = (
  exchange: string,
  fetchImpl: CcxtFetch,
  config?: Readonly<Record<string, unknown>>,
) => Promise<CcxtExchangeLike>;

/** Vela 周期 → ccxt unified timeframe。 */
export const CCXT_TIMEFRAMES: Record<string, string> = {
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1h',
  '120': '2h',
  '240': '4h',
  '360': '6h',
  '480': '8h',
  '720': '12h',
  D: '1d',
  W: '1w',
  M: '1M',
  '3M': '3M',
};

/**
 * Vela 周期 → 湖的周期。
 *
 * 只列湖的 `Timeframe` 真有的档位(`1w`/`1M` 与 `3m` 都不在里面)。映射不到就返回
 * `undefined`,那条读走上游 —— 猜一个近似的周期会把不同粒度的数据写进同一条序列。
 */
const LAKE_TIMEFRAMES: Readonly<Record<string, string>> = {
  '1': '1m',
  '3': '3m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1h',
  '240': '4h',
  D: '1d',
};

/** 默认加载器:按交易所 id 取 ccxt 的类,并把出站面换掉。 */
export async function loadCcxtExchange(
  exchange: string,
  fetchImpl: CcxtFetch,
  config: Readonly<Record<string, unknown>> = {},
): Promise<CcxtExchangeLike> {
  /*
   * 说明符用变量:TypeScript 不为它解析类型、esbuild 也不会去 pack 里找 ccxt。
   * ccxt 加载失败时这里抛一句话,由 HostFeed 折成 upstream-error 的可读说明。
   * E2E 用 DSH_INVEST_CCXT_MODULE 指向 mock 模块,这样不碰真实网络也能走完整条链。
   */
  const specifier = process.env.DSH_INVEST_CCXT_MODULE ?? 'ccxt';
  const module = await import(specifier) as { default?: unknown };
  const table = (module.default ?? module) as Record<string, unknown>;
  const Constructor = table[exchange];
  if (typeof Constructor !== 'function') {
    throw new Error(`ccxt 没有交易所 ${exchange}(是否已安装 ccxt?)`);
  }
  const client = new (Constructor as new (options: Record<string, unknown>) => CcxtExchangeLike)({
    /*
     * 必须开:宿主是一个进程,所有交易所共用同一条出站链路,只能按**各家自己的**
     * rateLimit 节流。关掉它等于让长尾交易所替我们限速 —— 第一次打满就被封。
     * ccxt 抛的限速异常由 classifyError 折成 rate-limited,宿主据此退避。
     */
    enableRateLimit: true,
    // ccxt 的 `fetch` 是它自己的方法(四参);要换底层 HTTP 用 `fetchImplementation`。
    // 把 `fetch` 覆盖成两参函数会让 ccxt 把 `'GET'` 当成 init 展开。
    fetchImplementation: fetchImpl,
    ...config,
  });
  return observeCcxtRequests(client);
}

/**
 * 部分 ccxt 交易所（如 bitrue）的 `fetchMarkets` 会先创建下一批请求的 promise，
 * 再按批次逐个 await；前一批失败时后一批仍会在后台拒绝，而没有任何调用方等它。
 * DSH 宿主把 unhandledRejection 当 fatal 退出，所以这里给每个内部请求的 promise
 * 挂一个空观察器；返回的 promise 不变，await 它的调用方仍拿到同一个错误。
 */
export function observeCcxtRequests<T extends CcxtExchangeLike>(client: T): T {
  const record = client as unknown as Record<string, unknown>;
  for (const name of ['fetch', 'fetch2', 'request']) {
    const original = record[name];
    if (typeof original !== 'function') continue;
    const method = original as (...args: unknown[]) => unknown;
    record[name] = function (this: unknown, ...args: unknown[]): unknown {
      const result = method.apply(this, args);
      const promised = result as Promise<unknown> | undefined;
      if (promised !== undefined && typeof promised.catch === 'function') {
        void promised.catch(() => { /* 原 promise 仍由调用方 await */ });
      }
      return result;
    };
  }
  return client;
}

/**
 * 默认 Pro 加载器：只取 `ccxt.pro` 的类。
 *
 * `ccxt` 的 REST 类上也有 `watchOrderBook` / `watchOHLCV`，但那是基类的
 * `NotSupported` 桩；真正有 WS 实现的是同包导出的 `ccxt.pro.<id>`。订阅前必须
 * 用 Pro 类，否则首帧永远失败、只能静默退回轮询。
 * @param exchange - 上游交易所 id（不是 venue id）。
 * @param fetchImpl - 核心出站面（REST 快照仍走它）。
 * @param config - `wsProxy` 等 ccxt 选项。
 * @returns Pro 交易所实例。
 */
export async function loadCcxtProExchange(
  exchange: string,
  fetchImpl: CcxtFetch,
  config: Readonly<Record<string, unknown>> = {},
): Promise<CcxtExchangeLike> {
  const specifier = process.env.DSH_INVEST_CCXT_MODULE ?? 'ccxt';
  const module = await import(specifier) as { default?: unknown };
  const table = (module.default ?? module) as Record<string, unknown>;
  const pro = table['pro'];
  const Constructor = typeof pro === 'object' && pro !== null
    ? (pro as Record<string, unknown>)[exchange]
    : undefined;
  if (typeof Constructor !== 'function') {
    throw new Error(`ccxt 没有交易所 ${exchange} 的 Pro 实现（ccxt 版本是否包含 ccxt.pro?）`);
  }
  const client = new (Constructor as new (options: Record<string, unknown>) => CcxtExchangeLike)({
    enableRateLimit: true,
    fetchImplementation: fetchImpl,
    ...config,
  });
  return observeCcxtRequests(client);
}

/**
 * 把核心的出站面折成 ccxt 期望的 fetch。
 *
 * ccxt 的调用约定是 `fetch(url, method, headers, body)`（**四参**，不是 WHATWG 的
 * `(url, init)`）。按两参写会把 `'GET'` 当成 init 展开，所有真实请求都会在
 * undici 那一层炸掉 —— mock 交易所不经过这个函数，所以只有真实 ccxt 才暴露。
 * @param fetchJson - 核心出站面。
 * @returns ccxt 的四参 fetch。
 */
export function fetchImplOf(fetchJson: FetchJson): CcxtFetch {
  return async (url, init) => {
    const response = await fetchJson(url, init as { method?: string; headers?: Record<string, string>; body?: string });
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      json: async () => response.body,
      text: async () => (typeof response.body === 'string' ? response.body : JSON.stringify(response.body)),
      headers: {},
    };
  };
}

/**
 * 造一个按**出站面**隔离的 ccxt 客户端缓存。
 *
 * 为什么 key 是 `fetchJson` 而不是交易所 id:venue / depth / 湖驱动的对象都是跨工作区
 * 共享的长命对象,而出站面是**按工作区与设置**生成的(代理、退避、并发闸都在里面)。
 * 只按交易所缓存一份客户端,会把「第一次传进来的那个端口」永久钉死 —— 之后 B 工作区
 * 的请求全走 A 工作区的代理。插件看不见工作区,端口是它唯一能拿到的身份;同一工作区、
 * 同一设置下端口是稳定的,所以命中率不受影响。
 *
 * WeakMap 让端口被回收时客户端跟着回收:ccxt 实例带着连接池与市场表,不该活过它
 * 服务的那份设置。
 * @param load - 交易所加载器(测试可注入)。
 * @returns `(fetchJson, exchange) => 客户端`。
 */
export function createClientCache(
  load: CcxtLoader,
): (
  fetchJson: FetchJson,
  exchange: string,
  config?: Readonly<Record<string, unknown>>,
) => Promise<CcxtExchangeLike> {
  const byPort = new WeakMap<FetchJson, Map<string, Promise<CcxtExchangeLike>>>();
  return (fetchJson, exchange, config = {}) => {
    const table = byPort.get(fetchJson) ?? new Map<string, Promise<CcxtExchangeLike>>();
    byPort.set(fetchJson, table);
    // 代理与凭据引用都进 key：同一个出站面（工作区）下，换代理或换账户不能复用
    // 同一个客户端——Pro 客户端会记住第一次传入的 Key。
    const proxy = typeof config['wsProxy'] === 'string' ? config['wsProxy'] : '';
    const auth = typeof config['credentialRef'] === 'string' ? config['credentialRef'] : '';
    const key = `${exchange}\u0000${proxy}\u0000${auth}`;
    let client = table.get(key);
    if (client === undefined) {
      client = load(exchange, fetchImplOf(fetchJson), config);
      table.set(key, client);
      // 加载失败不缓存:下一次取数可以重试(ccxt 可能刚装好 / 代理刚恢复)。
      void client.catch(() => {
        if (table.get(key) === client) table.delete(key);
      });
    }
    return client;
  };
}

/**
 * 把宿主的代理 URL 折成 ccxt 的 WS 配置。
 *
 * 传的是 `wsProxy` 而不是 `httpProxy`：REST 已经走宿主的 `fetchImplementation`
 * （代理/UA/计量都在那一层），再让 ccxt 代理一次会绕开它的记账。只有 ccxt 自己
 * 建的 WebSocket 需要这个字段。
 * @param proxyUrl - 宿主解析出的代理 URL；没有时返回空配置。
 * @returns 可直接展开进 `loadCcxtExchange` 的 config。
 */
export function ccxtProxyConfig(proxyUrl: string | undefined): Readonly<Record<string, unknown>> {
  return proxyUrl === undefined || proxyUrl.trim() === '' ? {} : { wsProxy: proxyUrl.trim() };
}

/** 有限数;非数抛错(一根 NaN 的 K 线画不出来,0 会被当成真实价格)。 */
function numberOf(value: unknown, where: string): number {
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) throw new Error(`${where} 不是数字:${String(value)}`);
  return parsed;
}

/*
 * ccxt 的异常类名在各交易所之间是一致的(它们都继承同一套 ExchangeError 族)。
 * 不用 instanceof:ccxt 是动态加载的,静态拿不到这些类。
 */
const RATE_LIMITED_ERRORS: ReadonlySet<string> = new Set([
  'RateLimitExceeded',
  'DDoSProtection',
  'TooManyRequests',
]);
// `NotSupported` 是 ccxt 对「这个交易所没有这个能力/周期」的答案，属于 not-covered，
// 不是上游故障。
const NOT_COVERED_ERRORS: ReadonlySet<string> = new Set(['BadSymbol', 'MarketNotFound', 'NotSupported']);

/** 一个异常身上所有可用的类名:constructor.name 与 name(可能是普通对象)。 */
function errorNamesOf(error: unknown): readonly string[] {
  if (typeof error !== 'object' || error === null) return [];
  const record = error as { readonly name?: unknown; readonly constructor?: { readonly name?: unknown } };
  const names: string[] = [];
  const constructorName = record.constructor?.name;
  if (typeof constructorName === 'string' && constructorName !== '') names.push(constructorName);
  const ownName = record.name;
  if (typeof ownName === 'string' && ownName !== '') names.push(ownName);
  return names;
}

/** 异常的 message;不是对象时,字符串本身当 message。 */
function errorMessageOf(error: unknown): string | undefined {
  if (typeof error === 'string') return error;
  if (typeof error !== 'object' || error === null) return undefined;
  const message = (error as { readonly message?: unknown }).message;
  return typeof message === 'string' ? message : undefined;
}

/**
 * ccxt 异常 → 核心的三个错误码。
 *
 * 先认类名(最可靠,ccxt 的异常名字跨交易所稳定);名字对不上再看 message —— 有些
 * 交易所把限速错误包成普通的 ExchangeError,类名已经丢了,只剩一句话。
 * @param error - `bars()`/`symbols()` 抛出来的东西。
 * @returns 核心的错误码;认不出来时是 `upstream-error`。
 */
export function isRateLimitedError(error: unknown): boolean {
  const names = errorNamesOf(error);
  if (names.some((name) => RATE_LIMITED_ERRORS.has(name))) return true;
  const message = errorMessageOf(error);
  return message !== undefined && /429|too many requests|rate limit|ddos/i.test(message);
}

export function isNotCoveredError(error: unknown): boolean {
  const names = errorNamesOf(error);
  if (names.some((name) => NOT_COVERED_ERRORS.has(name))) return true;
  const message = errorMessageOf(error);
  return message !== undefined
    && /does not have market symbol|unknown symbol|invalid symbol|market .* not found/i.test(message);
}

/**
 * ccxt 异常 → 核心数据面的三个错误码。
 *
 * `history` 切面直接把它挂到 `classifyError`；核心投影会原样带到
 * `Venue.classifyError`，所以 429 不会被折成通用 502。
 * @param error - `bars()`/`symbols()` 抛出来的东西。
 * @returns 核心的错误码；认不出来时是 `upstream-error`。
 */
export function classifyCcxtError(error: unknown): 'rate-limited' | 'not-covered' | 'upstream-error' {
  if (isRateLimitedError(error)) return 'rate-limited';
  if (isNotCoveredError(error)) return 'not-covered';
  return 'upstream-error';
}

/** ccxt 的 precisionMode 常量。 */
const DECIMAL_PLACES = 2;
const TICK_SIZE = 4;

/** ccxt 的 precision 字段:number 或数字字符串;非有限数当作没给。 */
function precisionNumberOf(value: unknown): number | undefined {
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 一个市场的最小价格变动。
 *
 * `precision.price` 的两种含义由交易所的 `precisionMode` 决定:同一个数在
 * DECIMAL_PLACES 下是「小数位数」,在 TICK_SIZE 下是「tick 本身」。分不清模式就会
 * 把 2 读成 0.01 或把 0.01 读成 1e-2 —— 差 100 倍,所以其它模式宁可不给。
 * @param market - ccxt 市场。
 * @param precisionMode - 交易所级的 `precisionMode`。
 * @returns 最小价格变动;取不到合法值时 `undefined`(调用方不写这个字段)。
 */
export function mintickOf(market: CcxtMarket, precisionMode: number | undefined): number | undefined {
  const price = precisionNumberOf(market.precision?.price);
  if (price === undefined) return undefined;
  if (precisionMode === TICK_SIZE) return price > 0 ? price : undefined;
  if (precisionMode === DECIMAL_PLACES) {
    // 小数位数只能是非负整数;18 位已到价格精度可表示的边界,再大就没有意义。
    if (!Number.isInteger(price) || price < 0 || price > 18) return undefined;
    return 10 ** -price;
  }
  return undefined;
}

/**
 * 数量的最小步长（stepSize）。
 *
 * 解释方式与 {@link mintickOf} 同一套：`TICK_SIZE` 下 `precision.amount` 就是步长，
 * `DECIMAL_PLACES` 下是小数位数。认不出时 undefined，由 paper 不做取整。
 * @param market - ccxt 市场。
 * @param precisionMode - 交易所级 `precisionMode`。
 * @returns 数量步长。
 */
export function amountStepOf(market: CcxtMarket, precisionMode: number | undefined): number | undefined {
  const amount = precisionNumberOf(market.precision?.amount);
  if (amount === undefined) return undefined;
  if (precisionMode === TICK_SIZE) return amount > 0 ? amount : undefined;
  if (precisionMode === DECIMAL_PLACES) {
    if (!Number.isInteger(amount) || amount < 0 || amount > 18) return undefined;
    return 10 ** -amount;
  }
  return undefined;
}

/** 造 venue 的参数。 */
export interface CcxtVenueOptions {
  /** venue id(派生源时是 `okx_spot_<connection>` 这类 id)。 */
  readonly id: string;
  /** ccxt 交易所 id;缺省等于 `id`。派生源必须显式给。 */
  readonly exchange?: string;
  /** `provider` 段;缺省等于交易所 id。 */
  readonly provider?: string;
  /**
   * 标的枚举只看这个规范市场身份；缺省 spot。
   *
   * 'any' 是给长尾交易所用的：ccxt 的大部分交易所混着多种市场，而且只有
   * loadMarkets() 之后才知道某家到底有哪些 —— 静态写死一个 marketType 会漏掉其余。
   * 'any' 因此不按市场类型过滤，type 交给每个市场自己的身份决定。
   */
  readonly market?: string;
  /** Vela 周期表;缺省 ccxt 全集。 */
  readonly timeframes?: readonly string[];
  /** 单页上限;缺省 1000。 */
  readonly maxLimit?: number;
  /**
   * 把文档里的 ticker 折成 ccxt 的 unified symbol(可选)。
   *
   * 老文档写的是核心原来的写法(Coinbase `BTC-USD`、Hyperliquid `BTC`);ccxt 认
   * `BTC/USD` / `BTC/USDC:USDC`。这条映射只在**请求**时用,`symbols()` 仍返回
   * ccxt 自己的写法。
   */
  readonly ticker?: (raw: string) => string;
  /** 加载器;缺省动态加载 ccxt。 */
  readonly load?: CcxtLoader;
}

/**
 * 读交易所的市场表。
 *
 * `loadMarkets()` 会先拉 currencies（`has.fetchCurrencies === true` 时），那个端点
 * 挂掉会让整条读失败 —— cryptomus 的 `/v1/exchange/market/assets` 已经 404，而
 * `fetchMarkets()` 本身还有 97 个市场。此时直接把市场表装回实例，后续的
 * `loadMarkets()` 命中缓存，不再碰 currencies。
 * @param exchange - ccxt 客户端。
 * @returns 市场表；没有市场时是空对象。
 */
async function marketsOf(exchange: CcxtExchangeLike): Promise<Record<string, CcxtMarket>> {
  if (exchange.markets !== undefined) return exchange.markets;
  try {
    if (typeof exchange.loadMarkets === 'function') await exchange.loadMarkets();
  } catch (error) {
    if (typeof exchange.fetchMarkets !== 'function' || typeof exchange.setMarkets !== 'function') throw error;
    exchange.setMarkets(await exchange.fetchMarkets());
  }
  return exchange.markets ?? {};
}

/**
 * 把一个 ccxt 交易所折成 venue。
 * @param options - venue id 与加载器。
 * @returns 走 `bars`/`symbols` 接缝的 venue。
 */
export function ccxtVenue(options: CcxtVenueOptions): Venue {
  const load = options.load ?? loadCcxtExchange;
  /*
   * venue id 在 ccxt 命名空间里(`ccxt.coinbase`),ccxt 交易所 id 是反解析出来的
   * 那一半;派生源(执行器连接建的 `okx_spot_<conn>`)显式给 `exchange`。
   */
  const exchangeId = options.exchange ?? exchangeIdOfVenue(options.id) ?? options.id;
  /**
   * 每个出站面一份客户端:markets 与连接池复用才有意义,但绝不能跨工作区复用 ——
   * 见 {@link createClientCache}。
   */
  const clients = createClientCache(load);
  const clientOf = (fetchJson: FetchJson): Promise<CcxtExchangeLike> => clients(fetchJson, exchangeId);

  return {
    id: options.id,
    // provider 段就是 venue id:客户端拼 `VENUE:TICKER` 读它,上游 id 不该泄漏出来。
    provider: options.provider ?? options.id,
    timeframes: options.timeframes ?? Object.keys(CCXT_TIMEFRAMES),
    // ccxt 统一层不声明单页上限;各源可以覆盖(Coinbase 300 / Hyperliquid 5000)。
    maxLimit: options.maxLimit ?? 1000,
    notCoveredStatus: [],
    /*
     * 湖映射:读会先查盘(K 线历史),盘上没有才回源。
     *
     * 两条边界:
     *  1. `market: 'any'` 不声明。ccxt 的长尾交易所混着多种市场，湖是按
     *     `(venue, marketType, symbol, tf)` 分序列的 —— 猜一个 marketType 会把现货
     *     数据写进合约序列，读出来是「有数据但不对」，比 miss 更难查。
     *  2. symbol 必须用 `encodeLakeSymbol` 编:湖把它当单个路径段,ccxt 的
     *     `BTC/USDT` 直接拼进路径会变成两级目录。
     */
    ...(options.market === undefined || options.market === 'any'
      ? {}
      : {
        lake: {
          venue: exchangeId,
          marketType: options.market,
          ticker: (ticker: string) => encodeLakeSymbol(ticker),
          timeframe: (timeframe: string) => LAKE_TIMEFRAMES[timeframe],
        },
      }),
    accepts(ticker) {
      return typeof ticker === 'string' && ticker.trim() !== '';
    },

    classifyError: classifyCcxtError,

    async bars(query, ports) {
      const exchange = await clientOf(ports.fetchJson);
      const timeframe = CCXT_TIMEFRAMES[query.timeframe];
      if (timeframe === undefined) throw new Error(`${options.id} 不支持周期 ${query.timeframe}`);
      const symbol = options.ticker === undefined ? query.ticker : options.ticker(query.ticker);
      /*
       * 图表刚打开时 `from` 可能是 0(表示「给我最近的一段」)。部分交易所(如 Gate)
       * 会把 0 当成「一万根以前」并直接拒绝;不传 since 才能拿到最近 N 根。
       */
      const since = Number.isFinite(query.from) && query.from > 0 ? query.from : undefined;
      const rows = await exchange.fetchOHLCV(symbol, timeframe, since, query.limit);
      if (!Array.isArray(rows)) throw new Error(`${options.id} 的 K 线响应不是数组`);
      return rows.map((row, index) => {
        if (!Array.isArray(row)) throw new Error(`${options.id} 第 ${index} 根不是数组`);
        const where = `${options.id} 第 ${index} 根`;
        return {
          time: numberOf(row[0], `${where}的 time`),
          open: numberOf(row[1], `${where}的 open`),
          high: numberOf(row[2], `${where}的 high`),
          low: numberOf(row[3], `${where}的 low`),
          close: numberOf(row[4], `${where}的 close`),
          ...(row[5] === undefined ? {} : { volume: numberOf(row[5], `${where}的 volume`) }),
        } satisfies FeedBar;
      });
    },

    async symbols(ports) {
      const exchange = await clientOf(ports.fetchJson);
      const markets = await marketsOf(exchange);
      const wanted = options.market ?? 'spot';
      const precisionMode = exchange.precisionMode;
      /*
       * 'any' 不过滤市场类型:长尾交易所的多种市场混在同一张市场表里,而身份要等
       * loadMarkets() 之后才知道 —— 静态写死任一边都会漏掉另一半。此时 type 只能逐条
       * 按该市场自己的身份决定,不能沿用 venue 的选项。
       */
      const classified = Object.values(markets)
        .flatMap((market): [CcxtMarket, string][] => {
          const marketType = marketTypeOf(market);
          if (marketType === undefined) return [];
          if (wanted !== 'any' && marketType !== wanted) return [];
          return [[market, marketType]];
        });
      /*
       * 全表都标成下架时不丢:ccxt 的 `active` 可能来自被静音的上游元数据(btcbox 的
       * 网站接口被 Cloudflare 挡住,ccxt 把缺失的 enable 写成 false)。一个报价还在动的
       * 交易所若因此变成空目录,目录刷新会一直失败。符号存在是确定的、能不能交易不是
       * —— 状态写 unknown。
       */
      const tradable = classified.filter(([market]) => market.active !== false);
      return (tradable.length > 0 ? tradable : classified)
        .map(([market]): VenueSymbol => {
          const mintick = mintickOf(market, precisionMode);
          return {
            ticker: market.symbol,
            ...(market.base === undefined || market.quote === undefined
              ? {}
              : { description: `${market.base} / ${market.quote}` }),
            type: 'crypto',
            ...(market.active === false ? { status: 'UNKNOWN' } : {}),
            ...(mintick === undefined ? {} : { mintick }),
          };
        });
    },
  };
}
