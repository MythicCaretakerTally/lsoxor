// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `chinamoney:repo-fixing` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 回购定盘利率是**按日的一条横截面时间序列**：一天一行、三个期限（FR001 / FR007 / FR014），
 * 没有标的与周期轴，所以走 `ctx.invest.provideDatasets` 而不是 venue。
 *
 * 上游是官网数据栏目的静态 CSV（无鉴权、按日更新），判据见
 * `docs/superpowers/specs/2026-11-28-cn-macro-futures-misc-source-survey.md` §12。
 *
 * @module dsh-invest-provider-chinamoney/shared/datasets
 */

/** 银行间回购定盘利率。 */
export const REPO_FIXING_DATASET = 'chinamoney:repo-fixing';

/** 上游主机。 */
export const CHINAMONEY_BASE = 'https://www.chinamoney.com.cn';

/** 数据文件挂在这个栏目下；带上它，别让上游按外链处理。 */
export const REFERER = 'https://www.chinamoney.com.cn/chinese/bkfrr/';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-chinamoney/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 日频数据一天只更新一次；6 小时足够。 */
export const MIN_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 两个口径。 */
export const REPO_KINDS = ['FR', 'FDR'] as const;

/** 口径：FR = 全市场，FDR = 银银间。 */
export type RepoKind = (typeof REPO_KINDS)[number];

/** 行数下限 / 上限 / 缺省。缺省正好是 FDR 的一年（实测 249 行）。 */
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 2000;
export const LIMIT_DEFAULT = 250;

/** 每个口径一个文件。 */
export const REPO_KIND_FILES: Readonly<Record<RepoKind, string>> = {
  FR: 'frr-chrt.csv',
  FDR: 'fdr-chrt.csv',
};

/** 一条回购定盘利率，单位 %。 */
export interface RepoFixingRow {
  /** 交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  readonly r001: number;
  readonly r007: number;
  readonly r014: number;
}

/** 载荷。 */
export interface RepoFixingPayload {
  readonly kind: RepoKind;
  /** 按日期**升序**；`limit` 取的是最近的 N 个交易日。 */
  readonly rows: readonly RepoFixingRow[];
}

/**
 * 人民币汇率中间价（最新一期）。
 *
 * 上游是官网 `data/fx/ccpr.json` 的静态文件：一天一份、覆盖 25 个币种，没有历史查询入口。
 * 与回购定盘利率不同，它是**横截面**（一行一个币种），所以不按日期翻页、也没有 `limit`。
 */
export const CCRP_DATASET = 'chinamoney:ccpr';

/** 中间价的静态文件。 */
export const CCRP_URL = `${CHINAMONEY_BASE}/r/cms/www/chinamoney/data/fx/ccpr.json`;

/** 一个币种的中间价。 */
export interface CcprRow {
  /** 外币代码（`USD` / `EUR`；人民币对澳门元那行是 `MOP`）。 */
  readonly code: string;
  /** 货币对（上游 `vrtEName`，`USD/CNY`）。 */
  readonly pair: string;
  /** 中文名（`美元/人民币`）。 */
  readonly name: string;
  /** 中间价（1 外币兑人民币）。 */
  readonly price: number;
  /** 较上一交易日的基点变动（上游 `bpDouble`，带符号）。 */
  readonly changeBp?: number;
}

/** `chinamoney:ccpr` 的载荷。 */
export interface CcprPayload {
  /** 发布日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 发布时刻 `HH:mm`（上游是 `9:15`，这里补成两位）。 */
  readonly time: string;
  readonly rows: readonly CcprRow[];
}

/**
 * 上海银行间同业拆放利率（SHIBOR，最新一期）。
 *
 * 上游是官网 `data/shibor/shibor.json` 的静态文件：一天一份、8 个期限（O/N 到 1Y），
 * 没有历史查询入口（历史只能在页面上导出 xlsx）。与中间价一样是横截面，没有参数。
 */
export const SHIBOR_DATASET = 'chinamoney:shibor';

/** SHIBOR 的静态文件。 */
export const SHIBOR_URL = `${CHINAMONEY_BASE}/r/cms/www/chinamoney/data/shibor/shibor.json`;

/** 一个期限的定盘利率。 */
export interface ShiborRow {
  /** 期限（`O/N` / `1W` / `2W` / `1M` / `3M` / `6M` / `9M` / `1Y`）。 */
  readonly term: string;
  /** 利率（百分数，`1.255` 即 1.255%）。 */
  readonly ratePct: number;
  /** 较上一交易日的变动（基点，带符号；上游 `shibIdUpDownNum`）。 */
  readonly changeBp?: number;
}

/** `chinamoney:shibor` 的载荷。 */
export interface ShiborPayload {
  /** 定盘日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 发布时刻 `HH:mm`。 */
  readonly time: string;
  readonly rows: readonly ShiborRow[];
}
