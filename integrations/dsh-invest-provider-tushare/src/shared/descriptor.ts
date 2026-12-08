/**
 * TuShare 的纯数据描述：包名、源站、凭据引用名、周期与市场、端点名。
 *
 * shared 里不许出现 `ctx`、不发请求、不读环境变量 —— 它同时被打包进 host 产物与
 * 测试，只放能在两边安全共用的字面量。
 *
 * @module dsh-invest-provider-tushare/shared/descriptor
 */

import type { LocalizedText } from 'dsh-invest';

/** 包名（宿主 loader 诊断、provider 归属都用它）。 */
export const PLUGIN_NAME = 'dsh-invest-provider-tushare';

/** 日志前缀：console 后备与宿主 logger 共用。 */
export const LOG_PREFIX = '[dsh-invest-provider-tushare]';

/** venue id。图表可见的 id 只用 `[a-z0-9_.]`（Vela 的 provider 段不认 `-`）。 */
export const SOURCE_ID = 'tushare';

/** 展示名。 */
export const SOURCE_LABEL: LocalizedText = { zh: 'TuShare', en: 'TuShare' };

/** 一句话说明（选择器与插件页显示）。 */
export const SOURCE_DESCRIPTION: LocalizedText = {
  zh: 'A 股目录与日/周/月 K 线（前复权/后复权），另有估值、财务与资金面数据面',
  en: 'China A-share catalog and daily/weekly/monthly K-lines (forward/backward adjusted), plus valuation, fundamentals and money-flow datasets',
};

/** 外链。 */
export const SOURCE_LINKS = [
  { rel: 'docs', url: 'https://tushare.pro/document/2', label: { zh: 'TuShare 数据接口文档', en: 'TuShare API reference' } },
  { rel: 'api-key', url: 'https://tushare.pro/user/token', label: { zh: 'TuShare Token', en: 'TuShare token' } },
] as const;

/**
 * 唯一的上游端点。
 *
 * TuShare Pro 刻意只有一个地址：接口名写在 POST body 的 `api_name` 里，而不是路径里。
 * 所以「加一个面」不需要加一个 origin，只需要加一个接口名。
 */
export const API_ORIGIN = 'https://api.tushare.pro';

/**
 * 凭据引用名。
 *
 * 它同时是官方凭据域的引用名与启动环境变量名 —— 两个名字必须一致，否则
 * 「只写进 `.env` 的部署」在界面里会显示未配置，而请求其实是通的。
 */
export const TOKEN_REF = 'TUSHARE_TOKEN';

/** 市场族：三个 venue 都是股票。 */
export const MARKET_KEY = 'stock';

/** 交易所。 */
export type TushareExchange = 'SH' | 'SZ' | 'BJ';

/** 一个交易所对应的一份 venue。 */
export interface ExchangeVenue {
  /** venue id：`<provider>.<exchange>.<kind>`，与东财的 `eastmoney.sz.stock` 同构。 */
  readonly venue: string;
  readonly exchange: TushareExchange;
  /** 上游 `stock_basic` 的 `exchange` 参数。 */
  readonly upstream: 'SSE' | 'SZSE' | 'BSE';
  readonly marketDisplay: LocalizedText;
  readonly display: LocalizedText;
  readonly description: LocalizedText;
  /** 选择器排序（0/1/4/10/11/14/15/20/21/22/30/80/81/100+ 已被占用）。 */
  readonly order: number;
  /** 打开图表时的默认标的（`VENUE:TICKER`）。 */
  readonly defaultTicker: string;
}

/**
 * 三个交易所 = 三份 venue。
 *
 * **交易所进 venue id，不进 ticker**：这样上游的 `600519.SH` 由 venue 直接拼出来，
 * 不需要靠号段猜（号段规则只用来说「这只票不属于这个 venue」）。东财的
 * `eastmoney.sh.stock` / `eastmoney.sz.stock` / `eastmoney.bj.stock` 是同一套拆法。
 */
