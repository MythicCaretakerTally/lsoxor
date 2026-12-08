/**
 * `ths:hot-list` 的身份、参数与载荷契约（纯常量与类型）。
 *
 * 载荷形状是**卡片与 provider 之间的稳定契约**：不直接透传上游的 `rate` /
 * `rise_and_fall` 这类压缩字段名，上游改含义时只该坏这一层。
 *
 * @module dsh-invest-provider-ths/shared/datasets
 */

/** dataset id（`<plugin>:<local>`）。 */
export const HOT_LIST_DATASET = 'ths:hot-list';

/** 榜单端点；`type` 是 hour / day。 */
export const HOT_LIST_URL = 'https://dq.10jqka.com.cn/fuyao/hot_list_data/out/hot_list/v1/stock';

/** 北向资金分钟序列（`data.hexin.cn`，同花顺的行情站点）。 */
export const NORTHBOUND_DATASET = 'ths:northbound';

/** 北向分钟端点。 */
export const NORTHBOUND_URL = 'https://data.hexin.cn/market/hsgtApi/method/dayChart/';

/** 涨停揭秘（`data.10jqka.com.cn`）。 */
export const LIMIT_UP_DATASET = 'ths:limit-up';

/** 涨停揭秘端点。 */
export const LIMIT_UP_URL = 'https://data.10jqka.com.cn/dataapi/limit_up/limit_up_pool';

/**
 * 上游要求的 `field` 串。
 *
 * 它是同花顺前端的内部字段 ID，不是可推断的东西：少一个字段，响应里就少一列。
 * 这串值取自上游前端的请求（与 a-stock-data 一致），**不要**按需要自己拼。
 */
export const LIMIT_UP_FIELDS = '199112,10,9001,330323,330324,330325,9002,330329,133971,133970,1968584,3475914,9003,9004';

/** 只取沪深主板 + 创业板 + 科创板（上游的 `filter` 取值）。 */
export const LIMIT_UP_FILTER = 'HS,GEM2STAR';

/** 出站 UA（上游对没有 UA 的请求更容易风控）。 */
export const USER_AGENT = 'dsh-invest-provider-ths/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)';

/** 最少一行；更小的 `limit` 夹到这里。 */
export const DATASET_LIMIT_MIN = 1;

/** 最多 100 行（上游一次就回这么多，再多的榜单卡片也读不完）。 */
export const DATASET_LIMIT_MAX = 100;

/** 榜单的轮询下限；与核心 5s 地板一致。 */
export const DATASET_MIN_INTERVAL_MS = 5000;

/**
 * 一条分钟点：`09:30` + 上游给的数值。
 *
 * ⚠️ **两条通道的口径没有核实**：2026-11-18 的实测里 `hgt` 围绕 0 小幅波动（像当日
 * 净流入），`sgt` 从 364.81 起、整体在 365–400 之间（更像余额而不是当日流量）。
 * 所以载荷只透传数值，不替它们起「当日净流入」或「累计余额」的名字 —— 那要拿官方
 * 口径对一遍再说。在此之前，卡片只能按「同一通道的**相对变化**」用。
 */
export interface NorthboundPoint {
  readonly time: string;
  readonly value: number;
}

/**
 * 一条通道的分钟序列。
 *
 * `partial` 是**上游的覆盖率**，不是我们的取舍：2024-08 收紧盘中披露后，深股通
 * 只回传开盘后很短的一段（2026-11-18 实测 35 个点，沪股通 262 个）。消费者必须
 * 按各条自己的点数画，不能把两条末尾对齐。
 */
export interface NorthboundChannel {
  readonly points: readonly NorthboundPoint[];
  /** 上游给的点数少于交易日应有的分钟数。 */
  readonly partial: boolean;
}

/** 北向载荷。 */
export interface NorthboundPayload {
  readonly channels: {
    /** 沪股通。 */
    readonly hgt: NorthboundChannel;
    /** 深股通（通常 `partial`）。 */
    readonly sgt: NorthboundChannel;
  };
  /** 上游自报的分钟格点数（`time` 数组长度）。 */
  readonly slots: number;
}

