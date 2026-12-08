// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内置 venue:只描述 `feed` 的「怎么问」与「怎么读」。
 *
 * 每个 venue 都是两份纯函数配置:构造上游请求、解析上游 JSON。它们**不做**
 * 参数校验、不碰缓存 —— 那些属于 {@link ./index.ts} 的 HostFeed。这样同一份
 * venue 配置既能被 HostFeed 使用,也能被单测直接调用,而错误映射只有一处。
 *
 * Vela 周期写法是分钟数字符串(`'60'` = 60 分钟)、`D/W/M`、秒(`Ns`)与 tick(`Nt`),
 * 不是交易所各自的写法。所以三张映射表是唯一事实源:`timeframes` 从表的 key 派生,
 * 不可能出现「声称支持 4h、实际拼出 4H」的漂移。
 *
 * @module dsh-invest/host/feed/venues
 */

import type {
  BuiltinProviderSettings,
  CustomProviderSettings,
  ExchangeSourceSettings,
  InvestSettings,
} from '../../shared/settings.ts';
import { GENERIC_TIMEFRAMES } from '../../shared/sources.ts';
import type { ProviderVenueCapabilities, VenueClock } from '../../shared/venue-clock.ts';
import type { VenueCaps } from '../../shared/invest/projection.ts';
import type { MarketKey } from '../../shared/invest/identity.ts';
import type { SymbolMatchContext } from '../../shared/invest/manifest.ts';
import type { FeedBar, FetchJson, VenueSymbol } from './index.ts';

/** 一次上游请求的初始化面(`fetch` 的子集)。 */
export interface VenueInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

/** 已经过校验的请求参数。 */
export interface VenueQuery {
  readonly ticker: string;
  /** manifest 的市场键；多市场 venue 用它选市场（缺省按 ticker 唯一匹配）。 */
  readonly market?: string;
  /** 目录行的资产类别 / 市场类型；语法谓词用它补 ticker 之外的判别。 */
  readonly type?: string;
  readonly timeframe: string;
  readonly from: number;
  readonly to: number;
  readonly limit: number;
  /**
   * 交易时段。缺省 = `'regular'`；只影响声明了 clock 的源，连续市场忽略它。
   * 参数由 HostFeed 归一成封闭集合，venue 不需要再校验。
   */
  readonly session?: 'regular' | 'extended';
  /**
   * 宿主按工作区解出的账户凭据（只有需要 Key 的源才会带）。
   * provider 自己决定字段名；不合法/缺失时按自己的缺凭据路径失败。
   */
  readonly credentials?: Readonly<Record<string, string>>;
}

/**
 * 一个 venue 在行情湖里的身份。
 *
 * 为什么由 provider 声明而不是核心推导:湖的驱动键是交易所自己的一套
 * (`binance/linear-usdt/5m`),行情面用的是另一套(`BINANCE:linear-usdt:BTCUSDT` + Vela 的 `'1'`);两边
 * 的符号写法也可能不同(ccxt 是 `BTC/USDT` 再编码,linear-usdt 是 `BTCUSDT`)。这段知识
 * 属于交易所,核心只把它当三个函数用。
 */
export interface VenueLakeMap {
  /** 湖里的 venue(驱动 id)。 */
  readonly venue: string;
  /** 湖里的市场类型(`linear-usdt` / `spot` / `perp` …)。 */
  readonly marketType: string;
  /** 行情面的 ticker → 湖里落盘的 symbol。 */
  readonly ticker: (ticker: string) => string;
  /**
   * 多市场 venue：按查询自带的市场键选湖身份。
   *
   * 比 `marketOf` 更可靠：后者拿到的 ticker 可能已经是上游写法
   * （`NVDAUSDT`），永续的 `:USDT` 段没了就只能猜成现货。
   */
  readonly markets?: Readonly<Record<string, { readonly venue: string; readonly marketType: string }>>;
  /**
   * 多市场 venue：按 ticker 选湖身份。
   *
   * 调用方优先传规范写法（保留 `:USDT` 这类市场段），拿不到时才会传上游写法。
   * 缺省 = 用上面的 `venue/marketType`。
   */
  readonly marketOf?: (ticker: string) => { readonly venue: string; readonly marketType: string } | undefined;
  /** Vela 周期 → 湖的周期;不支持的返回 `undefined`(该读直接走上游)。 */
  readonly timeframe: (timeframe: string) => string | undefined;
}

