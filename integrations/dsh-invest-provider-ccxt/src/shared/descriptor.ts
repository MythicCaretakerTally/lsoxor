// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 默认接入的交易所。
 *
 * CCXT 覆盖 100+ 交易所;这里只放**公开 K 线可用、无需 Key** 的源。加一个交易所
 * = 多一条这里的数据 + 一个相同的 venue,不需要改核心。
 *
 * `coinbase` / `hyperliquid` 原本是核心自带的 venue。微内核之后它们也在这里:
 * 核心不再持有任何交易所协议。
 *
 * @module dsh-invest-provider-ccxt/shared/descriptor
 */

/** 插件名(宿主 loader 诊断用)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-ccxt';

/**
 * ccxt 源的 venue 命名空间。
 *
 * ccxt 是**聚合器**:它镜像上游 100+ 家交易所的 id 空间。venue id 是插件的公共
 * 身份(图表标的的 provider 段、湖目录、执行器 id、自选条目),必须由**接入方**
 * 拥有,而不是上游。否则两件事都会变成「谁先注册谁赢」:
 *
 *  - 同一平台的两个产品撞 id:Polymarket 的预测市场(独立 provider 的
 *    `polymarket`)与 ccxt 里的 `polymarket`(永续站);
 *  - 两个插件服务同一交易所:原生 Binance 与 ccxt 的 `binance`。
 *
 * 所以本包注册的 venue 一律是 `<namespace>.<exchangeId>`(`ccxt.coinbase`);上游 id
 * 只在 provider 内部用来加载 ccxt、拼请求与凭据环境变量(`COINBASE_API_KEY` 这类
 * 名字**不**带前缀)。
 *
 * 分隔符用 `.` 而不是 `:`:`VENUE:TICKER` 的冒号已经被符号本身用掉(ccxt 的永续
 * ticker 是 `SP500/USD:PUSD`),venue id 里再放冒号会把 `ccxt:coinbase:BTC/USDT`
 * 解析成 venue `ccxt`。`.` 同时是 Vela provider 段接受的字符,也是本仓库旧写法
 * (`BINANCE`)用过的分隔符。
 */
export const VENUE_NAMESPACE = 'ccxt';

/**
 * 上游 ccxt 交易所 id → 本插件的 venue id。
 * @param exchangeId - ccxt 的交易所 id(`coinbase` / `gate` …)。
 * @returns `ccxt.<exchangeId>`。
 */
export function venueIdOfExchange(exchangeId: string): string {
  return `${VENUE_NAMESPACE}.${exchangeId.trim().toLowerCase()}`;
}

/**
 * venue id → 上游 ccxt 交易所 id。
 *
 * 这是「命名空间」的唯一反解析处:venue/lake/detail/执行器都从它拿交易所 id,
 * 而不是各自记一份映射。不是本命名空间(例如派生源 `okx_spot_<conn>`)返回
 * undefined,由调用方决定回退。
 * @param venueId - 注册进核心的 venue id。
 * @returns 交易所 id;不带命名空间时 undefined。
 */
export function exchangeIdOfVenue(venueId: string): string | undefined {
  const value = venueId.trim().toLowerCase();
  const prefix = `${VENUE_NAMESPACE}.`;
  if (!value.startsWith(prefix)) return undefined;
  const rest = value.slice(prefix.length);
  return rest === '' ? undefined : rest;
}

/** 一个源以哪个规范市场身份提供(`spot` / `linear-usdc` …)。 */
export type CcxtMarketKind = string;

/** 一条默认源。 */
export interface CcxtSource {
  /** venue id,一律是 `ccxt.<exchangeId>`(见 {@link venueIdOfExchange})。 */
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly order: number;
  /** 只在这个市场身份里枚举标的;`bars` 不受它限制。 */
  readonly market: CcxtMarketKind;
  /** Vela 周期;缺省用 {@link DEFAULT_TIMEFRAMES}(保守 9 档,不是 ccxt 全集)。 */
  readonly timeframes?: readonly string[];
  /** 单页上限;缺省 1000。 */
  readonly maxLimit?: number;
  /** curated 源是否支持 sandbox;缺省 false。 */
  readonly sandbox?: boolean;
}

/**
 * 未发现交易所元数据时的保守周期表。
 *
 * 不能用 `CCXT_TIMEFRAMES` 全集：那会把 2h/6h/8h/12h 也声明给只支持 1h/4h 的
 * 交易所（kraken 这类），菜单里就会出现点下去必然失败的档位。发现一次后由
 * `ccxtVelaTimeframes(info.timeframes)` 收窄；客户端 fallback 也用这张表，
 * 保证「宿主还没发现」与「浏览器周期表」是同一份。
 */
export const DEFAULT_TIMEFRAMES = ['1', '5', '15', '30', '60', '240', 'D', 'W', 'M'] as const;

/** 一条源在未发现前可声明的周期。 */
export function timeframesOf(source: CcxtSource): readonly string[] {
  return source.timeframes ?? DEFAULT_TIMEFRAMES;
}

/** 默认源列表。 */
export const SOURCES: readonly CcxtSource[] = [
  {
    id: venueIdOfExchange('coinbase'),
    label: 'Coinbase',
    description: 'Coinbase USD spot public data (ccxt)',
    order: 1,
    market: 'spot',
    // Coinbase Exchange 只提供这六档;多写会让用户点到就报错。
    timeframes: ['1', '5', '15', '60', '360', 'D'],
    maxLimit: 300,
  },
  {
    id: venueIdOfExchange('hyperliquid'),
    label: 'Hyperliquid',
    description: 'Hyperliquid perpetual public data (ccxt)',
    order: 2,
    // Hyperliquid 的永续以 USDC 结算；这是这家交易所的协议知识，不能当默认值。
    market: 'linear-usdc',
    timeframes: DEFAULT_TIMEFRAMES,
    maxLimit: 5000,
  },
  {
    // ccxt 里的 `polymarket` 是**永续站**;预测市场由独立 provider 以 venue
    // `polymarket` 注册。命名空间让两者各有稳定身份,不靠注册顺序决胜负。
    id: venueIdOfExchange('polymarket'),
    label: 'Polymarket Perps',
    description: 'Polymarket perpetual futures public data (ccxt)',
    order: 3,
    // 上游 instruments 的 quote_asset 是 pUSD(1:1 抵押/结算代币),价格却以 USD 计。
    // 这不是「默认 USDT」式的猜测:ccxt 的 parseMarket 就是这么给 settle 的。
    market: 'linear-pusd',
    // ccxt 这家交易所声明了 1m/5m/15m/30m/1h/4h/6h/12h/1d/1w(没有月线)。
    timeframes: ['1', '5', '15', '30', '60', '240', '360', '720', 'D', 'W'],
    maxLimit: 1000,
  },
  { id: venueIdOfExchange('okx'), label: 'OKX', description: 'OKX spot public data (ccxt)', order: 20, market: 'spot', sandbox: true },
  { id: venueIdOfExchange('bybit'), label: 'Bybit', description: 'Bybit spot public data (ccxt)', order: 21, market: 'spot', sandbox: true },
  { id: venueIdOfExchange('kraken'), label: 'Kraken', description: 'Kraken spot public data (ccxt)', order: 22, market: 'spot', sandbox: true },
];