/** 涨停池的一行。 */
export interface LimitUpRow {
  readonly ticker: string;
  readonly name: string;
  /** 最新价（元）。 */
  readonly price?: number;
  /** 当日涨跌幅（百分数）。 */
  readonly changePct?: number;
  readonly turnoverRate?: number;
  /** 板型：`换手板` / `一字板` / `T字板` 等（上游原文）。 */
  readonly boardType?: string;
  /** 几天几板，如 `首板` / `2天2板`。 */
  readonly streak?: string;
  /** 涨停原因（题材归因）。 */
  readonly reason?: string;
  /** 封单额（元）。 */
  readonly sealAmount?: number;
  /** 首次/最后封板时刻（北京时间 `HH:MM:SS`）。 */
  readonly firstSealAt?: string;
  readonly lastSealAt?: string;
  /** 开板次数。 */
  readonly breakTimes?: number;
  /** 是否回封。 */
  readonly resealed?: boolean;
  /** 上游的市场类型：`HS` / `STAR` / …。 */
  readonly marketType?: string;
  /** 流通市值（元，上游 `currency_value`）。 */
  readonly floatCap?: number;
}

/** 一个计数块（涨停或跌停）。 */
export interface LimitUpCount {
  /** 当前封住的家数。 */
  readonly count: number;
  /** 当日曾触及的家数（封住 + 炸板）。 */
  readonly attempted: number;
  /** 封板率（0–1）。 */
  readonly rate?: number;
  /** 炸板家数。 */
  readonly opened?: number;
}

/** 涨停载荷：当日池子 + 情绪计数。 */
export interface LimitUpPayload {
  /** 交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  /** 上游的盘中状态（`已收盘` 等）；缺省不出现。 */
  readonly tradeStatus?: string;
  readonly stats: {
    readonly limitUp: { readonly today: LimitUpCount; readonly yesterday?: LimitUpCount };
    readonly limitDown: { readonly today: LimitUpCount; readonly yesterday?: LimitUpCount };
  };
  readonly items: readonly LimitUpRow[];
}

/** 榜单的一行。 */
export interface HotListRow {
  /** 6 位代码。 */
  readonly ticker: string;
  readonly name: string;
  /** 人气排名（上游 `order`，1 起）。 */
  readonly rank: number;
  /** 人气值（上游 `rate` 是字符串小数）。 */
  readonly heat?: number;
  /** 当日涨跌幅（百分数）。 */
  readonly changePct?: number;
  /** 排名变化（正数=上升）。 */
  readonly rankChange?: number;
  /** 题材归因标题（没归因时省略）。 */
  readonly reason?: string;
  /** 概念标签。 */
  readonly concepts?: readonly string[];
  /** 连板/人气标签（如「3天2板」「持续上榜」）。 */
  readonly tag?: string;
  /** 交易所：`sh` / `sz`（上游 market 17/33）。 */
  readonly market?: 'sh' | 'sz';
}

/**
 * 当日强势股 + 人工题材归因（`ths:hot-reason`）。
 *
 * 与人气榜（`ths:hot-list`）不是一个端点：这里按**交易日**取「当天走强的票」，
 * `reason` 是同花顺编辑部写的题材标签（如「算力租赁+Token工厂」），东财没有这个能力。
 *
 * 响应是 **GBK**，所以出站要 `binary: true` 后自己解码 —— 按 UTF-8 读会让所有
 * 名称与归因变成乱码（结构还在，所以这种错不会报错，只会出一屏乱码）。
 */
export const HOT_REASON_DATASET = 'ths:hot-reason';

/** 上游主机（只有 http；没有 https 入口）。 */
export const HOT_REASON_BASE = 'http://zx.10jqka.com.cn';

/** 造一个交易日的 URL；`date` 是 `YYYY-MM-DD`。 */
export function hotReasonUrl(date: string): string {
  return `${HOT_REASON_BASE}/event/api/getharden/date/${date}/orderby/date/orderway/desc/charset/GBK/`;
}

/** 强势股的一行。 */
export interface HotReasonRow {
  /** 6 位代码。 */
  readonly ticker: string;
  readonly name: string;
  /** 题材归因（人工标签，`+` 分隔）；上游没给时省略。 */
  readonly reason?: string;
  /** 收盘价（元）。 */
  readonly close?: number;
  /** 涨跌额（元）。 */
  readonly change?: number;
  /** 涨跌幅（百分数）。 */
  readonly changePct?: number;
  /** 换手率（百分数）。 */
  readonly turnoverPct?: number;
  /** 成交额（元）。 */
  readonly amount?: number;
  /** 成交量（股）。 */
  readonly volume?: number;
  /** 大单净量。 */
  readonly dde?: number;
  /** 交易所（上游 `沪` / `深` / `北`）。 */
  readonly market?: string;
}

/** `ths:hot-reason` 的载荷。 */
export interface HotReasonPayload {
  /** 请求的交易日 `YYYY-MM-DD`。 */
  readonly date: string;
  readonly rows: readonly HotReasonRow[];
}
