// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情湖的类型、常量与列定义。
 *
 * 存储记录就是契约层的 {@link Bar}，不自造第二套 K 线类型；tail / parquet / SQLite
 * 三处的时间字段都叫 `eventTime`。`INT64` 列由 {@link dataFor} 统一转成 `bigint`
 * （`hyparquet-writer` 只接受 bigint，传 number 会直接抛）。
 *
 * @module dsh-invest/host/lake/types
 */

import type { Bar } from '../../shared/market/series.ts';
import type { EpochMs } from '../../shared/market/time.ts';
import { epochMs } from '../../shared/market/time.ts';
import type { InstrumentFile, InstrumentMarketCount } from './instrument.ts';
import type { Segment } from './segments.ts';

/** 湖的文件/表结构版本。 */
export const LAKE_SCHEMA_VERSION = 2 as const;

/** 每个序列在热表里保留的根数。 */
export const HOT_BARS = 500 as const;

/** 热表预算（只按 `page_count × page_size` 计，不含 freelist 的重算）。 */
export const HOT_CACHE_LIMIT_BYTES = 256 * 1024 * 1024;

/** 指标缓存预算。 */
export const INDICATOR_CACHE_LIMIT_BYTES = 128 * 1024 * 1024;

import type { DataKind, Timeframe } from '../../shared/lake/driver.ts';

export {
  DATA_KINDS,
  DEFAULT_LAKE_TIMEFRAMES,
  lakeTimeframeMs,
  lakeTimeframeOf,
  type DataKind,
  type Timeframe,
} from '../../shared/lake/driver.ts';

/**
 * 一个序列的键。
 *
 * 身份由**显式字段**给出，不从拼出来的串反解（`ids.ts` 明令「解析 id」是反模式）。
 */
export interface SeriesKey {
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly kind: DataKind;
  readonly tf: Timeframe;
}

/** 一列 parquet 的描述。 */
export interface ColumnSpec {
  readonly name: string;
  readonly type: 'INT64' | 'DOUBLE' | 'STRING';
}

/** OHLCV 列（四族同构）。 */
export function columnsFor(_kind: DataKind): readonly ColumnSpec[] {
  return [
    { name: 'eventTime', type: 'INT64' },
    { name: 'open', type: 'DOUBLE' },
    { name: 'high', type: 'DOUBLE' },
    { name: 'low', type: 'DOUBLE' },
    { name: 'close', type: 'DOUBLE' },
    { name: 'volume', type: 'DOUBLE' },
    { name: 'amount', type: 'DOUBLE' },
    { name: 'openInterest', type: 'DOUBLE' },
  ];
}

/** 每个 part 都有的公共列，排在 kind 列之后。`rev`/`kt` v1 恒 `-1`。 */
export const COMMON_COLUMNS: readonly ColumnSpec[] = [
  { name: 'rev', type: 'INT64' },
  { name: 'kt', type: 'INT64' },
];

/** 一根 `Bar`（构造时走 `epochMs`）。 */
export function bar(
  eventTime: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume?: number,
  amount?: number,
  openInterest?: number,
): Bar {
  return {
    eventTime: epochMs(eventTime),
    open,
    high,
    low,
    close,
    ...(volume === undefined ? {} : { volume }),
    ...(amount === undefined ? {} : { amount }),
    ...(openInterest === undefined ? {} : { openInterest }),
  };
}

const REQUIRED_FIELDS = ['eventTime', 'open', 'high', 'low', 'close'] as const;
const OPTIONAL_FIELDS = ['volume', 'amount', 'openInterest'] as const;
const KNOWN_FIELDS = new Set<string>([...REQUIRED_FIELDS, ...OPTIONAL_FIELDS]);

/**
 * 校验一根 bar。
 * @returns 中文错误串，或 `undefined` 表示合法。
 */