export const EXCHANGE_VENUES: readonly ExchangeVenue[] = Object.freeze([
  {
    venue: 'tushare.sh.stock',
    exchange: 'SH',
    upstream: 'SSE',
    marketDisplay: { zh: '沪市 A 股', en: 'Shanghai A-shares' },
    display: { zh: 'TuShare·沪市股票', en: 'TuShare · Shanghai stocks' },
    description: { zh: '沪市 A 股的目录与日/周/月 K 线（前复权/后复权）', en: 'Shanghai A-share catalog and daily/weekly/monthly K-lines (forward/backward adjusted)' },
    order: 41,
    defaultTicker: '600519',
  },
  {
    venue: 'tushare.sz.stock',
    exchange: 'SZ',
    upstream: 'SZSE',
    marketDisplay: { zh: '深市 A 股', en: 'Shenzhen A-shares' },
    display: { zh: 'TuShare·深市股票', en: 'TuShare · Shenzhen stocks' },
    description: { zh: '深市 A 股的目录与日/周/月 K 线（前复权/后复权）', en: 'Shenzhen A-share catalog and daily/weekly/monthly K-lines (forward/backward adjusted)' },
    order: 42,
    defaultTicker: '000001',
  },
  {
    venue: 'tushare.bj.stock',
    exchange: 'BJ',
    upstream: 'BSE',
    marketDisplay: { zh: '北交所 A 股', en: 'Beijing A-shares' },
    display: { zh: 'TuShare·北交所', en: 'TuShare · Beijing' },
    description: { zh: '北交所股票的目录与日/周/月 K 线（前复权/后复权）', en: 'Beijing Stock Exchange catalog and daily/weekly/monthly K-lines (forward/backward adjusted)' },
    order: 43,
    defaultTicker: '920982',
  },
]);

/** venue id → 交易所声明。 */
export function exchangeVenueOf(venue: string): ExchangeVenue | undefined {
  return EXCHANGE_VENUES.find((one) => one.venue === venue);
}

/**
 * 能如实验证的周期。
 *
 * 三个都是上游**原生**端点（`daily` / `weekly` / `monthly`），不是由日线聚合出来的；
 * 所以周/月的开高低收是实际的周内/月内极值，而不是日线的最后一天。
 */
export const HISTORY_TIMEFRAMES = ['1d', '1w', '1M'] as const;

/** 分钟周期（`stk_mins` 原生五档）。 */
export const MINUTE_TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h'] as const;

/** 契约周期 → `stk_mins` 的 `freq`。 */
export const MINUTE_FREQ: Readonly<Record<string, string>> = Object.freeze({
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '1h': '60min',
});

/**
 * 分钟单页根数。
 *
 * 上游单次上限 8000 行，但 caps 只有一个 `pageSize`（日/周/月里最小的是 4500），
 * 报大一点会让日线的一页看起来还能装更多。取保守值，分钟页也用它。
 */
export const MINUTE_PAGE_SIZE = 4500;

/** 各周期对应的上游接口名。 */
export const HISTORY_API: Readonly<Record<string, string>> = Object.freeze({
  '1d': 'daily',
  '1w': 'weekly',
  '1M': 'monthly',
});

/**
 * 上游单页上限（根）。
 *
 * `daily` / `weekly` 都是 6000（5000 积分档「每次 6000 条数据」），`monthly` 是 4500。
 * caps 只有一个数字，所以取三者里**最小**的那个：报大一点会让 monthly 的一页看起来
 * 拿到了 6000 根、实际只有 4500，翻页判断就会错一页。
 */
export const PAGE_SIZE = 4500;

/** 请求缺省根数（与宿主给纯 REST 源的默认一致）。 */
export const DEFAULT_LIMIT = 300;

/** 复权方式：**不声明 `none`**。见 `shared/manifest.ts` 的 caps 注释。 */
export const HISTORY_ADJUST = ['qfq', 'hfq'] as const;

/**
 * 沪深交易所休市日（周末由 `openWindows` 默认跳过，不要重复列）。
 *
 * 来源与 sse/szse/eastmoney 三家的同一份清单：沪深交易所 2025-12-22 发布的 2026 年
 * 休市安排（2026 年部分）+ 2024–2025 的既有清单。每年更新一次；2027 年的安排通常要
 * 到当年 12 月才公布。
 */
export const A_SHARE_HOLIDAYS = [
  // 2024
  '2024-01-01',
  '2024-02-09', '2024-02-12', '2024-02-13', '2024-02-14', '2024-02-15', '2024-02-16',
  '2024-04-04', '2024-04-05',
  '2024-05-01', '2024-05-02', '2024-05-03',
  '2024-06-10',
  '2024-09-16', '2024-09-17',
  '2024-10-01', '2024-10-02', '2024-10-03', '2024-10-04', '2024-10-07',
  // 2025
  '2025-01-01',
  '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-03', '2025-02-04',
  '2025-04-04',
  '2025-05-01', '2025-05-02', '2025-05-05',
  '2025-06-02',
  '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-06', '2025-10-07', '2025-10-08',
  // 2026
  '2026-01-01', '2026-01-02',
  '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-23',
  '2026-04-06',
  '2026-05-01', '2026-05-04', '2026-05-05',
  '2026-06-19',
  '2026-09-25',
  '2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-07',
] as const;