/**
 * 一行 24 小时快照。字段是筛选最小集:自选的动态分组只用这三个数。
 *
 * 为什么由宿主提供:这些数以前是浏览器直连交易所的 `ticker/24hr` 拿的 ——
 * 「前端不取数」之后一律走宿主(代理、gzip、60 秒缓存、计量都在这一侧)。
 */
export interface VenueTicker {
  /** 上游写法(与 `symbols` 的 ticker 同一套)。 */
  readonly ticker: string;
  readonly price: number;
  /** 24 小时涨跌幅(百分数,`1.5` 表示 +1.5%)。 */
  readonly changePct?: number;
  /** 24 小时计价成交额。 */
  readonly quoteVolume?: number;
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly prevClose?: number;
  /** 24 小时基础货币成交量。 */
  readonly volume?: number;
}

/** 一次快照的读取结果。 */
export interface FeedTickersResult {
  readonly tickers: VenueTicker[];
  /** 宿主拿到这份快照的时刻。 */
  readonly asOf: number;
}

/** 一个交易所的接入配置。 */
export interface Venue {
  /**
   * 24 小时快照(可选)。不声明时 `/data/:venue/tickers` 回 `not-covered`。
   *
   * 与 `request`/`parse` 同一条纪律:怎么拼 URL、怎么读字段都在 provider 里。
   */
  readonly tickers?: {
    request(): { url: string; init?: VenueInit };
    parse(payload: unknown): VenueTicker[];
  };

  /**
   * 带出站端口的快照读取（manifest 投影的路径）。
   *
   * 与 `tickers` 二选一：有它时 `HostFeed.tickers` 优先走它，缓存/单飞/TTL 不变。
   */
  readonly tickersRead?: (ports: { readonly fetchJson: FetchJson }) => Promise<FeedTickersResult>;
  /**
   * 这个源在行情湖里的身份;不声明就表示「不参与湖」,读取永远走上游(旧行为)。
   */
  readonly lake?: VenueLakeMap;
  /**
   * manifest 投影出来的七切面能力（纯数据）；旧注册项没有它。
   * Router 选源时优先读它，`timeframes` 只是旧兼容面。
   */
  readonly caps?: VenueCaps;
  /** manifest 声明的市场键（多市场 venue 靠它做选择/展示）；旧注册项没有。 */
  readonly markets?: readonly MarketKey[];
  /**
   * 目录切面会给出展示名（不只 ticker）。
   *
   * 有湖的源默认先读湖；湖只存代码，声明了它的源在湖没有名字时改走目录切面。
   */
  readonly catalogNames?: boolean;
  /** 未限定市场时的默认市场（`BINANCE:BTCUSDT` 这类旧 instrument 用）。 */
  readonly defaultMarket?: MarketKey;
  /** venue id,也是路由里的 `:venue`。 */
  readonly id: string;
  /** 旧 venue id / 旧 provider 段；迁移期读取结构化引用时用。 */
  readonly aliases?: readonly string[];
  /** Vela 的 provider 名(`coinbase` / `hyperliquid`,或插件注册的任意 id)。 */
  readonly provider: string;
  /**
   * venue 级时钟;缺省 = 连续市场(24x7 / UTC)。
   *
   * 只有交易所自己知道自己的时区、时段与假期。核心只把它当数据,不解释。
   */
  readonly clock?: VenueClock;
  /**
   * 按标的细化时钟(可选)。多市场 venue 用,例如长桥的 `700.HK` / `AAPL.US`。
   *
   * 它**不过 wire**:`/data/:venue/symbol` 与 `/data/:venue/calendar` 在宿主侧
   * 解析。返回非法时钟时调用方按 24x7 处理,不抛。
   */
  clockOf?(ticker: string): VenueClock | undefined;
  /**
   * 这个源是否需要 API Key。
   *
   * 只影响 Vela `ProviderInfo.requiresApiKey` 的提示；值始终由宿主设置/凭据面持有，
   * 客户端没有可配置的东西（`configure` 仍是空操作）。
   */
  readonly requiresApiKey?: boolean;
  /**
   * 按标的细化能力（可选）。
   *
   * Vela 的 `capabilitiesFor(ticker)` 是同步接口，所以它不能现打网络：宿主把它
   * 塞进 `/data/:venue/symbol` 的响应，客户端在 `getSymbolInfo` 时缓存，之后
   * 同步返回。缺省回退 venue 级 capabilities。
   */
  capabilitiesFor?(ticker: string): ProviderVenueCapabilities | undefined;
  /** 支持的 Vela 规范周期。 */
  readonly timeframes: readonly string[];
  /**
   * 单次上游请求的根数上限。HostFeed 把 `limit` 夹到
   * `min(MAX_LIMIT, maxLimit)`:路由的 5000 是**传输层**上限,不是交易所的。
   */
  readonly maxLimit: number;
  /**
   * 这些 HTTP 状态说明**上游没有这个标的**(而不是它暂时坏了)。
   * 参数已由 HostFeed 校验过,所以 400 只可能是 symbol/interval 不被认识。
   */
  readonly notCoveredStatus: readonly number[];
  /**
   * 这个源认不认这个 ticker(可选)。
   *
   * 有些上游对不认识的代码回 200 + 空数组,靠状态码分不出「没有这只票」与
   * 「上游挂了」。`false` 折成 `not-covered`;抛错也按 `false` 处理 —— 插件
   * 自己的 bug 不该把路由打成 500。
   */
  accepts?(ticker: string, context?: SymbolMatchContext): boolean;
  /** 按 ticker 的唯一市场匹配返回规范 marketKey；多匹配/无匹配时 undefined。 */
  marketOf?(ticker: string, context?: SymbolMatchContext): string | undefined;
  /**
   * 构造上游请求。参数由 HostFeed 校验过。
   *
   * 与 {@link bars} 二选一:纯 REST 源走 `request`/`parse`,SDK 型源(ccxt 这类
   * 有状态客户端)走 `bars`。
   */
  request?(query: VenueQuery): { url: string; init?: VenueInit };
  /** 解析上游 JSON 成升序、去重的 K 线。 */
  parse?(payload: unknown): FeedBar[];
  /**
   * SDK 型源的取数入口。
   *
   * 拿到的是核心的**唯一出站面**(已按代理/超时/上限配置好),源不能自己造第二个。
   * 返回值由 HostFeed 统一排序去重。
   */
  bars?(query: VenueQuery, ports: { readonly fetchJson: FetchJson }): Promise<readonly FeedBar[]>;
  /** SDK 型源的标的枚举;与 `symbolsRequest`/`parseSymbols` 二选一。 */
  symbols?(ports: { readonly fetchJson: FetchJson }): Promise<readonly VenueSymbol[]>;
  /**
   * SDK 型源的错误分类(可选)。
   *
   * 纯 REST 源靠 HTTP 状态分类;SDK 源(ccxt 这类)把错误抛成异常,核心拿不到
   * 「限速 / 没有这个标的 / 上游故障」的区别。返回 `undefined` 时按 upstream-error。
   */
  classifyError?(error: unknown): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined;
  /**
   * 构造「列标的」的请求;**不实现 = 这个源不可枚举**(图表的选择器里搜不到它)。
   *
   * 枚举只服务搜索:取不到列表不等于取不到行情 —— 所以它失败时宿主只把这个源的
   * 索引留空,用户仍然可以手写 `VENUE:TICKER`。
   */
  symbolsRequest?(): { url: string; init?: VenueInit };
  /** 解析「列标的」的响应。`symbolsRequest` 实现了它就必须实现。 */
  parseSymbols?(payload: unknown): VenueSymbol[];
}

