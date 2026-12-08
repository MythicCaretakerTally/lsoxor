// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上交所 facets：把核心的 `catalog` / `history` 翻译成 `yunhq` 的接口。
 *
 * 三条上游事实，每一条都决定了一段代码：
 *
 *  · **列序是 date, open, high, low, close, volume** —— 第 3 列是最高价、第 4 列
 *    是最低价，与东财的 `open, close, high, low` 不同。列序写错时图能画出来、
 *    数字全错，用例钉住它。
 *  · **日期是 `YYYYMMDD` 的整数**（实测 20261030），不是字符串；日线时间戳固定为
 *    该交易日的 `00:00 UTC`（核心的 HostFeed / 自选把日界对齐到 UTC）。
 *  · **`begin` / `end` 是序号，不是日期**：`end=100000` 被夹到 `total`（实测 5271）。
 *    所以「取一段历史」只能先拉全量再按窗口裁；510050 全量实测 258,589 字节，
 *    宿主按 (venue, ticker, timeframe) 缓存，已收盘的窗口不会重拉。
 *
 * 这一层只做**协议**：URL、列序、周/月聚合、错误分类。连接、重试、缓存、扇出
 * 都不在这里（M1 的 `history` 切面由 Router 调用；推送归后续的 Hub）。
 *
 * @module dsh-invest-provider-sse/host/facets
 */

import type {
  Bar,
  CatalogFacet,
  FeedBar,
  HistoryFacet,
  MarketDecl,
  SymbolRow,
} from 'dsh-invest';
import {
  KLINE_BASE,
  CATALOG_BASE,
  MAX_LIMIT,
  REFERER,
} from '../shared/descriptor.ts';
import { aggregateBars, selectWindow } from './aggregate.ts';
import {
  fetchCatalog,
  httpStatusError,
  statusOf,
  venueSymbolOf,
} from './catalog.ts';
import { sseCodeOf } from './symbol.ts';

/** 契约层周期 → 本包聚合/请求用的 Vela 写法。只列上游能如实交付的档位。 */
const VELA: Readonly<Record<string, 'D' | 'W' | 'M'>> = Object.freeze({
  '1d': 'D',
  '1w': 'W',
  '1M': 'M',
});

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 上游把数字给成字符串时也认；空串与占位符必须拒绝（否则会被画成 0）。 */
function numberOf(value: unknown, where: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`${where} 不是数字：${String(value)}`);
}

/**
 * `YYYYMMDD`（整数或字符串）折成该日 `00:00 UTC` 的 epoch 毫秒。
 *
 * 校验要过一遍 `Date.UTC` 的往返：`20261340` 这种形状合法的坏日期会被 `Date.UTC`
 * 滚到下一年，不校验就会把一根 K 线画到一个不存在的交易日上。
 * @param raw - 上游的日期字段。
 * @returns epoch 毫秒。
 */
function timeOf(raw: unknown): number {
  const text = typeof raw === 'number' && Number.isInteger(raw) ? String(raw)
    : typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{8}$/.test(text)) throw new Error(`上交所日 K 线日期形状不符：${String(raw)}`);
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(4, 6));
  const day = Number(text.slice(6, 8));
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`上交所日 K 线日期不合法：${text}`);
  }
  return time;
}

/**
 * 日线端点的 URL。
 *
 * `begin=0&end=100000` 是「全量」的写法：上游把 `end` 夹到 `total`，实测
 * `begin=5000&end=100000` 回 `begin:5000,end:5271` 的 271 根，所以这里的两个数
 * 都不是日期、也不能用来表达时间窗口。
 * @param code - 裸 6 位代码。
 * @param base - 端点 origin（测试/代理镜像可换）。
 * @returns 完整 URL。
 */
export function klineUrl(code: string, base: string = KLINE_BASE): string {
  const params = new URLSearchParams({
    begin: '0',
    end: '100000',
    select: 'date,open,high,low,close,volume',
  });
  return `${base}/v1/sh1/dayk/${code}?${params.toString()}`;
}

/**
 * 5 分钟线端点的 URL。
 *
 * `/min` 只回当前交易日的 5 分钟 OHLCV；它没有日期参数，窗口只能由调用方
 * 按返回的时间裁。
 * @param code - 裸 6 位代码。
 * @param base - 端点 origin（测试/代理镜像可换）。
 * @returns 完整 URL。
 */
export function minUrl(code: string, base: string = KLINE_BASE): string {
  const params = new URLSearchParams({ begin: '0', end: '-1' });
  return `${base}/v1/sh1/min/${code}?${params.toString()}`;
}

