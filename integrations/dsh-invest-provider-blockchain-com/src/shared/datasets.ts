// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `blockchain-com:stats` 与 `blockchain-com:chart` 的身份、参数与载荷契约
 * （纯常量与类型）。
 *
 * 两个 dataset 是同一份上游的两条读法：`/stats` 是「此刻的链上一眼」，
 * `/charts/{chart}` 是「一条按时间铺开的序列」。字段名照上游原文，**不做单位换算**
 * （哈希率、总供应、内存池大小在上游各有一套隐式单位，见 README「单位与口径」）。
 *
 * @module dsh-invest-provider-blockchain-com/shared/datasets
 */

/** 链上统计快照的 dataset id。 */
export const STATS_DATASET = 'blockchain-com:stats';

/** 图表序列的 dataset id。 */
export const CHART_DATASET = 'blockchain-com:chart';

/** 上游站点（`/stats` 与 `/charts/{chart}` 都在它下面）。 */
export const CHAIN_BASE = 'https://api.blockchain.info';

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-blockchain-com/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/**
 * 统计快照的轮询下限：5 分钟。
 *
 * 上游 `/stats` 回 `cache-control: public, max-age=60`，而它的 `timestamp` 是**服务器
 * 生成快照的时刻**（实测与墙钟差几分钟），缩短到 1 分钟也只是在取同一份缓存。
 */
export const STATS_INTERVAL_MS = 5 * 60 * 1000;

/** 日频图表：一小时一读足够。 */
export const CHART_INTERVAL_MS = 60 * 60 * 1000;

/**
 * 支持的图表。
 *
 * 这五个是 2026-11-28 逐个实测过 `200 + {values:[...]}` 的；`total-bitcoins`、
 * `n-unique-addresses` 一类也在上游活着，但没实测过就不声明 —— 声明了就得替它服务。
 */
export const CHART_IDS = [
  'market-price',
  'hash-rate',
  'n-transactions',
  'difficulty',
  'mempool-size',
] as const;

/** 图表 id。 */
export type ChartId = (typeof CHART_IDS)[number];

/** 缺省图表。 */
export const CHART_DEFAULT: ChartId = 'market-price';

/** 对外的窗口取值。 */
export const CHART_TIMESPANS = ['1week', '1month', '1year', '5years'] as const;

/** 窗口。 */
export type ChartTimespan = (typeof CHART_TIMESPANS)[number];

/**
 * 对外窗口 → 上游真实写法。
 *
 * `timespan=1month` 上游回 **HTTP 404 + `{"status":"not-found"}`**（2026-11-28 连测两次
 * 一致），能认的是 `1months`（与 `30days` 同一份结果）。对外仍叫 `1month`，请求时换成
 * 上游认的写法 —— 直接传上游那个拼写错误，用户会拿到一个「不支持」的错。
 */
export const CHART_TIMESPAN_UPSTREAM: Readonly<Record<ChartTimespan, string>> = {
  '1week': '1week',
  '1month': '1months',
  '1year': '1year',
  '5years': '5years',
};

/** 缺省窗口。 */
export const CHART_TIMESPAN_DEFAULT: ChartTimespan = '1year';

/** 最少一个点。 */
export const CHART_LIMIT_MIN = 1;

/** 最多 2000 个点：5 年的日频序列实测 1825 点，再大就是「整表拉回来」。 */
export const CHART_LIMIT_MAX = 2000;

/** 缺省返回多少个点（取末尾）。 */
export const CHART_LIMIT_DEFAULT = 500;

/**
 * 每个图表的单位（上游 `unit` 原文，2026-11-28 实测）。
 *
 * 只在载荷缺 `unit` 时兜底：上游把它改名（例如 TH/s 换 EH/s）时，我们报上游那一份，
 * 不报这里的旧值。
 */
export const CHART_UNIT: Readonly<Record<ChartId, string>> = {
  'market-price': 'USD',
  'hash-rate': 'Hash Rate TH/s',
  'n-transactions': 'Transactions',
  difficulty: 'Difficulty',
  'mempool-size': 'Bytes',
};

/** 探「内存池大小」用多久的窗口：只要最后一点，3 天足够（实测 6 KB）。 */
export const MEMPOOL_TIMESPAN = '3days';

/** 内存池大小的图表 id（`stats` 的 `mempoolSize` 从这条序列取）。 */
export const MEMPOOL_CHART: ChartId = 'mempool-size';

/**
 * 链上统计快照。
 *
 * 所有数值都是**上游原值**：`hashRate` 不是 H/s、`totalBtc` 不是 BTC（见 README）。
 * 只挑稳定字段；上游哪天少一个，载荷就少一个键，不改契约。
 */
export interface StatsPayload {
  /** 快照日期 `YYYY-MM-DD`（UTC，由上游 `timestamp` 毫秒值折出）。 */
  readonly asOf: string;
  /** 上游 `market_price_usd`（美元）。 */
  readonly marketPriceUsd?: number;
  /** 上游 `hash_rate`（原值；实测口径是 GH/s，不换算）。 */
  readonly hashRate?: number;
  /** 上游 `n_tx`（当日确认笔数）。 */
  readonly nTx?: number;
  /** 上游 `totalbc`（原值，单位是聪；不换算成 BTC）。 */
  readonly totalBtc?: number;
  /** 上游 `difficulty`。 */
  readonly difficulty?: number;
  /** `charts/mempool-size` 最后一点的字节数；取不到时省略。 */
  readonly mempoolSize?: number;
}

/** 序列上的一个点。 */
export interface ChartPoint {
  /** `YYYY-MM-DD`（UTC；上游 `x` 是 epoch 秒）。 */
  readonly date: string;
  readonly value: number;
}

/** 一条图表序列。 */
export interface ChartPayload {
  readonly chart: ChartId;
  /** 上游 `unit` 原文（缺时用 {@link CHART_UNIT}）。 */
  readonly unit: string;
  /** 升序（旧 → 新），取末尾 `limit` 个。 */
  readonly points: readonly ChartPoint[];
}
