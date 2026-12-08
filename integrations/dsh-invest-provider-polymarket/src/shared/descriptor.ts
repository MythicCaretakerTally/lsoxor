// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Polymarket 源的身份与出厂参数。
 *
 * 只留一份字面量:注册表 id、`/data/:venue/*` 的 venue 段、图表标的
 * `polymarket:<marketId>.<outcomeIndex>` 的前半段都读这里。
 *
 * 三个上游:
 *  · `gamma-api.polymarket.com` —— 市场元数据(问题、outcome 标签、CLOB token id、
 *    成交量、24h 涨跌)。目录与快照都读它。
 *  · `clob.polymarket.com` —— 交易与价格序列。本包只用 `prices-history`(概率序列)
 *    与 `book`(盘口)以及原生 CLOB 下单。
 *  · `data-api.polymarket.com` —— live 账户的持仓(`GET /v2/positions`)。
 *
 * @module dsh-invest-provider-polymarket/shared/descriptor
 */

/** 注册表 / venue id。不能带连字符:Vela 的 provider 段只认 `[A-Za-z0-9_.]`。 */
export const VENUE_ID = 'polymarket';

/** 插件的 loader 名(诊断/日志前缀都用它)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-polymarket';

/** 诊断前缀。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/** 设置页显示名(双语)。 */
export const VENUE_LABEL = { zh: 'Polymarket 预测市场', en: 'Polymarket' } as const;

/** 一句话说明(设置页的插件数据源列表读它)。 */
export const VENUE_DESCRIPTION = {
  zh: 'Polymarket 事件合约:0–1 概率行情,本地 paper 模拟盘 + 原生 CLOB live(需钱包签名与 CLOB API 凭据)。',
  en: 'Polymarket event contracts: 0–1 probability markets, local paper trading plus native CLOB live (wallet signature and CLOB API credentials required).',
} as const;

/** 设置页的外链。 */
export const VENUE_LINKS = [
  { rel: 'homepage', url: 'https://polymarket.com' },
  { rel: 'docs', url: 'https://docs.polymarket.com' },
] as const;

/**
 * 资产类别。
 *
 * 预测市场是核心 `ASSET_CLASSES` 里独立的一类:价格天然落在 0–1、没有复权、
 * 结算只有「归 1 / 归 0」两种结果。把它塞进 `crypto` 会让自选的涨跌与筛选
 * 把它当成币种(多空、成交量口径都不同)。核心的这一个成员就是为它加的。
 */
export const ASSET_CLASS = 'prediction';

/**
 * 市场类型。
 *
 * 事件合约不是衍生品:买的是「现在」的一份 outcome 代币,没有到期行权价。
 * 核心的 `marketType` 只用于展示分组,这里沿用 `spot` 这一档;实际身份在
 * 市场家族(`family: 'prediction'`)与 `assetClass: 'prediction'` 上。
 */
export const MARKET_TYPE = 'spot';

/** 规范市场键(与核心的 `marketKey('prediction')` 同值)。 */
export const MARKET_KEY = 'prediction';

/** 市场声明上给人看的那一行。 */
export const MARKET_DISPLAY = { zh: '预测市场', en: 'Prediction markets' } as const;

/** 排序:放在股票/加密源之后,仍在资讯源之前。 */
export const VENUE_ORDER = 18;

/** Gamma(元数据)origin。 */
export const GAMMA_BASE = 'https://gamma-api.polymarket.com';

/** CLOB(交易与价格)origin。 */
export const CLOB_BASE = 'https://clob.polymarket.com';

/** Data API(持仓)origin。 */
export const DATA_API_BASE = 'https://data-api.polymarket.com';

/** CLOB 用户 WebSocket(订单/成交变化)。 */
export const CLOB_USER_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/user';

/**
 * 目录按 24h 成交量取前几页。
 *
 * Gamma 单页上限是 **100**(传 500 也只回 100),所以页数就是请求数。三页 = 300 个
 * 活跃市场(实测约 600 个 outcome、1.7 MB):覆盖住了「有人搜得到」的那一段。
 * 再多会让图表打开时预注册的标的表变成几 MB,与 chart-page 里那条 1.9 MB 的取舍
 * 冲突;更冷门的市场不在目录里,但**已经知道 ticker 的图仍然能读**(历史只按
 * market id 取数,不依赖目录)。
 */
export const CATALOG_PAGES = 3;

