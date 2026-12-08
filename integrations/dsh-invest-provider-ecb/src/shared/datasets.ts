// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 三个 ECB dataset 的身份、上游系列与载荷契约（纯常量与类型）。
 *
 * 三条序列都是**一条时间轴上的百分数**，所以共用一个载荷形状（spec §2.1）：
 * 卡片与 agent 不必为每个源各写一套解析。上游 `csvdata` 每行前面挂着一整排 SDMX
 * 维表列，这里只承诺外部形状，取列的事留在 host 侧。
 *
 * @module dsh-invest-provider-ecb/shared/datasets
 */

/** 欧元区 AAA 收益率曲线（日频）。 */
export const YIELD_CURVE_DATASET = 'ecb:yield-curve';

/** ECB 关键利率（日频，只在政策变动日有观测）。 */
export const POLICY_RATE_DATASET = 'ecb:policy-rate';

/** 欧元区 HICP 同比（月频）。 */
export const HICP_DATASET = 'ecb:hicp';

/** ECB Data API 的根：`/service/data/{flow}/{key}?format=csvdata`。 */
export const ECB_DATA_BASE = 'https://data-api.ecb.europa.eu/service/data/';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-ecb/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/**
 * 收益率曲线支持的期限。
 *
 * 白名单而非自由拼接：`maturity` 会直接进 URL 的 series key，放开等于让调用方
 * 拼任意路径。上游还有 1Y/3Y/…/30Y，需要时在这里加，一条加一个测试。
 */
export const YIELD_MATURITIES = ['2Y', '5Y', '10Y'] as const;

export type YieldMaturity = (typeof YIELD_MATURITIES)[number];

/** 缺省期限：市场引用最多的 10 年。 */
export const YIELD_MATURITY_DEFAULT: YieldMaturity = '10Y';

/** `YC` 数据流里除期限外的固定维（名义、AAA、Svensson 即期利率）。 */
export const YIELD_CURVE_KEY = 'YC/B.U2.EUR.4F.G_N_A.SV_C_YM';

/** 关键利率的对外取值。 */
export const POLICY_RATES = ['MRO', 'DFR', 'MLF'] as const;

export type PolicyRate = (typeof POLICY_RATES)[number];

/** 缺省利率：存款便利利率，ECB 实际的政策利率锚。 */
export const POLICY_RATE_DEFAULT: PolicyRate = 'DFR';

/** 对外取值 → 上游 `PROVIDER_FM_ID`。 */
export const POLICY_RATE_SERIES: Readonly<Record<PolicyRate, string>> = {
  MRO: 'MRR_FR',
  DFR: 'DFR',
  MLF: 'MLFR',
};

/** 对外取值 → 人可读名（取自上游 `TITLE`，去掉了前后缀）。 */
export const POLICY_RATE_LABELS: Readonly<Record<PolicyRate, string>> = {
  MRO: 'main refinancing operations (fixed rate)',
  DFR: 'deposit facility',
  MLF: 'marginal lending facility',
};

/**
 * `FM` 的 FREQ 是 `B`（工作日），**不是** `F`。
 *
 * 实测（2026-11-28）：`FM/F.U2.EUR.4F.KR.DFR.LEV` 回 404 —— 关键利率只在工作日
 * 发布，写成日频等于向一个不存在的维度取值。`tests/` 钉住这条。
 */
export const POLICY_RATE_FREQ = 'B';

/** 关键利率的其余固定维（欧元区、4F 提供方、KR 利率族、LEV 水平值）。 */
export const POLICY_RATE_KEY = 'U2.EUR.4F.KR';

/** HICP 的缺省地区：欧元区（固定组成）。 */
export const HICP_AREA_DEFAULT = 'U2';

/** HICP 的 `REF_AREA`：`U2` 不是 ISO 国家码，所以只做形状白名单。 */
export const HICP_AREA_PATTERN = /^[A-Z0-9]{2,4}$/;

/** HICP 除地区外的固定维：月度、未调整、总指数、同比。 */
export const HICP_KEY_TAIL = 'N.000000.4.ANR';

export const LIMIT_MIN = 1;

/** 最多 2000 个点：日频序列十年的量级，再长的图也读不出来。 */
export const LIMIT_MAX = 2000;

/** 缺省点数：日频约一年、月频约二十年。 */
export const LIMIT_DEFAULT = 250;

/**
 * 日频序列的轮询下限与读缓存：一小时。
 *
 * 收益率曲线与关键利率都是一天最多一个新观测；核心会把它抬到 `DATASET_FLOOR_MS`
 * 以上，写出来是为了让 `/datasets` 的投影可读。
 */
export const DAY_INTERVAL_MS = 60 * 60 * 1000;

/** 月频序列的轮询下限与读缓存：六小时。 */
export const MONTH_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 载荷单位：本包三条序列都是百分数（`3.3053` 就是 `3.3053%`）。 */
export type MacroUnit = 'percent' | 'index';

/** 时间轴的粒度：日频 `YYYY-MM-DD`，月频 `YYYY-MM`。 */
export type Granularity = 'day' | 'month';

/** 一个观测点；`date` 的形状由所属 dataset 的粒度决定。 */
export interface SeriesPoint {
  readonly date: string;
  readonly value: number;
}

export interface Reading {
  /** 上游 series key（把 URL 里的 `/` 换成 `.`），可追溯。 */
  readonly id: string;
  /** 人可读名（英文原文或固定短语）。 */
  readonly label: string;
  readonly unit: MacroUnit;
  /** 升序（旧 → 新）。 */
  readonly points: readonly SeriesPoint[];
}

export interface MacroPayload {
  readonly readings: readonly Reading[];
}
