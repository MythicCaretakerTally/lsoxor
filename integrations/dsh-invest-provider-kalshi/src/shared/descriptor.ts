// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Kalshi 源的身份与出厂参数。
 *
 * 公开行情（`/trade-api/v2` 下的 markets / candlesticks / 单市场详情）免认证；
 * 账户与下单要 `KALSHI-ACCESS-*` 头，签名是 `ts+METHOD+path`（RSA-PSS 或 Ed25519）。
 * 生产与 demo 的 origin / WebSocket 地址、凭据环境变量名只在这里写一次。
 *
 * 所有常量只在这里写一次：venue id、`/data/:venue/*` 的 venue 段、目录页数与
 * 周期表都读它。
 *
 * @module dsh-invest-provider-kalshi/shared/descriptor
 */

/** 提供它的 npm 包名；宿主按它把 venue 归到这个包。 */
export const PLUGIN_NAME = 'dsh-invest-provider-kalshi';

/** 注册表 / venue id。图表里的写法是 `kalshi:KXBTCD-26NOV2817-T58999.99`。 */
export const VENUE_ID = 'kalshi';

/** 诊断前缀（日志/告警都带它）。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/** 设置页显示名（双语）。 */
export const VENUE_LABEL = { zh: 'Kalshi 预测市场', en: 'Kalshi' } as const;

/** 一句话说明（插件页的数据源列表读它）。 */
export const VENUE_DESCRIPTION = {
  zh: 'Kalshi 事件合约：以 0–1 的美元价格成交的「是/否」市场。公开行情、本地模拟盘与 testnet/live 交易。',
  en: 'Kalshi event contracts: yes/no markets that trade between $0 and $1. Public market data, local paper trading and testnet/live trading.',
} as const;

/** 设置页的外链。 */
export const VENUE_LINKS = [
  { rel: 'homepage', url: 'https://kalshi.com' },
  { rel: 'docs', url: 'https://docs.kalshi.com' },
] as const;

/**
 * 资产类别。
 *
 * 预测市场在核心的 `ASSET_CLASSES` 里独立一类：价格天然落在 0–1（美元即概率），
 * 没有复权，结算只有「归 1 / 归 0」。塞进 `crypto` 会让自选的涨跌口径与筛股
 * 把它当成币种。
 */
export const ASSET_CLASS = 'prediction';

/**
 * 市场类型。
 *
 * 事件合约不是衍生品：买的是「现在」的一份 outcome，没有到期行权价。
 * 核心的 `marketType` 只用于展示分组，沿用 `spot`；实际身份在市场家族
 * (`family: 'prediction'`) 与 `assetClass: 'prediction'` 上。
 */
export const MARKET_TYPE = 'spot';

/** 规范市场键（与核心的 `marketKey('prediction')` 同值）。 */
export const MARKET_KEY = 'prediction';

/** 市场声明上给人看的那一行。 */
export const MARKET_DISPLAY = { zh: '预测市场', en: 'Prediction markets' } as const;

/** 排序：紧跟 `polymarket`（18），仍在资讯源之前。 */
export const VENUE_ORDER = 19;

/**
 * 上游 origin。
 *
 * 用 `api.elections.kalshi.com` 而不是 `trading-api.kalshi.com`：前者是公开行情
 * 网关，免认证；后者在 2026 年已把行情与交易拆开，本包只读行情所以不需要它。
 *
 * 末尾带斜杠：所有 URL 都按 `${BASE}<path>` 拼，构建自检也按带斜杠的路径前缀
 * 找「三个端点都真的被打包了」的证据。
 */
export const BASE = 'https://api.elections.kalshi.com/trade-api/v2/';

/** 出站 UA（所有请求都带，包括目录、K 线与详情）。 */
export const USER_AGENT = 'dsh-invest-provider-kalshi/0.1 (support@dsh-invest.com)';

/**
 * 目录读几页（每页 100）。
 *
 * 三页 = 300 个活跃市场：够覆盖「有人搜得到」的那一段，又不会让图表打开时
 * 预注册的标的表变成几 MB。不在目录里的市场仍可按 ticker 画图 —— 历史只按
 * 标的自己回数，不依赖目录。
 */
export const CATALOG_PAGES = 3;

/** `/markets` 单页上限（上游 `limit` 的常用值；传 1000 也能回，但那是 4.6 MB）。 */
export const CATALOG_PAGE_SIZE = 100;

/**
 * multivariate 组合市场的 ticker 前缀。
 *
 * 上游把「多条合约拼成一个组合」的市场也列在 `/markets` 里，它们的 title 是
 * 一长串拼接条件，对图表与自选没有意义。目录按前缀剔掉。
 *
 * ⚠️ 2026-11-28 实测：不带 `mve_filter=exclude` 时，`status=open` 的前 **1000** 个
 * 市场 **全部**是 `KXMVE…` 组合（限 1000 也是 1000/1000）。所以目录请求**也**带上
 * 上游的 `mve_filter=exclude`，本地前缀过滤只是契约兜底（防止上游忽略该参数时
 * 目录被组合市场淹没）。
 */