/** Gamma 单页市场上限(上游硬上限)。 */
export const CATALOG_PAGE_SIZE = 100;

/** 目录最多列多少个 outcome;超过就截断(不会把整页放大到无界)。 */
export const CATALOG_MAX_OUTCOMES = 1200;

/**
 * 能兑现的周期。
 *
 * `1h` 是上游 `fidelity=60` 的原生粒度;`4h` 由 1h 点聚成 4 小时桶;日/周/月由
 * `fidelity=1440` 的日点集聚成。不声明分钟级:预测市场的价格是阶梯,
 * 1 分钟桶里大部分是同一个数,徒增上游请求。也**不**声明它做不到的周期。
 */
export const HISTORY_TIMEFRAMES = ['1h', '4h', '1d', '1w', '1M'] as const;

/**
 * 单页根数上限。
 *
 * 它是**本包**返给路由的上限;真正决定上游请求数的是下面那条 15 天窗口。
 * 与核心传输层的 5000 对齐,避免出现「路由肯收、provider 却永远返回更少」。
 */
export const HISTORY_PAGE_SIZE = 2000;

/**
 * `prices-history` 的 `fidelity`(分钟)——**必须比周期细**。
 *
 * 这是 2026-11-17 的真实事故:最初按「fidelity = 周期」取值(1h → 60、日线 → 1440),
 * 于是一个桶里只有**一个**采样点,聚出来的每根 K 线都是 `O=H=L=C` 的十字星。
 * Vela 对零振幅的蜡烛什么都不画 —— 图表的图例有 OHLC、价格轴也对,画面却是空的
 * (价格线还在),看起来像「没有数据」。
 *
 * 所以 1h 用 5 分钟点(每小时 12 个点)、4h 用 15 分钟点、日线用 60 分钟点、
 * 周/月用 4 小时点:代价是每 15 天窗口多传 40–120 KB,换到的是真实的 high/low。
 */
export const FIDELITY_MINUTES: Readonly<Record<string, number>> = Object.freeze({
  '1h': 5,
  '4h': 15,
  '1d': 60,
  '1w': 240,
  '1M': 240,
});

/**
 * `prices-history` 单次允许的最大时间跨度(秒)。
 *
 * 上游对 `startTs`/`endTs` 跨度有 15 天上限,超了回 400
 * (`'startTs' and 'endTs' interval is too long`)。所以任何窗口都按 15 天切片;
 * 这个值不随 fidelity 变(实测 1440 也一样)。
 */
export const PRICES_HISTORY_MAX_WINDOW_SECONDS = 15 * 86_400;

/**
 * 一次 `history.fetch` 最多向上游发多少个 15 天切片。
 *
 * 它同时是延迟上界:切片并发 6,单页最多 24 × 15 天 = 360 天。超出部分不是错误 ——
 * 返回一页「紧邻 to 的」更短的页,图表的回溯分页会接着要更早的那一页。
 */
export const HISTORY_MAX_WINDOWS = 24;
/** Gamma /events/keyset 在 limit>50 时强制 gzip；固定 50 走普通 REST。 */
export const EVENT_KEYSET_PAGE_SIZE = 50;

/** 切片请求的并发上限(上游是公共端点,别一次打满)。 */
export const HISTORY_WINDOW_CONCURRENCY = 6;
/** CLOB prices-history 官方 30/min；按 2.2s 一条摊平，给其它请求留余量。 */
export const HISTORY_MIN_INTERVAL_MS = 2200;
export const HISTORY_RETRY_DELAY_MS = 5_000;

/** 详情面板「来源」处显示的名字。 */
export const DETAIL_LABEL = { zh: 'Polymarket', en: 'Polymarket' } as const;

/** 详情 provider 的排序(数字小的先)。 */
export const DETAIL_PRIORITY = 60;

/** token 元数据缓存的上限(只缓存不可变的 token id / outcome 标签)。 */
export const TOKEN_CACHE_LIMIT = 1024;

/**
 * 一个 outcome 的 ticker:`<marketId>.<outcomeIndex>`。
 *
 * 为什么不用 slug:slug 会在重名时被上游改成 `<slug>-568` 这类形式,拿它当持久
 * 身份会让已存的图表在某天指向另一个市场。market id 是数字且稳定;可读性由
 * 目录里的 description(问题 + outcome)提供,图表图例读的是它。
 */
export const TICKER_PATTERN = /^(\d{1,20})(?:\.(\d{1,3}))?$/;
