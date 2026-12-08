// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 深交所 facets:把核心的 catalog / history 翻译成深交所的历史行情接口。
 *
 * 上游的列序**不是** OHLC:`picupdata` 的每一行是
 * `[date, open, close, low, high, change, pct, volume, amount]` ——
 * 第 3 列是收盘、第 4 列是**最低**、第 5 列是**最高**。这种错误最贵:图能画出来、
 * 数字全错,而且要等某根的高低价看起来"反了"才会被发现。列序写在这里,用例钉住它。
 *
 * 时间约定:日线固定为该交易日的 `00:00 UTC`(核心的 HostFeed / 自选把日界对齐到
 * UTC,用上海零点会让每个交易日都被判成「缺少今日」);周/月的桶也落在 UTC 零点。
 *
 * 为什么走 `Venue.bars` 而不是 `request`/`parse`:请求里只有固定参数与代码,回的
 * 是一段固定深度的历史 —— 窗口只能在本地裁;而**周/月聚合需要知道 timeframe**,
 * `parse(payload)` 拿不到 query。用 `bars(query, ports)` 从核心的出站面自己取一次
 * 日线,再按周期聚合、按窗口裁剪,全程只有一条路径。
 *
 * @module dsh-invest-provider-szse/host/facets
 */

import type { Bar, CatalogFacet, FeedBar, FetchJson, HistoryFacet, MarketDecl, SymbolRow } from 'dsh-invest';
import {
  KLINE_CYCLE_DAILY,
  KLINE_MARKET_ID,
  MAX_LIMIT,
  REFERER,
  SITE_BASE,
} from '../shared/descriptor.ts';
import { aggregateBars, selectWindow, type AggregateTimeframe } from './aggregate.ts';
import { fetchCatalog, venueSymbolOf } from './catalog.ts';
import { szseCodeOf } from './symbol.ts';

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 上游把价格给成字符串;空串与占位符必须拒绝(否则会被画成 0)。
 * @param value - 上游字段。
 * @param where - 出错时指回哪一列。
 * @returns 有限数。
 */
function numberOf(value: unknown, where: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`${where} 不是数字:${String(value)}`);
}

/**
 * 把 `YYYY-MM-DD` 折成该交易日 `00:00 UTC` 的 epoch 毫秒。
 *
 * 不把字符串交给 `Date.parse` 的隐式时区规则:这里拆出年月日再交给 `Date.UTC`,
 * 「日线时间戳 = 交易日 00:00 UTC」这条约定就只有一处实现。
 * @param raw - 上游的日期字段。
 * @returns epoch 毫秒。
 */
