// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Infoway 的纯数据描述:包名、源站、凭据引用名、周期、页宽与端点词汇。
 *
 * shared 里不出现 `ctx`、不发请求、不读环境变量 —— 它同时被打包进 host 产物与
 * 测试,只放能在两边安全共用的字面量。
 *
 * @module dsh-invest-provider-infoway/shared/descriptor
 */

import type { LocalizedText, Resolution } from 'dsh-invest';

/** 包名(宿主 loader 诊断、provider 归属都用它)。 */
export const PLUGIN_NAME = 'dsh-invest-provider-infoway';

/** 日志前缀:console 后备与宿主 logger 共用。 */
export const LOG_PREFIX = `[${PLUGIN_NAME}]`;

/** 源站。HTTP 只有这一个 host,业务路径区分市场。 */
export const API_ORIGIN = 'https://data.infoway.io';

/**
 * 凭据引用名。
 *
 * 它同时是官方凭据域的引用名、`.env` 里的变量名与启动环境变量名 —— 三个名字
 * 必须一致,否则「只写进 `.env` 的部署」在界面里会显示未配置,而请求其实是通的。
 */
export const KEY_REF = 'INFOWAY_API_KEY';

/** 外链:文档与申请 Key。 */
export const SOURCE_LINKS = [
  {
    rel: 'docs',
    url: 'https://docs.infoway.io/en-docs/getting-started/quickstart',
    label: { zh: 'Infoway API 文档', en: 'Infoway API docs' },
  },
  {
    rel: 'api-key',
    url: 'https://docs.infoway.io/en-docs/getting-started/api-key-application',
    label: { zh: '申请 Infoway API Key', en: 'Apply for an Infoway API key' },
  },
] as const;

/** 页宽 = 上游单产品单次真实上限。请求更大时上游回 `ret=503`。 */
export const PAGE_SIZE = 500;

/** 请求之间的基线间隔(毫秒)。免费档实测 1 次/秒;1100 可以完全避开 429。 */
export const DEFAULT_REQUEST_INTERVAL_MS = 120;

/** 目录缓存时长(分钟)。目录一天只变一次。 */
export const DEFAULT_CATALOG_TTL_MINUTES = 360;

/** 缺省根数(与宿主给纯 REST 源的默认一致)。 */
export const DEFAULT_LIMIT = 300;

/** 目录的内存缓存时长。目录一天只变一次,6 小时足够新、也足够省调用。 */
export const CATALOG_TTL_MS = 6 * 3_600_000;

/**
 * 契约层周期 → 上游 `klineType`。
 *
 * 上游一共有 1–12 十二档;契约层只有十档能翻成 Vela 写法(`1q` / `1y` 没有
 * Vela 的周期码,写进 caps 会被注册期校验拒掉),所以这里只列能兑现的十档。
 */
export const KLINE_TYPE: Readonly<Record<string, number>> = Object.freeze({
  '1m': 1,
  '5m': 2,
  '15m': 3,
  '30m': 4,
  '1h': 5,
  '2h': 6,
  '4h': 7,
  '1d': 8,
  '1w': 9,
  '1M': 10,
});

/** 股票与加密的周期表:十档全部原生。 */
export const EQUITY_TIMEFRAMES: readonly Resolution[] = Object.freeze([
  '1m', '5m', '15m', '30m', '1h', '2h', '4h', '1d', '1w', '1M',
]);

/**
 * 外汇的周期表:**没有周/月**。
 *
 * 上游的 `common` 通道在周/月边界上会同时给出两根重叠的 bar(Sunday 22:00 UTC
 * 的市场开盘那根 + Monday 00:00 的整周那根,成交量各是半周),两根都自称是那一周。
 * 采信哪一根要靠猜,而猜错就是图表上的假缺口;所以这里不声明这两个周期。
 * 日线及以下的时间戳是干净的 00:00 UTC。
 */
export const FX_TIMEFRAMES: readonly Resolution[] = Object.freeze([
  '1m', '5m', '15m', '30m', '1h', '2h', '4h', '1d',
]);

/** 一个根 bar 的日历跨度估算(缺 `from` 时用它倒推窗口)。 */
export function spanMsOf(timeframe: string): number {
  switch (timeframe) {
    case '1m': return 60_000;
    case '5m': return 300_000;
    case '15m': return 900_000;
    case '30m': return 1_800_000;
    case '1h': return 3_600_000;
    case '2h': return 7_200_000;
    case '4h': return 14_400_000;
    case '1w': return 7 * 86_400_000;
    case '1M': return 31 * 86_400_000;
    default: return 86_400_000;
  }
}

/**
 * 每个市场的上游业务段。它与 `spec.business` 同义,单独导出是为了让测试与
 * README 能引用同一份字面量,而不是各写一遍。
 */
export const BUSINESS = {
  stock: 'stock',
  japan: 'japan',
  india: 'india',
  korea: 'korea',
  taiwan: 'taiwan',
  crypto: 'crypto',
  common: 'common',
} as const;

/** 上游业务段。 */
export type InfowayBusiness = (typeof BUSINESS)[keyof typeof BUSINESS];

/** 各市场的中文/英文名,venue 级与 README 共用。 */
export const MARKET_LABELS = {
  us: { zh: '美股', en: 'US equities' },
  hk: { zh: '港股', en: 'Hong Kong equities' },
  cn: { zh: 'A 股', en: 'China A-shares' },
  jp: { zh: '日股', en: 'Japan equities' },
  in: { zh: '印股', en: 'India equities' },
  kr: { zh: '韩股', en: 'Korea equities' },
  tw: { zh: '台股', en: 'Taiwan equities' },
  crypto: { zh: '加密货币', en: 'Crypto' },
  fx: { zh: '外汇/贵金属', en: 'FX & metals' },
} satisfies Record<string, LocalizedText>;