export function validateBar(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'bar 不是对象';
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!KNOWN_FIELDS.has(key)) return `bar 有多余字段 ${key}`;
  }
  for (const key of REQUIRED_FIELDS) {
    const field = record[key];
    if (typeof field !== 'number' || !Number.isFinite(field)) return `bar 缺少数值字段 ${key}`;
  }
  for (const key of OPTIONAL_FIELDS) {
    const field = record[key];
    if (field !== undefined && (typeof field !== 'number' || !Number.isFinite(field))) {
      return `bar 的可选字段 ${key} 不是有限数`;
    }
  }
  if ((record['eventTime'] as number) <= 0) return 'bar 的 eventTime 必须是正数';
  return undefined;
}

/**
 * 从 tail 的一行还原 `Bar`。
 *
 * 接受对象或 JSON 字符串；任何不合规都返回 `undefined`（坏行只丢该行，不让整条序列读不出）。
 */
export function barFromJson(raw: unknown): Bar | undefined {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  if (validateBar(value) !== undefined) return undefined;
  const record = value as Record<string, number>;
  return bar(
    record['eventTime'] as number,
    record['open'] as number,
    record['high'] as number,
    record['low'] as number,
    record['close'] as number,
    record['volume'] as number | undefined,
    record['amount'] as number | undefined,
    record['openInterest'] as number | undefined,
  );
}

/** 一列 parquet 的数据。 */
export interface ColumnData {
  readonly name: string;
  readonly type: ColumnSpec['type'];
  readonly data: unknown[];
}

/**
 * 把一批 bar 装成 `parquetWriteFile` 的 `columnData`。
 *
 * `INT64` 一律 `BigInt`；缺席的可选字段写 `NaN`（读回再映射成 `undefined`）。
 */
export function dataFor(
  kind: DataKind,
  rows: readonly Bar[],
): ColumnData[] {
  const pick = (row: Bar, name: string): number | undefined => {
    const value = (row as unknown as Record<string, number | undefined>)[name];
    return value;
  };
  const columns: ColumnData[] = columnsFor(kind).map((spec) => {
    if (spec.name === 'eventTime') {
      return { name: spec.name, type: spec.type, data: rows.map((row) => BigInt(row.eventTime)) };
    }
    return {
      name: spec.name,
      type: spec.type,
      data: rows.map((row) => pick(row, spec.name) ?? Number.NaN),
    };
  });
  for (const spec of COMMON_COLUMNS) {
    if (spec.name === 'rev' || spec.name === 'kt') {
      columns.push({ name: spec.name, type: spec.type, data: rows.map(() => -1n) });
    }
  }
  return columns;
}

/** 水位（推导副本）的事实部分。 */
export interface SeriesFacts {
  firstTs: number;
  lastTs: number;
  parts: number;
  tailRows: number;
  tailBytes: number;
  tailMtime: number;
}

/** 水位的一行。 */
export interface SeriesState extends SeriesFacts {
  seriesId: string;
  /** 五段身份；旧库在打开时按 `seriesId` 回填，坏 id 保持空串。 */
  venue: string;
  marketType: string;
  symbol: string;
  kind: string;
  tf: string;
  hotRows: number;
  bytes: number;
  lastCompactedAt: number;
  touchedAt: number;
}

/** 控制面列序列时的摘要。 */
export interface SeriesSummary {
  seriesId: string;
  /** 五段身份；打开时回填旧库，空串行按坏行跳过。 */
  venue: string;
  marketType: string;
  symbol: string;
  kind: string;
  tf: string;
  firstTs: number;
  lastTs: number;
  parts: number;
  tailRows: number;
  bytes: number;
}

/**
 * 一个 part 文件的覆盖索引行。
 *
 * `segments` 是**开过 parquet 之后**算出来的真实覆盖（不是从文件名反解），段间可以留洞；
 * 它就是「不写 part 侧车文件」的替代品。
 */