/**
 * 把上游的一个数字字段读成有限数。
 *
 * 交易所会把价格/成交量以**字符串**给出(Binance 一类上游就是这样),所以
 * `Number()` 是常态而不是容错。读到非数时抛错,由 HostFeed 折成 `upstream-error`:
 * 一根 NaN 的 K 线画不出来,而 0 会被当成真实价格 —— 后者更坏。
 * @param value - 上游字段。
 * @param where - 出错时指回哪一行/哪个字段。
 * @returns 有限数。
 */
export function numberOf(value: unknown, where: string): number {
  // 只认**数**或非空数字字符串。`Number(null)`/`Number('')`/`Number(false)` 都是
  // 0,照单全收会把「上游漏了一列」画成一根价格为 0 的 K 线。
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`${where} 不是数字:${String(value)}`);
}

/** 上游响应必须是一个数组(一页 K 线)。 */
function rowsOf(payload: unknown): unknown[][] {
  if (!Array.isArray(payload)) throw new Error('上游响应不是数组。');
  return payload.map((row) => {
    if (!Array.isArray(row)) throw new Error('上游响应的一行不是数组。');
    return row;
  });
}

/**
 * 按开盘时间升序、同一时间只留最后一条。
 *
 * 去重留**最后**一条而不是第一条:分页拉取时后一页的同一根 K 线是更新的一份
 * (正在形成的蜡烛会变),留旧的等于把已经变过的 OHLC 又画回去。
 * @param bars - 上游顺序可能乱、可能重复。
 * @returns 新数组。
 */
