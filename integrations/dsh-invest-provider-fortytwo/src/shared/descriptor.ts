// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 42.space 源的身份与出厂参数。
 *
 * 上游是 42 的公开只读 REST API（`rest.ft.42.space`，文档标注 Alpha）：市场目录、
 * 结果代币价格/K 线、报价与市场详情都免认证。交易在 BNB Chain 的合约上（mint /
 * redeem / claim），REST 没有下单接口，执行面仅提供本地模拟盘。
 *
 * 注意价格语义：42 的 outcome token 价格是 USDT 计价的结果代币价格，不是固定
 * 1 美元结算合约里的概率；核心按原始价格展示，不做 0–1 夹逼，也不要求价格和为 1。
 *
 * @module dsh-invest-provider-fortytwo/shared/descriptor
 */

/** 提供它的 npm 包名；宿主按它把 venue 归到这个包。 */
export const PLUGIN_NAME = 'dsh-invest-provider-fortytwo';

/** 注册表 / venue id。图表里的写法是 `fortytwo:<marketAddress>.<tokenId>`。 */
export const VENUE_ID = 'fortytwo';

/** 诊断前缀（日志/告警都带它）。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/** 设置页显示名（双语）。 */
export const VENUE_LABEL = { zh: '42.space', en: '42.space' } as const;

/** 一句话说明（插件页的数据源列表读它）。 */
export const VENUE_DESCRIPTION = {
  zh: '42.space 事件结果代币：目录、USDT 价格 K 线、报价与简况。支持本地模拟盘，不执行链上交易。',
  en: '42.space event outcome tokens: catalog, USDT price candles, quotes and profiles. Local paper trading only, without on-chain transactions.',
} as const;

/** 设置页的外链。 */
export const VENUE_LINKS = [
  { rel: 'homepage', url: 'https://42.space' },
  { rel: 'docs', url: 'https://docs.42.space' },
] as const;

/** 资产类别：事件结果代币。 */
export const ASSET_CLASS = 'prediction';

/** 市场类型（核心的展示分组；身份由 market family 决定）。 */
export const MARKET_TYPE = 'spot';

/** 规范市场键（与核心的 `marketKey('prediction')` 同值）。 */
export const MARKET_KEY = 'prediction';

/** 市场声明上给人看的那一行。 */
export const MARKET_DISPLAY = { zh: '事件结果市场', en: 'Event outcome markets' } as const;

/** 排序：紧跟预测市场那一组。 */
export const VENUE_ORDER = 20;

/**
 * 上游 origin。
 *
 * 末尾带斜杠：所有 URL 都按 `${BASE}<path>` 拼。
 */
export const BASE = 'https://rest.ft.42.space/';

/** 出站 UA（所有请求都带）。 */
export const USER_AGENT = 'dsh-invest-provider-fortytwo/0.1 (support@dsh-invest.com)';

/** 目录读几页（每页 100）。 */
export const CATALOG_PAGES = 3;

/** `/api/v1/markets` 单页上限（超过 100 要上游压缩，取 100 避免 406）。 */
export const CATALOG_PAGE_SIZE = 100;

/**
 * 能兑现的周期。
 *
 * 42 的 OHLC 接口原生支持这些档位；它们与契约写法一致（`1s` / `3m` / `2h` 等）。
 * 42 没有 `5m`、`15m`、`1h`、`4h`、`1w`、`1M` 这些增量桶，不声明它们。
 */
export const HISTORY_TIMEFRAMES = [
  '1s',
  '10s',
  '1m',
  '3m',
  '30m',
  '2h',
  '6h',
  '12h',
  '1d',
] as const;

/** 上游单次 OHLC 请求的最大数据点。 */
export const HISTORY_MAX_POINTS = 5000;

/** 报价批量端点单次最多 50 个 token id。 */
export const QUOTE_BATCH = 50;

/** 详情页的展示名与优先级。 */
export const DETAIL_LABEL = { zh: '42.space', en: '42.space' } as const;
export const DETAIL_PRIORITY = 60;

/** 标的语法：`0x` + 40 位十六进制地址 + `.` + 十进制 token id。 */
export const TICKER_PATTERN = /^0x[0-9a-fA-F]{40}\.[0-9]+$/;

/** ticker 长度上限（地址 42 + 点 + uint256 十进制最多 78 位）。 */
export const TICKER_MAX_LENGTH = 140;