export const MVE_TICKER_PREFIX = 'KXMVE';

/**
 * 标的语法：`[A-Z0-9.-]`，首字符必须是字母或数字。
 *
 * **必须允许小数点**：Kalshi 的合约 ticker 把行权价写进代码，例如
 * `KXBTCD-26NOV2817-T71249.99`。只写 `[A-Z0-9-]` 会把这类真实合约挡在
 * `not-covered` 外面（2026-11-28 实测确实存在）。
 */
export const TICKER_PATTERN = /^[A-Z0-9][A-Z0-9.-]*$/;

/** ticker 长度上限（上游没有公开限制；这里只挡离谱输入）。 */
export const TICKER_MAX_LENGTH = 128;

/**
 * 能兑现的周期。
 *
 * `1h` 是上游 `period_interval=60` 的原生粒度；`1d` **本地**由 1h 聚成
 * 00:00 UTC 的日桶。`period_interval=1440` 实测**恒回空数组**（2026-11-28），
 * 所以不声明上游日线；`1` 分钟可用但预测市场是阶梯价，分钟级只放大请求量。
 */
export const HISTORY_TIMEFRAMES = ['1h', '1d'] as const;

/**
 * 单页根数上限。
 *
 * 与核心传输层的 5000 对齐，同时是 `1d` 聚合最多需要的 1h 根数（1000 天 × 24）。
 */
export const HISTORY_PAGE_SIZE = 1000;

/** 上游 K 线的采样周期（秒）。`1d` 也从它聚合，所以只有这一个值。 */
export const SOURCE_PERIOD_SECONDS = 3600;

/**
 * 上游单次 candlesticks 请求最多回多少根。
 *
 * 这是 400 响应正文里的数：`max candlesticks: 5000`（实测 5000 小时可、
 * 5001 小时回 400）。所以请求窗口必须按 5000 根切，超了会被上游整条拒掉。
 */
export const UPSTREAM_MAX_CANDLES = 5000;

/**
 * 一次 `history.fetch` 最多切几段。
 *
 * 1h 一页（1000 根 = 1000 小时）一段就够；1d 一页（1000 天 = 24000 小时）需要
 * 五段。六段是上界：既覆盖一页，又不让一个离谱的 `from` 变成几十次上游请求。
 */
export const HISTORY_MAX_SLICES = 6;

/** 批量报价的并发上限。上游没有批量端点，每只标的一次 `/markets/{ticker}`。 */
export const QUOTE_CONCURRENCY = 10;

/**
 * 批量报价能填的非基础字段。
 *
 * `bid` / `ask` 是 Kalshi 的买一/卖一（美元），`last` 是最近成交价；
 * `trade-volume` 与 `open-interest` 是合约张数。注意**不能**叫 `volume` ——
 * 它在核心的 `BASE_QUOTE_FIELDS` 里，会被 `cells` 的过滤丢掉。
 */
export const QUOTE_FIELDS = ['bid', 'ask', 'last', 'trade-volume', 'open-interest'] as const;

/** 详情面板「来源」处显示的名字。 */
export const DETAIL_LABEL = { zh: 'Kalshi', en: 'Kalshi' } as const;

/** 详情 provider 的排序（数字小的先）。 */
export const DETAIL_PRIORITY = 60;

/** 一天（毫秒）；`1d` 的窗口回推与日桶都用它。 */
export const DAY_MS = 86_400_000;

/** 一小时（毫秒）。 */
export const HOUR_MS = 3_600_000;

/** 生产环境的 REST origin（不含 `/trade-api/v2`）。 */
export const API_ORIGIN_LIVE = 'https://api.elections.kalshi.com';

/** Kalshi demo 环境的 REST origin（不含 `/trade-api/v2`）。 */
export const API_ORIGIN_DEMO = 'https://demo-api.kalshi.co';

/** REST 路径前缀；签名必须带它，但没有 query string。 */
export const API_PREFIX = '/trade-api/v2';

/** 生产环境的用户数据 WebSocket 地址（共享 host，全通道）。 */
export const WS_URL_LIVE = 'wss://api.elections.kalshi.com/trade-api/ws/v2';

/** demo 环境的用户数据 WebSocket 地址。 */
export const WS_URL_DEMO = 'wss://demo-api.kalshi.co/trade-api/ws/v2';

/** WebSocket 握手要签的 path。 */
export const WS_PATH = '/trade-api/ws/v2';

/** live 凭据的环境变量默认值。 */
export const LIVE_CREDENTIAL_ENV = {
  keyId: 'KALSHI_API_KEY_ID',
  privateKey: 'KALSHI_PRIVATE_KEY',
} as const;

/** testnet（Kalshi demo）凭据的环境变量默认值。 */
export const DEMO_CREDENTIAL_ENV = {
  keyId: 'KALSHI_DEMO_API_KEY_ID',
  privateKey: 'KALSHI_DEMO_PRIVATE_KEY',
} as const;

/** 执行器声明的三种模式；paper 是核心包提供的本地模拟盘。 */
export const EXECUTION_MODES = ['paper', 'testnet', 'live'] as const;