export interface SeriesPart {
  file: string;
  segments: Segment[];
  rows: number;
  bytes: number;
  /**
   * 索引时 part 文件的 mtime（毫秒）。索引器只在 `bytes` 与 `mtime` 都与磁盘一致时
   * 跳过重读：`compact` 会用同名文件覆盖写（tail 修正过同一区间），只比名字会把
   * 旧覆盖永远留在索引里。
   */
  mtime: number;
  indexedAt: number;
}

/** tail 文件的覆盖索引行。`segments` 为空数组表示 tail 已被清空（不是「还没索引过」）。 */
export interface SeriesTailIndex {
  segments: Segment[];
  rows: number;
  bytes: number;
  mtime: number;
}

/**
 * SQLite 缓存的门面（实现见 T11；类型提前放在这里，避免任务顺序上的前向依赖）。
 */
export interface SeriesStorageRow {
  readonly seriesId: string;
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
  readonly kind: string;
  readonly tf: string;
  readonly partBytes: number;
  readonly tailBytes: number;
  readonly tailRows: number;
  readonly lastCompactedAt: number;
}

export interface LakeCache {
  quickCheck(): boolean;
  meta(key: string): string | undefined;
  /** 写一份小的派生 JSON（安装状态等）；权威仍是文件，这里只是可重建缓存。 */
  setMeta(key: string, value: string): void;
  dbBytes(): number;
  seriesCount(): number;
  seriesState(seriesId: string): SeriesState | undefined;
  allSeries(): SeriesState[];
  setFacts(seriesId: string, facts: SeriesFacts, key?: SeriesKey): void;
  recordBarsTx(seriesId: string, bars: readonly Bar[], facts: SeriesFacts, key?: SeriesKey): void;
  readBars(seriesId: string, range: { from?: number; to?: number; last?: number }): Bar[];
  putPart(seriesId: string, part: SeriesPart): void;
  partsOf(seriesId: string): SeriesPart[];
  /**
   * 存储汇总的原始行：一次 SQL 把 part 字节、tail、压实时间拼齐。
   *
   * 不给「先列 id 再逐条查 state」的接口 —— 那会变成 N+1 查询。
   */
  /** 索引一条序列时先落五段身份，part-only 行也能从列读回。 */
  ensureSeriesIdentity(seriesId: string, key: SeriesKey): void;
  storageRows(): SeriesStorageRow[];
  removePart(seriesId: string, file: string): void;
  tailIndex(seriesId: string): SeriesTailIndex | undefined;
  setTailIndex(seriesId: string, tail: SeriesTailIndex): void;
  deleteSeries(seriesId: string): void;
  markCompacted(seriesId: string, at: number): void;
  evict(limitBytes: number): number;
  indicatorGet(key: string): { value: Uint8Array; watermark: number } | undefined;
  indicatorPut(key: string, value: Uint8Array, watermark: number): void;
  indicatorEvict(limitBytes: number): number;
  /**
   * 标的名录（原 `_meta/instruments.index.json`）。
   *
   * 真实湖上十万级标的、几十 MB：整份读出来再在 JS 里 filter 会让一个读接口变成
   * 几百毫秒并临时分配几百 MB，所以读面只给「按市场」「按标的」两种定向查询。
   * 全表只有写入口（刷新）与 `/lake/storage` 的计数会碰。
   */
  instrumentMarkets(): InstrumentMarketCount[];
  /** 名录里最后一次刷新时刻；表空时为 0。 */
  instrumentFetchedAt(): number;
  instrumentCount(): number;
  /** 粗市场声明服务到的全部符号（按索引取列，不整表读）。 */
  symbolsOf(venue: string, marketType: string): string[];
  instrumentsOf(venue: string, marketType?: string): InstrumentFile[];
  findInstrument(venue: string, symbol: string, marketType?: string): InstrumentFile | undefined;
  /** 名录刷新：按 (venue, marketType, symbol) upsert，整批一个事务。 */
  replaceInstruments(instruments: readonly InstrumentFile[], fetchedAt: number): void;
  close(): void;
}

export type { Bar, EpochMs };