export function normalizeBars(bars: readonly FeedBar[]): FeedBar[] {
  const byTime = new Map<number, FeedBar>();
  for (const bar of bars) byTime.set(bar.time, bar);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/**
 * 通用数据源支持的周期。
 *
 * 与内置源不同,这里没有「上游实际支持哪些」的信息 —— 通用契约本身不包含
 * 能力声明。放宽到 Vela 的全集,让用户自己按上游的脾气填;上游不支持时它会回
 * 4xx,由 `notCoveredStatus` 折成 `not-covered`。
 */
export { GENERIC_TIMEFRAMES };

/** 核心默认注册的 venue。微内核之后为空:交易所实现全部由插件注册。 */
export const VENUES: readonly Venue[] = [];

/**
 * 把 URL 模板里的占位符换成实际值。
 *
 * ticker/timeframe 必须做 URL 编码:`BTC-USD` 没事,但一个带 `?` 或 `/` 的
 * ticker(某些聚合源的写法)会直接把查询串截断。数值参数原样拼。
 * @param template - 含 `{ticker}` / `{timeframe}` / `{from}` / `{to}` / `{limit}` 的模板。
 * @param query - 已校验的请求参数。
 * @returns 实际请求的 URL。
 */
export function renderUrlTemplate(template: string, query: VenueQuery): string {
  const values: Record<string, string> = {
    ticker: encodeURIComponent(query.ticker),
    timeframe: encodeURIComponent(query.timeframe),
    from: String(query.from),
    to: String(query.to),
    limit: String(query.limit),
  };
  // 不认识的 `{...}` 原样保留:模板里可能有上游自己的模板语法,静默替换成空串
  // 会让请求指向一个少了一段路径的地址。
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    (Object.hasOwn(values, name) ? values[name]! : match));
}

/** 通用响应的 `{ bars: [...] }` 形态;数组形态由调用方先判。 */
function barsOf(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (typeof payload === 'object' && payload !== null) {
    const bars = (payload as { bars?: unknown }).bars;
    if (Array.isArray(bars)) return bars;
  }
  throw new Error('通用数据源响应既不是数组,也没有 bars 数组。');
}

/**
 * 解析通用数据源的一行。
 *
 * 契约是 `[time, open, high, low, close, volume]`:time 是 epoch **毫秒**,与宿主
 * 出站统一(不猜秒/毫秒 —— 猜错的表现是整张图跑回 1970 年)。volume 可缺省:
 * 不是每个数据源都给成交量,而 Vela 的 OHLCV 不要求它。
 * @param row - 上游的一行。
 * @param index - 行号(错误信息用)。
 * @returns 一根 K 线。
 */
function genericBar(row: unknown, index: number): FeedBar {
  if (!Array.isArray(row)) throw new Error(`通用数据源第 ${index} 行不是数组。`);
  const where = `通用数据源第 ${index} 行`;
  const bar: FeedBar = {
    time: numberOf(row[0], `${where}的 time`),
    open: numberOf(row[1], `${where}的 open`),
    high: numberOf(row[2], `${where}的 high`),
    low: numberOf(row[3], `${where}的 low`),
    close: numberOf(row[4], `${where}的 close`),
  };
  const volume = row[5];
  if (volume !== undefined && volume !== null) bar.volume = numberOf(volume, `${where}的 volume`);
  return bar;
}

/**
 * 解析通用数据源的响应。
 * @param payload - 上游 JSON:数组,或 `{ bars: [...] }`。
 * @returns 升序、去重的 K 线。
 */
export function parseGenericBars(payload: unknown): FeedBar[] {
  return normalizeBars(barsOf(payload).map(genericBar));
}

/**
 * 内置源的工厂表。微内核之后为空:核心里没有「自己知道怎么问」的交易所。
 *
 * 设置预设(`BUILTIN_PROVIDERS`)也随之为空,所以这张表不需要任何条目;
 * 留着一个空表是为了让 `createVenues` 的分支保持不变,新增核心自带源时只补一处。
 */
const BUILTIN_FACTORIES: Record<string, (baseUrl: string) => Venue> = {};

/**
 * 造一个通用 venue。
 * @param provider - 用户配置的数据源。
 * @returns venue。
 */
