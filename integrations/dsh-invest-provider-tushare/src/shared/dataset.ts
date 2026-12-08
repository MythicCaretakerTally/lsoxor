// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * dataset 的身份与载荷形状。
 *
 * 与核心的 `DatasetProvider` 契约分开：这里只有 id、字段名与可序列化类型，没有
 * `read`。请求与解析在 `host/`。
 *
 * 二十份 dataset 分三组：估值与财务（`daily-basic` / `financials` / `fina-indicator` /
 * `index-valuation`）、资金与筹码（`moneyflow` / `margin` / `margin-detail` /
 * `block-trade` / `cyq`）、榜单与事件（`top-list` / `top-inst` / `limit-list` /
 * `stk-limit` / `holder-number` / `holder-trade` / `dividend` / `share-float` /
 * `suspend` / `trade-calendar` / `market-breadth`）。
 *
 * ## 载荷为什么是「字段名 + 行」而不是逐表建模
 *
 * 上游每张表有 15–167 个字段，而且随时会加列。把 94 列的利润表写成 TS 接口的后果是
 * 「上游加一列就要发一次版」，而这一层的用途是**给 agent 与 CLI 读原始数字**，
 * 不是给某个卡片画固定列。所以载荷统一回显 `fields` 与 `rows`：
 *
 *  · `fields` 是上游这一版的列序（`data.fields`），按它读 `rows[i]` 的键；
 *  · `rows` 是对象数组（键 = 字段名），不是位置数组 —— 位置数组在漏字段时会把
 *    营收读成成本，而这件事没有编译期能拦住。
 *
 * 金额单位跟着上游走，不在这里换算：`income`/`balancesheet`/`cashflow` 是元，
 * `moneyflow` 的 `*_amount` 是万元，`top_list` 的 `amount` 是元。字段名本身不能
 * 表达单位，所以 README 里逐个写清。
 *
 * @module dsh-invest-provider-tushare/shared/dataset
 */

/** 每日指标：估值与股本。 */
export const DAILY_BASIC_DATASET = 'tushare:daily-basic';

/** 指数估值（`index_dailybasic`，PE/PB/PS/股息率/总市值）。 */
export const INDEX_VALUATION_DATASET = 'tushare:index-valuation';

/** 财务三表（利润表 / 资产负债表 / 现金流量表）。 */
export const FINANCIALS_DATASET = 'tushare:financials';

/** 财务指标（单季/累计的 ROE、毛利率、同比……）。 */
export const FINA_INDICATOR_DATASET = 'tushare:fina-indicator';

/** 个股资金流向（按单笔金额分档的买卖）。 */
export const MONEYFLOW_DATASET = 'tushare:moneyflow';

/** 龙虎榜每日统计单。 */
export const TOP_LIST_DATASET = 'tushare:top-list';

/** 股东户数。 */
export const HOLDER_NUMBER_DATASET = 'tushare:holder-number';

/** 分红送股。 */
export const DIVIDEND_DATASET = 'tushare:dividend';

/** 融资融券交易汇总（按交易所）。 */
export const MARGIN_DATASET = 'tushare:margin';

/** 融资融券交易明细（按标的）。 */
export const MARGIN_DETAIL_DATASET = 'tushare:margin-detail';

/** 涨停/跌停/炸板池（含连板数与封单额）。 */
export const LIMIT_LIST_DATASET = 'tushare:limit-list';

/** 每日涨跌停价格。 */
export const STK_LIMIT_DATASET = 'tushare:stk-limit';

/** 限售股解禁。 */
export const SHARE_FLOAT_DATASET = 'tushare:share-float';

/** 大宗交易。 */
export const BLOCK_TRADE_DATASET = 'tushare:block-trade';

/** 股东增减持。 */
export const HOLDER_TRADE_DATASET = 'tushare:holder-trade';

/** 每日停复牌。 */
export const SUSPEND_DATASET = 'tushare:suspend';

/** 交易日历（按交易所）。 */
export const TRADE_CALENDAR_DATASET = 'tushare:trade-calendar';

/** 龙虎榜机构席位成交明细。 */
export const TOP_INST_DATASET = 'tushare:top-inst';

/** 每日筹码平均成本与胜率。 */
export const CYQ_DATASET = 'tushare:cyq';

/** 指数估值载荷（与行情页 `market:index-valuation` 的归一形状一致）。 */
export interface IndexValuationPayload {
  readonly market: 'cn';
  /** 6 位指数代码。 */
  readonly index: string;
  /** 数据日期 `YYYY-MM-DD`；空表时省略。 */
  readonly asOf?: string;
  readonly peTtm?: number;
  readonly pb?: number;
  /** 总市值（元）。`index_dailybasic` 的 `total_mv` 本来就是元。 */
  readonly marketCap?: number;
}

/** 财务三表的成员；也是 `tushare:financials` 的 `statement` 取值。 */
export const FINANCIAL_STATEMENTS = ['income', 'balancesheet', 'cashflow'] as const;

/** 一张财务表。 */
export type FinancialStatement = (typeof FINANCIAL_STATEMENTS)[number];

/** 三张表各自的上游接口名。 */
export const STATEMENT_API: Readonly<Record<FinancialStatement, string>> = Object.freeze({
  income: 'income',
  balancesheet: 'balancesheet',
  cashflow: 'cashflow',
});

/** 一份上游表格的载荷。 */
export interface TushareTablePayload {
  /** 上游接口名（`daily_basic` 这类），回显给调用方做对账。 */
  readonly api: string;
  /** 请求里限定的标的（裸 6 位代码，有就回显）。 */
  readonly ticker?: string;
  /** 上游这一版的列序。 */
  readonly fields: readonly string[];
  /** 行；键就是 `fields` 里的字段名。 */
  readonly rows: readonly Readonly<Record<string, unknown>>[];
}