function timeOf(raw: unknown): number {
  if (typeof raw !== 'string') throw new Error(`深交所 K 线日期不是字符串:${String(raw)}`);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (match === null) throw new Error(`深交所 K 线日期形状不符:${raw}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  /*
   * `Date.UTC` 会把 2026-02-30 滚到 3 月 2 日。滚动后的那根 K 线在交易日历上
   * 不存在，静默画出来比少一根更难发现；形状对、日期不对时按坏行抛错。
   */
  const date = new Date(time);
  if (!Number.isFinite(time)
    || date.getUTCFullYear() !== year
    || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day) {
    throw new Error(`深交所 K 线日期不存在:${raw}`);
  }
  return time;
}

/**
 * 解析日线响应。
 *
 * `code !== '0'` 是上游自己的失败码(实测未知代码与沪市代码都是
 * `{"code":"-1","message":"历史K线数据获取失败"}`),折成可读错误而不是空数组:
 * 核心按契约把解析失败映射成 `upstream-error`,而空数组会被当成「这只票这段没有
 * K 线」—— 前者可重试,后者会让图永远空白。
 * @param payload - `getHistoryData` 的响应。
 * @returns 升序日线。
 */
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

export function parseSzseDaily(payload: unknown): FeedBar[] {
  const record = recordOf(payload);
  if (record === undefined) throw new Error('深交所 K 线响应不是对象。');
  const code = record['code'];
  if (code !== '0' && code !== 0) {
    const message = typeof record['message'] === 'string' && record['message'] !== ''
      ? `:${record['message']}`
      : '';
    throw new Error(`深交所 K 线返回 code=${String(code)}${message}`);
  }
  const data = recordOf(record['data']);
  if (data === undefined) throw new Error('深交所 K 线没有 data(代码不存在或上游拒绝)。');
  const rows = data['picupdata'];
  if (rows === null || rows === undefined) {
    throw new Error('深交所 K 线没有 picupdata(代码不存在或没有历史)。');
  }
  if (!Array.isArray(rows)) throw new Error('深交所 K 线的 picupdata 不是数组。');

  const bars: FeedBar[] = [];
  for (const raw of rows) {
    if (!Array.isArray(raw)) throw new Error('深交所 K 线的一行不是数组。');
    // 列序:date, open, close, low, high, change, pct, volume, amount。
    if (raw.length < 5) throw new Error(`深交所 K 线的一行少列:${JSON.stringify(raw)}`);
    const volume = raw[7];
    const amount = raw[8];
    bars.push({
      time: timeOf(raw[0]),
      open: numberOf(raw[1], 'open'),
      close: numberOf(raw[2], 'close'),
      low: numberOf(raw[3], 'low'),
      high: numberOf(raw[4], 'high'),
      ...(volume === undefined || volume === null ? {} : { volume: numberOf(volume, 'volume') }),
      ...(amount === undefined || amount === null ? {} : { quoteVolume: numberOf(amount, 'amount') }),
    });
  }
  return bars.sort((a, b) => a.time - b.time);
}

/**
 * 一次日线请求。
 *
 * 请求只带周期、市场号与代码;上游回的是一段固定深度(实测约 201 个交易日)的
 * 历史,所以 `from/to/limit` 只在本地裁剪(见 {@link selectWindow}),不进 URL。
 * @param code - 裸 6 位代码。
 * @param base - 端点 origin(测试/代理镜像可换)。
 * @returns URL 与请求头。
 */
export function klineRequestOf(
  code: string,
  base = SITE_BASE,
): { url: string; init: { headers: Record<string, string> } } {
  const params = new URLSearchParams({
    cycleType: String(KLINE_CYCLE_DAILY),
    marketId: String(KLINE_MARKET_ID),
    code,
  });
  return {
    url: `${base}/api/market/ssjjhq/getHistoryData?${params.toString()}`,
    init: { headers: { Referer: REFERER } },
  };
}

/**
 * 周期 → 聚合规则。
 * @param timeframe - 已由切面校验过的周期（`D` / `W` / `M`）。
 * @returns 聚合周期;`D` 不走这里。
 */
function aggregateTimeframeOf(timeframe: string): AggregateTimeframe {
  if (timeframe === 'W' || timeframe === 'M') return timeframe;
  throw new Error(`深交所源没有 ${timeframe} 周期的聚合规则。`);
}

/**
 * 打一次上游,读回全部日线。
 * @param code - 裸 6 位代码。
 * @param http - 核心的出站面。
 * @param base - 端点 origin。
 * @returns 升序日线。
 */
async function fetchDaily(code: string, http: FetchJson, base: string): Promise<FeedBar[]> {
  const request = klineRequestOf(code, base);
  const response = await http(request.url, request.init);
  if (response.status === 429) throw new Error('深交所 K 线接口限速(HTTP 429)。');
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`深交所 K 线接口返回 HTTP ${response.status}。`);
  }
  return parseSzseDaily(response.body);
}

/** 契约层周期 → 本包聚合用的 Vela 写法。 */
const VELA: Readonly<Record<string, 'D' | 'W' | 'M'>> = Object.freeze({
  '1d': 'D',
  '1w': 'W',
  '1M': 'M',
});

/** 深市 ETF 的标的判定；manifest 的符号语法与 `accepts` 共用。 */
export function szseAccepts(ticker: string): boolean {
  return szseCodeOf(ticker) !== undefined;
}

/**
 * 深交所的市场声明。
 * @returns 单市场（深市 ETF）+ 交易时钟。
 */
export function szseMarkets(): readonly MarketDecl[] {
  return [{
    family: 'etf',
    display: { zh: '深市 ETF', en: 'SZSE ETFs' },
    symbols: { matches: szseAccepts },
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

/** 目录切面的可选端口（诊断 + 测试用的重试覆盖）。 */
export interface SzseCatalogFacetOptions {
  /** 诊断出口（中途失败时说明在哪一页中断、已收多少只）。 */
  readonly warn?: (message: string) => void;
  /** 单页重试次数（缺省用 catalog 的默认值）。 */
  readonly retries?: number;
  /** 退避等待面（测试注入 no-op）。 */
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * 标的目录切面。
 * @param catalogBase - 目录端点 origin（测试可换；生产与 K 线同一台主机）。
 * @param options - 诊断出口与重试覆盖。
 * @returns 深交所 ETF 列表，折成 `SymbolRow`。
 */
export function szseCatalogFacet(
  catalogBase: string = SITE_BASE,
  options: SzseCatalogFacetOptions = {},
): CatalogFacet {
  return {
    caps: {},
    async list(_market, port): Promise<readonly SymbolRow[]> {
      const instruments = await fetchCatalog(port.fetchJson, {
        base: catalogBase,
        ...(options.warn === undefined ? {} : { warn: options.warn }),
        ...(options.retries === undefined ? {} : { retries: options.retries }),
        ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      });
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

/** 旧 `FeedBar` → 契约层 `Bar`（`time` → `eventTime`，`quoteVolume` → `amount`）。 */
function toBar(bar: FeedBar): Bar {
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
 * @param base - K 线端点 origin（测试/镜像可换）。
 * @returns 日线请求 + 周/月聚合 + 窗口裁剪 + 错误分类。
 */
export function szseHistoryFacet(base: string = SITE_BASE): HistoryFacet {
  return {
    caps: {
      timeframes: ['1d', '1w', '1M'],
      pageSize: MAX_LIMIT,
      adjust: ['none'],
      notCoveredStatus: [],
      planes: { etf: 'etf:cn' },
    },
    async fetch(q, port) {
      const code = szseCodeOf(q.series.symbol);
      if (code === undefined) throw new Error(`${q.series.symbol} 不是深市 ETF 代码。`);
      const timeframe = VELA[q.series.timeframe];
      if (timeframe === undefined) {
        throw new Error(`szse 不支持周期 ${String(q.series.timeframe)}。`);
      }
      const daily = await fetchDaily(code, port.fetchJson, base);
      const series = timeframe === 'D' ? daily : aggregateBars(daily, timeframe);
      // 周/月线的时间是周期起点：用桶重叠裁剪，from 落在月中时不丢本月月线。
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
      if (error instanceof Error && /HTTP 429/.test(error.message)) return 'rate-limited';
      return undefined;
    },
  };
}