/**
 * 5 分钟行时间 → bar 开始时刻。
 *
 * 上游时间是 `YYYYMMDDHHMMSS` 的 bar **结束**标签（首根 09:35 覆盖 09:30–09:35），
 * 而 `Bar.eventTime` 是开始时刻；按上海时间换算后减 5 分钟。
 * @param raw - 上游第一列。
 * @returns epoch 毫秒。
 */
function timeOfMinute(raw: unknown): number {
  const text = typeof raw === 'number' && Number.isInteger(raw) ? String(raw)
    : typeof raw === 'string' ? raw.trim() : '';
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(text);
  if (match === null) throw new Error(`上交所 5 分钟 K 线时间形状不符：${String(raw)}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day
    || hour > 23 || minute > 59 || second > 59) {
    throw new Error(`上交所 5 分钟 K 线时间不合法：${text}`);
  }
  return Date.UTC(year, month - 1, day, hour - 8, minute, second) - 5 * 60_000;
}

/**
 * 解析 5 分钟 K 线响应。
 * @param payload - `/min` 的响应。
 * @param expectedCode - 请求的裸 6 位代码（给了就核对响应里的 `code`）。
 * @returns 升序 5 分钟 bar。
 */
export function parseMinuteKline(payload: unknown, expectedCode?: string): FeedBar[] {
  const record = recordOf(payload);
  if (record === undefined) throw new Error('上交所 5 分钟 K 线响应不是对象。');
  const code = record['code'];
  if (expectedCode !== undefined && code !== undefined && String(code) !== expectedCode) {
    throw new Error(`上交所 5 分钟 K 线返回了 ${String(code)}，不是请求的 ${expectedCode}。`);
  }
  const rows = record['kline'];
  if (!Array.isArray(rows)) throw new Error('上交所 5 分钟 K 线缺 kline 数组。');
  const bars: FeedBar[] = [];
  for (const raw of rows) {
    if (!Array.isArray(raw) || raw.length < 7) {
      throw new Error(`上交所 5 分钟 K 线行不是 7 列数组：${JSON.stringify(raw)}`);
    }
    bars.push({
      time: timeOfMinute(raw[0]),
      open: numberOf(raw[1], 'open'),
      high: numberOf(raw[2], 'high'),
      low: numberOf(raw[3], 'low'),
      close: numberOf(raw[4], 'close'),
      volume: numberOf(raw[5], 'volume'),
      quoteVolume: numberOf(raw[6], 'amount'),
    });
  }
  return bars.sort((left, right) => left.time - right.time);
}

/**
 * 解析日 K 线响应。
 *
 * 一行坏掉就整份作废（与目录相反）：目录少一只只是搜不到，序列里少一根或错一根
 * 会让指标与回测全部偏掉，而「悄悄跳过一行」不会被任何人发现。
 * @param payload - `dayk` 的响应。
 * @param expectedCode - 请求的裸 6 位代码（给了就核对响应里的 `code`）。
 * @returns 升序日线。
 */
export function parseDailyKline(payload: unknown, expectedCode?: string): FeedBar[] {
  const record = recordOf(payload);
  if (record === undefined) throw new Error('上交所日 K 线响应不是对象。');
  const code = record['code'];
  if (expectedCode !== undefined && code !== undefined && String(code) !== expectedCode) {
    throw new Error(`上交所日 K 线返回了 ${String(code)}，不是请求的 ${expectedCode}。`);
  }
  const rows = record['kline'];
  if (!Array.isArray(rows)) throw new Error('上交所日 K 线缺 kline 数组。');

  const bars: FeedBar[] = [];
  for (const raw of rows) {
    if (!Array.isArray(raw) || raw.length < 6) {
      throw new Error(`上交所日 K 线行不是 6 列数组：${JSON.stringify(raw)}`);
    }
    // 列序：date, open, high, low, close, volume。
    bars.push({
      time: timeOf(raw[0]),
      open: numberOf(raw[1], 'open'),
      high: numberOf(raw[2], 'high'),
      low: numberOf(raw[3], 'low'),
      close: numberOf(raw[4], 'close'),
      volume: numberOf(raw[5], 'volume'),
    });
  }
  return bars.sort((a, b) => a.time - b.time);
}

/**
 * 2024–2026 年沪深交易所休市日（周末由 `openWindows` 默认跳过）。
 *
 * 来源：沪深交易所 2025-12-22 发布的 2026 年部分节假日休市安排。2027 年的安排
 * 通常要到当年 12 月才公布；每年更新一次。
 */
export const A_SHARE_HOLIDAYS = [
  // 2025（沪深交易所 2024-12 公布的安排）
  '2025-01-01',
  '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-02-03', '2025-02-04',
  '2025-04-04',
  '2025-05-01', '2025-05-02', '2025-05-05',
  '2025-06-02',
  '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-06', '2025-10-07', '2025-10-08',
  // 2024
  '2024-01-01',
  '2024-02-09', '2024-02-12', '2024-02-13', '2024-02-14', '2024-02-15', '2024-02-16',
  '2024-04-04', '2024-04-05',
  '2024-05-01', '2024-05-02', '2024-05-03',
  '2024-06-10',
  '2024-09-16', '2024-09-17',
  '2024-10-01', '2024-10-02', '2024-10-03', '2024-10-04', '2024-10-07',
  '2026-01-01', '2026-01-02',
  '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-23',
  '2026-04-06',
  '2026-05-01', '2026-05-04', '2026-05-05',
  '2026-06-19',
  '2026-09-25',
  '2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-07',
] as const;

/** 沪市 ETF 的标的判定；`accepts` 与 manifest 的符号语法共用。 */
export function sseAccepts(ticker: string): boolean {
  return sseCodeOf(ticker) !== undefined;
}

/**
 * 上交所的市场声明。
 * @returns 单市场（沪市 ETF）+ 交易时钟。
 */
export function sseMarkets(): readonly MarketDecl[] {
  return [{
    family: 'etf',
    display: { zh: '沪市 ETF', en: 'SSE ETFs' },
    symbols: { matches: sseAccepts },
    clock: {
      timezone: 'Asia/Shanghai',
      sessions: [
        { open: '09:30', close: '11:30' },
        { open: '13:00', close: '15:00' },
      ],
      auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }],
      holidays: A_SHARE_HOLIDAYS,
    },
  }];
}

/**
 * 标的目录切面。
 * @returns 用 `fetchCatalog` 拉 ETF 列表并折成 `SymbolRow`。
 */
export function sseCatalogFacet(): CatalogFacet {
  return {
    caps: {},
    async list(_market, port): Promise<readonly SymbolRow[]> {
      const instruments = await fetchCatalog(port.fetchJson, { base: CATALOG_BASE });
      return instruments.map((instrument) => {
        const row = venueSymbolOf(instrument);
        return {
          ticker: row.ticker,
          ...(row.description === undefined ? {} : { description: row.description }),
          ...(row.type === undefined ? {} : { type: row.type }),
        };
      });
    },
  };
}

/** `FeedBar` → 契约层 `Bar`（`time` → `eventTime`）。 */
function toBar(bar: {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
  readonly quoteVolume?: number;
}): Bar {
  return {
    eventTime: bar.time as Bar['eventTime'],
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.quoteVolume === undefined ? {} : { amount: bar.quoteVolume }),
  };
}

/**
 * 历史 K 线切面。
 * @returns 日线请求 + 周/月聚合 + 窗口裁剪 + 错误分类。
 */
export function sseHistoryFacet(): HistoryFacet {
  return {
    caps: {
      timeframes: ['5m', '1d', '1w', '1M'],
      pageSize: MAX_LIMIT,
      adjust: ['none'],
      notCoveredStatus: [],
      planes: { etf: 'etf:cn' },
    },
    async fetch(q, port) {
      const code = sseCodeOf(q.series.symbol);
      if (code === undefined) throw new Error(`${q.series.symbol} 不是上交所 ETF 代码。`);
      if (q.series.timeframe === '5m') {
        const response = await port.fetchJson(minUrl(code), {
          headers: { Referer: REFERER },
        });
        if (response.status < 200 || response.status >= 300) {
          throw httpStatusError(response.status, '上交所 5 分钟 K 线');
        }
        const bars = parseMinuteKline(response.body, code);
        const from = q.from ?? 0;
        const to = q.to ?? Number.MAX_SAFE_INTEGER;
        const limit = q.limit ?? MAX_LIMIT;
        const inside = bars.filter((bar) => bar.time >= from && bar.time <= to);
        return { bars: (inside.length > limit ? inside.slice(inside.length - limit) : inside).map(toBar) };
      }
      const timeframe = VELA[q.series.timeframe];
      if (timeframe === undefined) {
        throw new Error(`sse 不支持周期 ${String(q.series.timeframe)}。`);
      }
      const response = await port.fetchJson(klineUrl(code), {
        headers: { Referer: REFERER },
      });
      if (response.status < 200 || response.status >= 300) {
        throw httpStatusError(response.status, '上交所日 K 线');
      }
      const daily = parseDailyKline(response.body, code);
      const series = timeframe === 'D' ? daily : aggregateBars(daily, timeframe);
      const window = selectWindow(
        series,
        timeframe,
        q.from ?? 0,
        q.to ?? Number.MAX_SAFE_INTEGER,
        q.limit ?? MAX_LIMIT,
      );
      return { bars: window.map(toBar) };
    },
    classifyError(error) {
      const status = statusOf(error);
      if (status === 429) return 'rate-limited';
      if (status === 404) return 'not-covered';
      return undefined;
    },
  };
}
