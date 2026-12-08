// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `worldbank:commodities` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * World Bank 是 Pink Sheet（商品价格月报）的**发布方**：价格汇编自市场报价，月度、
 * 名义美元；另有一个 2010=100 的指数页签。载荷与宏观三件套一致 ——
 * `{ readings: [{ id, label, unit, points }] }`，每个品种是一条序列。
 *
 * @module dsh-invest-provider-worldbank/shared/datasets
 */

/** dataset id。 */
export const COMMODITIES_DATASET = 'worldbank:commodities';

/** 两个页签：名义美元价格 / 2010=100 指数。 */
export const SHEETS = ['prices', 'indices'] as const;

/** 页签。 */
export type Sheet = (typeof SHEETS)[number];

/** 缺省页签。 */
export const SHEET_DEFAULT: Sheet = 'prices';

/**
 * 参数名 → 上游工作表名。
 *
 * 上游是 multi-sheet + 说明行，表头按页签名定位，不按工作表序号。
 */
export const SHEET_NAME: Readonly<Record<Sheet, string>> = {
  prices: 'Monthly Prices',
  indices: 'Monthly Indices',
};

/** 商品组。`all` = 不过滤。 */
export const GROUPS = ['energy', 'metals', 'agriculture', 'fertilizers', 'all'] as const;

/** 商品组。 */
export type CommodityGroup = (typeof GROUPS)[number];

/** 缺省商品组。 */
export const GROUP_DEFAULT: CommodityGroup = 'energy';

/**
 * 上游的月度价页面。
 *
 * 页面正文里带 xlsx 的**版本化**链接（`thedocs.worldbank.org/en/doc/<hash>-0050012026/…`），
 * 每次改版都会换 hash，所以先读页面拿链接，读不到才用下面的常量。
 */
export const PAGE_URL = 'https://www.worldbank.org/en/research/commodity-markets';

/** 上游文件名（页面里的链接与常量都指向它）。 */
export const XLSX_FILE = 'CMO-Historical-Data-Monthly.xlsx';

/** 页面找不到链接时的回退常量（2026-11-28 的版本）。 */
export const XLSX_FALLBACK_URL = 'https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-worldbank/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 月度数据，6 小时一读足够。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 与轮询下限同一个节奏：上游每月只更新一次文件。 */
export const CACHE_TTL_MS = MIN_INTERVAL_MS;

/** 最少一个点。 */
export const LIMIT_MIN = 1;

/** 最多 2000 个月度点：1960 至今年 ~800 个月，2000 已经覆盖整段历史。 */
export const LIMIT_MAX = 2000;

/** 缺省每个品种保留多少个点（取末尾）。 */
export const LIMIT_DEFAULT = 600;

/** 一次 read 最多几条 readings（载荷上限，避免 `group=all` 回 71 条）。 */
export const MAX_READINGS = 12;

/** 品种名子串的最大长度。 */
export const COMMODITY_MAX = 64;

/** 页签 → 载荷里的单位。 */
export const UNIT: Readonly<Record<Sheet, 'usd' | 'index'>> = {
  prices: 'usd',
  indices: 'index',
};

/** 序列上的一个点。 */
export interface SeriesPoint {
  /** 观测月 `YYYY-MM`。 */
  readonly date: string;
  readonly value: number;
}

/** 一条序列 = 一个品种或上游的一列指数。 */
export interface Reading {
  /** 上游列名（去掉脚注星号），可追溯到页签里的表头。 */
  readonly id: string;
  /** 人可读标签（目前与 id 相同）。 */
  readonly label: string;
  /** `usd` = 名义美元价格；`index` = 2010=100。 */
  readonly unit: 'usd' | 'index';
  /** 升序（旧 → 新）。 */
  readonly points: readonly SeriesPoint[];
}

/** 一次 read 的载荷。 */
export interface CommodityPayload {
  readonly readings: readonly Reading[];
}

/**
 * 合法且真实存在的 `YYYY-MM`。
 * @param value - 待判定的值。
 * @returns 形如 `2026-10` 时为 true。
 */
export function isMonth(value: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (match === null) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

/**
 * 上游的月份标签 → `YYYY-MM`。
 *
 * 上游写 `1960M01`（历史文件里也有 `1960M1` 这种写法）；不认的形式返回 undefined，
 * 调用方据此区分「表头/数据行」而不是把整行当成坏值。
 * @param value - 单元格原值。
 * @returns `YYYY-MM`；不是月份时 undefined。
 */
export function monthOfLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const monthly = /^(\d{4})[Mm](\d{1,2})$/.exec(text);
  if (monthly !== null) {
    const month = Number(monthly[2]);
    return month >= 1 && month <= 12 ? `${monthly[1]}-${String(month).padStart(2, '0')}` : undefined;
  }
  return isMonth(text) ? text : undefined;
}