/**
 * 一个 TuShare 代码：`600519.SH` / `000001.SZ` / `920982.BJ`。
 *
 * **ticker 就是 ts_code**，不是六位裸码。理由有两条：它是上游的原生身份（回查零猜测），
 * 而且裸码在不同板块之间会重号（`000001` 既是平安银行也是上证指数），六位裸码要靠
 * 前缀规则才能拼回交易所 —— 那套规则是交易所知识，能不存在就不存在。
 */
export const TS_CODE_PATTERN = /^(\d{6})\.(SH|SZ|BJ)$/;

/**
 * `index_dailybasic` 覆盖的指数：6 位代码 → 上游 `ts_code`。
 *
 * 这张表是**上游文档的枚举**（doc_id=128 逐条列出上证综指/深证成指/上证 50/中证 500/
 * 中证 1000/中小板指/创业板 50/创业板指/科创 50，数据样例里另有沪深 300），不是号段规则：
 * 指数代码的交易所归属没有统一规律（`000300` 与 `000001` 都在沪市，`399300` 是同一只
 * 沪深 300 在深市的写法），按首位猜会把 `399xxx` 蒙对、把别的蒙错。
 *
 * 表里没有的指数按 `not-covered` 回，而不是发一个猜出来的 `ts_code` 换回空表。
 */
export const INDEX_VALUATION_TS_CODES: Readonly<Record<string, string>> = Object.freeze({
  '000001': '000001.SH',
  '000016': '000016.SH',
  '000300': '000300.SH',
  '000688': '000688.SH',
  '000852': '000852.SH',
  '000905': '000905.SH',
  '399001': '399001.SZ',
  '399005': '399005.SZ',
  '399006': '399006.SZ',
  '399673': '399673.SZ',
});

/**
 * 积分门槛（写进报错与 README，用户才能自己修）。
 *
 * 值是上游文档里逐条写的「至少 N 积分」，不是猜的：`stock_basic` 2000、
 * `daily` 120、`adj_factor` 2000、`weekly`/`monthly`/`daily_basic`/三表/
 * `fina_indicator`/`moneyflow`/`top_list`/`stk_holdernumber`/`dividend` 2000；
 * 打板与资金面的几张表更高：`limit_list_d`/`top_inst`/`cyq_perf`/`stk_factor` 5000。
 */
export const POINTS_NOTE = {
  stockBasic: 2000,
  daily: 120,
  adjusted: 2000,
  weekly: 2000,
  monthly: 2000,
  fundamentals: 2000,
  /** 龙虎榜每日统计单、股东户数、分红、两融、大宗、增减持、停复牌、涨跌停价、交易日历。 */
  reference: 2000,
  /** 解禁（唯一一档低门槛：120 积分就能调）。 */
  shareFloat: 120,
  /** 涨停/跌停/炸板、龙虎榜机构席位、筹码、技术因子。 */
  sentiment: 5000,
} as const;

/**
 * 接口名 → 积分门槛。
 *
 * 权限不足的报错要能说「这个接口差多少」，而用户打开的是某个具体 dataset；
 * 上游的 `msg` 只说「没有权限」，不带数字（实测 40203）。值是文档里逐条写的
 * 「至少 N 积分」，与 {@link POINTS_NOTE} 同源。
 */
export const API_POINTS: Readonly<Record<string, number>> = Object.freeze({
  daily: 120,
  share_float: 120,
  stock_basic: 2000,
  weekly: 2000,
  monthly: 2000,
  adj_factor: 2000,
  daily_basic: 2000,
  income: 2000,
  balancesheet: 2000,
  cashflow: 2000,
  fina_indicator: 2000,
  moneyflow: 2000,
  top_list: 2000,
  stk_holdernumber: 2000,
  dividend: 2000,
  margin: 2000,
  margin_detail: 2000,
  block_trade: 2000,
  stk_holdertrade: 2000,
  suspend_d: 2000,
  stk_limit: 2000,
  trade_cal: 2000,
  index_dailybasic: 2000,
  limit_list_d: 5000,
  top_inst: 5000,
  cyq_perf: 5000,
  stk_factor: 5000,
});
