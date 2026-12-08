// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `openfigi:map` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 上游把「一个标识」映射成一串候选证券（同一 ticker 在每个上市地各一条），
 * 载荷只留对账要用的字段：FIGI、名称、所在地代码与证券类型。上游那些
 * `compositeFIGI` / `shareClassFIGI` / `securityType2` 不进载荷 —— 它们与 FIGI
 * 是同一套编码的另一层，对账时用不到。
 *
 * @module dsh-invest-provider-openfigi/shared/datasets
 */

/** dataset id。 */
export const MAP_DATASET = 'openfigi:map';

/** 对外声明的标识类型。 */
export const MAP_ID_TYPES = ['TICKER', 'ISIN', 'CUSIP', 'SEDOL', 'FIGI'] as const;

/** 标识类型。 */
export type MapIdType = (typeof MAP_ID_TYPES)[number];

/**
 * 对外类型 → 上游 wire 值。
 *
 * 2026-11-28 实测：上游只认 `TICKER` / `ID_ISIN` / `ID_CUSIP` / `ID_SEDOL` /
 * `ID_BB_GLOBAL`；直接发 `ISIN` / `CUSIP` / `SEDOL` / `FIGI` 会回
 * `[{"error":"Invalid value for idType."}]`（HTTP 200，不会 4xx）。
 * 对外枚举保持人读得懂的名字，翻译只在这一处。
 */
export const OPENFIGI_ID_TYPE: Readonly<Record<MapIdType, string>> = {
  TICKER: 'TICKER',
  ISIN: 'ID_ISIN',
  CUSIP: 'ID_CUSIP',
  SEDOL: 'ID_SEDOL',
  FIGI: 'ID_BB_GLOBAL',
};

/** OpenFIGI 的 API 根。 */
export const OPENFIGI_BASE = 'https://api.openfigi.com';

/** 映射端点（POST）。 */
export const MAPPING_PATH = '/v3/mapping';

/** 映射端点全地址。 */
export const MAPPING_URL = `${OPENFIGI_BASE}${MAPPING_PATH}`;

/** 出站 UA。 */
export const USER_AGENT = 'dsh-invest-provider-openfigi/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 标识长度（按 trim 后的字符数算）。 */
export const MAP_ID_VALUE_MIN = 1;
export const MAP_ID_VALUE_MAX = 32;

/** 交易所代码长度。 */
export const MAP_EXCH_MIN = 1;
export const MAP_EXCH_MAX = 8;

/** 最多几条匹配。上游一次可以回几十甚至两百多条（ISIN 会跨全部上市地）。 */
export const MAP_LIMIT_MIN = 1;
export const MAP_LIMIT_MAX = 30;

/** 缺省返回几条匹配。 */
export const MAP_LIMIT_DEFAULT = 10;

/**
 * 一小时一读。
 *
 * 免 Key 的配额是 **25 次/分**（按 IP 计）。映射表本身几乎不变，一小时足够；
 * 写出来也为了让 `/datasets` 的投影像一个被限流过的源。
 */
export const MAP_MIN_INTERVAL_MS = 60 * 60 * 1000;

/**
 * 上游 data 行里刻意不进载荷的键。
 *
 * `compositeFIGI` 是「同一发行人所有上市地共用的那个 FIGI」，`shareClassFIGI` 指股类，
 * `securityType2` 是更细的类型 —— 对账只要 FIGI 本身。列出来既是文档（不是漏了），
 * 也让解析能对它们做类型检查：上游把其中任何一个改成对象/数字，就是整行形状变了。
 */
export const DROPPED_KEYS = ['compositeFIGI', 'shareClassFIGI', 'securityType2'] as const;

/** 一条映射结果。 */
export interface FigiMatch {
  /** 金融工具全球标识（FIGI）。 */
  readonly figi: string;
  /** 上游原文的证券名，如 `APPLE INC`。 */
  readonly name: string;
  /** 上游原文的 ticker（大小写与分隔符都照上游，如 `BRK/B`）。 */
  readonly ticker: string;
  /** 上市地/交易所代码，如 `US` / `UN` / `UA`。 */
  readonly exchCode: string;
  /** 证券类型，如 `Common Stock` / `US GOVERNMENT`。 */
  readonly securityType: string;
  /** 板块，如 `Equity` / `Govt`。 */
  readonly marketSector: string;
  /** 上游的描述（通常与 ticker 同形），缺就不出现。 */
  readonly securityDescription?: string;
}

/** 一次映射实际发出的查询（已规范化）。 */
export interface MapQuery {
  readonly idType: MapIdType;
  readonly idValue: string;
  readonly exchCode?: string;
}

/** 一次映射的载荷。 */
export interface MapPayload {
  readonly query: MapQuery;
  /** 最多 `limit` 条；上游查不到时是空数组，不是错误。 */
  readonly matches: readonly FigiMatch[];
}