function genericVenue(provider: CustomProviderSettings): Venue {
  return {
    id: provider.id,
    provider: provider.id,
    timeframes: GENERIC_TIMEFRAMES,
    maxLimit: 5000,
    // 参数已由 HostFeed 校验,4xx 只可能是「上游不认识这个 ticker/周期」。
    notCoveredStatus: [400, 404],
    request(query) {
      return { url: renderUrlTemplate(provider.urlTemplate, query) };
    },
    parse: parseGenericBars,
  };
}

/**
 * 缺省的派生数据源工厂。
 *
 * 微内核不内置任何交易所适配器:派生 venue 必须来自 `ctx.execution 切面` 注册的
 * 适配器。没有注册表(测试/简化部署)时,派生源就是「不可取数」。
 * @param _source - 派生数据源设置。
 * @returns 永远是 undefined。
 */
function defaultExchangeVenue(_source: ExchangeSourceSettings): Venue | undefined {
  return undefined;
}

/** 把一条派生数据源折成 venue 的工厂(生产环境由适配器注册表提供)。 */
export type ExchangeVenueFactory = (source: ExchangeSourceSettings) => Venue | undefined;

/**
 * 把设置折成交给 `HostFeed` 的 venue 集合。
 *
 * 只收**启用**的:关掉一个源必须让它从路由上消失(否则图表会继续取它的数,
 * 而「关掉」看起来什么都没发生)。顺序即设置页顺序 —— 诊断输出与桥接行为一致。
 *
 * 插件 venue 排在最后:它们没有设置项,装上就该生效。按 id 去重且**先到者胜出**
 * —— 一个插件与内置/自定义撞名时只是它自己不生效,不能让整条行情路径抛错。
 * @param settings - 规整后的设置。
 * @param pluginVenues - 注册表里的插件 venue(缺省空)。
 * @param exchangeVenueFor - 交易所适配器的 venue 工厂;缺省没有(派生源不可取数)。
 * @returns venue 列表(可能为空:用户把所有源都关了)。
 */
export function createVenues(
  settings: InvestSettings,
  pluginVenues: readonly Venue[] = [],
  exchangeVenueFor: ExchangeVenueFactory = defaultExchangeVenue,
  warn?: (message: string) => void,
): Venue[] {
  const builtins = settings.builtins
    .filter((provider: BuiltinProviderSettings) => provider.enabled)
    .map((provider) => ({ kind: 'builtin', venue: BUILTIN_FACTORIES[provider.id]!(provider.baseUrl) }));
  const custom = settings.custom
    .filter((provider) => provider.enabled)
    .map((provider) => ({ kind: 'custom', venue: genericVenue(provider) }));
  const exchanges = settings.exchangeSources
    .filter((provider) => provider.enabled)
    .flatMap((source) => {
      const venue = exchangeVenueFor(source);
      return venue === undefined ? [] : [{ kind: 'exchange', venue }];
    });
  const plugins = pluginVenues.map((venue) => ({ kind: 'plugin', venue }));
  const seen = new Map<string, string>();
  const venues: Venue[] = [];
  for (const { kind, venue } of [...builtins, ...custom, ...exchanges, ...plugins]) {
    const kept = seen.get(venue.id);
    if (kept !== undefined) {
      /*
       * 先到者胜出是用户配置的覆盖权（同 id 的自定义源/交易所 Key 派生源优先），
       * 但静默丢掉插件 venue 会让「装了插件、设置里也看得见、图表却没有」这种
       * 问题无从排查，所以留下一条点名两边的告警。
       */
      warn?.(`数据源 id '${venue.id}' 冲突：保留先注册的 ${kept}，忽略 plugin/${kind}`);
      continue;
    }
    seen.set(venue.id, kind);
    venues.push(venue);
  }
  return venues;
}

/**
 * 一个 venue 声明过的全部市场键（去重、保序）。
 *
 * 四个来源（`markets` 与 history/snapshot/catalog/stream 切面）都是同一份「这个
 * 源认得哪些市场」的声明。分开各取一部分，会让同一个 ticker 前缀在 Router 与
 * 目录里被判成两种结果。
 * @param venue - 源。
 * @returns 市场键列表。
 */
export function declaredMarketsOf(venue: Venue): readonly string[] {
  const seen = new Set<string>();
  for (const group of [
    venue.markets,
    venue.caps?.history?.markets,
    venue.caps?.snapshot?.markets,
    venue.caps?.catalog?.markets,
    venue.caps?.stream?.markets,
  ]) {
    for (const market of group ?? []) {
      const key = market.trim();
      if (key !== '') seen.add(key);
    }
  }
  return [...seen];
}
