// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 东方财富 facets:把核心的 catalog / history 翻译成东财的 `kline/get`。
 *
 * 上游的列序**不是** OHLC:`f51..f57` 是 `date, open, close, high, low, volume,
 * amount` —— 第 3 列是收盘。这种错误最贵:图能画出来、数字全错,而且要到某根
 * 收盘与下一根开盘对不上时才会被发现。列序写在这里,用例钉住它。
 *
 * 时间约定与其它 A 股源一致:日线固定为该交易日的 `00:00 UTC`(核心的 HostFeed /
 * 自选把日界对齐到 UTC,用上海零点会让每个交易日都被判成「缺少今日」);分钟线按
 * 上海时区换算成 epoch 毫秒。
 *
 * @module dsh-invest-provider-eastmoney/host/facets
 */

import type { Bar, CatalogFacet, EgressPort, FeedBar, HistoryFacet, MarketDecl, SymbolRow } from 'dsh-invest';
import {
  CATALOG_BASE,
  CATALOG_HOSTS,
  KLINE_BASE,
  KLINE_UT,
  MAX_LIMIT,
} from '../shared/descriptor.ts';
import { fetchCatalog, venueSymbolOf } from './catalog.ts';
import { classifyPacing, pacedFetch, pacedFetchJson } from './pacing.ts';
import { eastmoneySymbolOf } from './symbol.ts';
import { venueDeclOf } from '../shared/descriptor.ts';

/**
 * 契约层周期 → `kline/get` 的 `klt`。
 *
 * 没有 `1m`：一分钟只有 `trends2` 有，见 {@link fetchEastmoneyTrends}。
 */
const KLT: Readonly<Record<string, number>> = {
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '1d': 101,
  '1w': 102,
  '1M': 103,
};

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 上游把数字给成字符串;空串与占位符必须拒绝(否则会被画成 0)。 */
function numberOf(value: unknown, where: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`${where} 不是数字:${String(value)}`);
}

/**
 * 把 `YYYY-MM-DD` 或 `YYYY-MM-DD HH:mm` 折成 epoch 毫秒。
 *
 * 日线用 UTC 零点(与核心的日界一致);分钟线按上海时间。`Date.parse` 对没有
 * 时区的字符串会按**本机**时区解释,所以这里显式拼 `+08:00`。
 *
 * 形状**由这一行自己决定**,不靠调用方传「这次是不是分钟请求」:同一次响应里
 * 两种时间格式不会混,但 `Venue.parse` 拿不到 query,传标志就只能靠猜。
 * @param raw - 上游的时间字段。
 * @returns epoch 毫秒。
 */
function timeOf(raw: string): number {
  const text = raw.trim();
  const daily = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (daily !== null) {
    const time = Date.UTC(Number(daily[1]!), Number(daily[2]!) - 1, Number(daily[3]!));
    /*
     * `Date.UTC` 会把 2 月 30 日滚到 3 月,滚动后的那根 K 线在交易日历上不存在。
     * 形状对、日期不对时按坏行抛错,与缺列/非数同一个口径 —— 静默画一根
     * 「邻日的」蜡烛比少一根更难发现。
     */
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== text) {
      throw new Error(`东方财富 K 线日期不存在:${text}`);
    }
    return time;
  }
  const intraday = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(text);
  if (intraday === null) throw new Error(`东方财富 K 线时间形状不符:${text}`);
  const time = Date.parse(
    `${intraday[1]}-${intraday[2]}-${intraday[3]}T${intraday[4]}:${intraday[5]}:00+08:00`,
  );
  if (!Number.isFinite(time)) throw new Error(`东方财富 K 线时间不合法:${text}`);
  /*
   * `Date.parse` 对 2 月 30 日同样会滚到 3 月(只有小时溢出才回 NaN),所以回读
   * 上海墙钟比对。形状对、时刻不对时抛错,与日线同一个口径。
   */
  const wall = new Date(time + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
  if (wall !== `${intraday[1]}-${intraday[2]}-${intraday[3]} ${intraday[4]}:${intraday[5]}`) {
    throw new Error(`东方财富 K 线时间不合法:${text}`);
  }
  return time;
}

/**
 * 把 epoch 毫秒折成东财要的 `YYYYMMDD`(上海时区)。
 * @param value - epoch 毫秒。
 * @returns `YYYYMMDD`。
 */
function dateStampOf(value: number): string {
  const date = new Date(value + 8 * 3600 * 1000);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/**
 * 解析 K 线响应。
 * @param payload - `kline/get` 的响应。
 * @returns 升序 K 线。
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

export function parseEastmoneyKline(payload: unknown): FeedBar[] {
  const record = recordOf(payload);
  if (record === undefined) throw new Error('东方财富 K 线响应不是对象。');
  const rc = record['rc'];
  if (rc !== undefined && rc !== 0 && rc !== '0') {
    throw new Error(`东方财富 K 线返回 rc=${String(rc)}`);
  }
  const data = recordOf(record['data']);
  if (data === undefined) throw new Error('东方财富 K 线没有 data(代码不存在或上游拒绝)。');
  const rows = data['klines'];
  if (!Array.isArray(rows)) throw new Error('东方财富 K 线缺 data.klines 数组。');

  const bars: FeedBar[] = [];
  for (const raw of rows) {
    if (typeof raw !== 'string') throw new Error('东方财富 K 线行不是字符串。');
    // 列序:date, open, close, high, low, volume, amount。
    const cells = raw.split(',');
    if (cells.length < 6) throw new Error(`东方财富 K 线行少列:${raw}`);
    bars.push({
      time: timeOf(cells[0]!),
      open: numberOf(cells[1], 'open'),
      close: numberOf(cells[2], 'close'),
      high: numberOf(cells[3], 'high'),
      low: numberOf(cells[4], 'low'),
      volume: numberOf(cells[5], 'volume'),
      ...(cells[6] === undefined ? {} : { quoteVolume: numberOf(cells[6], 'amount') }),
    });
  }
  return bars.sort((a, b) => a.time - b.time);
}

/** 分时最多往回取几个交易日（上游 `ndays` 上限）。 */
export const TRENDS_MAX_DAYS = 5;

const DAY_MS = 86_400_000;

/**
 * 分时往回取几天。`trends2` 只认「从今天往回 N 天」，窗口越窄请求越小。
 * @param from - 窗口起点。
 * @param to - 窗口终点。
 * @returns 1–{@link TRENDS_MAX_DAYS}。
 */
function trendsDaysOf(from: number, to: number): number {
  const span = Math.max(0, to - from);
  return Math.min(TRENDS_MAX_DAYS, Math.max(1, Math.ceil(span / DAY_MS) + 1));
}

/**
 * 解析 `trends2` 响应。
 *
 * 列序是 `time, open, close, high, low, volume, amount, average`——第 3 列是收盘。
 * 时间戳是**北京时间**，港美股也一样（实测美股首根 `22:30` = 09:30 ET）。
 * @param payload - `trends2` 的响应。
 * @returns 升序的分钟 bar。
 */
export function parseEastmoneyTrends(payload: unknown): FeedBar[] {
  const record = recordOf(payload);
  if (record === undefined) throw new Error('东方财富分时响应不是对象。');
  const rc = record['rc'];
  if (rc !== undefined && rc !== 0 && rc !== '0') {
    throw new Error(`东方财富分时返回 rc=${String(rc)}`);
  }
  const data = recordOf(record['data']);
  if (data === undefined) throw new Error('东方财富分时没有 data(代码不存在或上游拒绝)。');
  const rows = data['trends'];
  if (!Array.isArray(rows)) throw new Error('东方财富分时缺 data.trends 数组。');

  const bars: FeedBar[] = [];
  for (const raw of rows) {
    if (typeof raw !== 'string') throw new Error('东方财富分时行不是字符串。');
    const cells = raw.split(',');
    if (cells.length < 6) throw new Error(`东方财富分时行少列:${raw}`);
    bars.push({
      time: timeOf(cells[0]!),
      open: numberOf(cells[1], 'open'),
      close: numberOf(cells[2], 'close'),
      high: numberOf(cells[3], 'high'),
      low: numberOf(cells[4], 'low'),
      volume: numberOf(cells[5], 'volume'),
      ...(cells[6] === undefined ? {} : { quoteVolume: numberOf(cells[6], 'amount') }),
    });
  }
  return bars.sort((a, b) => a.time - b.time);
}

/** 一次分时读取的入参。 */
export interface TrendsBarsInput {
  readonly port: EgressPort;
  readonly baseUrl: string;
  readonly secid: string;
  readonly from: number;
  readonly to: number;
  readonly limit: number;
}

/**
 * 读一页一分钟 bar（`trends2`）。上游只给最近 {@link TRENDS_MAX_DAYS} 个交易日，
 * 更早的窗口回空页 —— 这是限制，不是错误。
 * @param input - 端口、端点、secid 与窗口。
 * @returns 窗口内、离 `to` 最近的至多 `limit` 根。
 */
export async function fetchEastmoneyTrends(input: TrendsBarsInput): Promise<FeedBar[]> {
  const params = new URLSearchParams({
    secid: input.secid,
    ut: KLINE_UT,
    fields1: 'f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13',
    fields2: 'f51,f52,f53,f54,f55,f56,f57,f58',
    ndays: String(trendsDaysOf(input.from, input.to)),
    iscr: '0',
  });
  const response = await pacedFetchJson(input.port, `${input.baseUrl}/api/qt/stock/trends2/get?${params.toString()}`);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`东方财富分时接口返回 HTTP ${response.status}。`);
  }
  const inside = parseEastmoneyTrends(response.body)
    .filter((bar) => bar.time >= input.from && bar.time <= input.to);
  return inside.length > input.limit ? inside.slice(inside.length - input.limit) : inside;
}

/**
 * 造东财 venue。
 * @param baseUrl - K 线端点 origin(测试/代理镜像可换)。
 * @param catalogBase - 目录端点 origin(测试可换)。
 * @returns 可注册进 `ctx.invest` 的 venue。
 */
/** 场内基金的标的判定；manifest 的符号语法与 `accepts` 共用。 */
export function eastmoneyAccepts(venue: string, ticker: string): boolean {
  return eastmoneySymbolOf(venue, ticker) !== undefined;
}

/**
 * 东方财富的市场声明。
 * @returns 单市场（场内 ETF / LOF）+ 交易时钟。
 */
export function eastmoneyMarkets(venue: string): readonly MarketDecl[] {
  return [{
    family: venueDeclOf(venue)?.marketType ?? 'etf',
    display: (venueDeclOf(venue)?.marketType === 'stock'
      ? { zh: '股票', en: 'Stocks' }
      : { zh: '场内基金', en: 'On-exchange funds' }),
    symbols: { matches: (ticker: string) => eastmoneyAccepts(venue, ticker) },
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
 *
 * 主机回退交给 `fetchCatalog`：只有测试/代理镜像才把 `catalogBase` 钉成单主机；
 * 生产传 `CATALOG_HOSTS`，主站挂掉时还能换。
 * @param catalogBase - 目录端点 origin 或镜像。
 * @returns 场内基金列表，折成 `SymbolRow`。
 */
export function eastmoneyCatalogFacet(venue: string, catalogBase: string = CATALOG_BASE): CatalogFacet {
  return {
    caps: {},
    async list(_market, port): Promise<readonly SymbolRow[]> {
      const instruments = await fetchCatalog(venue, pacedFetch(port.fetchJson), {
        hosts: catalogBase === CATALOG_BASE ? CATALOG_HOSTS : [catalogBase],
      });
      return instruments.map((instrument) => {
        const row = venueSymbolOf(instrument, venue as never);
        return {
          ticker: row.ticker,
          ...(row.description === undefined ? {} : { description: row.description }),
          ...(row.type === undefined ? {} : { type: row.type }),
          ...(row.price === undefined ? {} : { price: row.price }),
          ...(row.marketCap === undefined ? {} : { marketCap: row.marketCap }),
          ...(row.floatMarketCap === undefined ? {} : { floatMarketCap: row.floatMarketCap }),
          ...(row.turnover === undefined ? {} : { turnover: row.turnover }),
          ...(row.volume === undefined ? {} : { volume: row.volume }),
          ...(row.changePct === undefined ? {} : { changePct: row.changePct }),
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
 *
 * 日/周/月与 5–60 分钟走 `kline/get`；**一分钟走 `trends2`** —— 上游的
 * `kline/get` 没有实际的 1 分钟序列。`lmt` 实测不生效，边界由 `beg`/`end` 决定；
 * 拿回全量后再按窗口裁（与核心 `windowOf` 同一条规则）。
 * @param baseUrl - K 线端点 origin（测试/代理镜像可换）。
 * @returns 日/周/月与分钟的统一读取面。
 */
export function eastmoneyHistoryFacet(venue: string, baseUrl: string = KLINE_BASE): HistoryFacet {
  // 分组按「区域 × 品种」：沪深北的个股同组，ETF 与个股互斥（各自一套代码与账本）。
  const family = venueDeclOf(venue)?.marketType ?? 'etf';
  return {
    caps: {
      timeframes: ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'],
      pageSize: MAX_LIMIT,
      adjust: ['qfq'],
      notCoveredStatus: [],
      planes: { [family]: family === 'etf' ? 'etf:cn' : 'stock:cn' },
    },
    async fetch(q, port) {
      const symbol = eastmoneySymbolOf(venue, q.series.symbol);
      if (symbol === undefined) throw new Error(`${q.series.symbol} 不属于该 venue 的品种。`);
      const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(q.limit ?? MAX_LIMIT)));
      const from = q.from ?? 0;
      // `to` 是可选的；缺省成 0 会让下面的窗口过滤恒假，把整页 K 线裁空。
      const to = q.to ?? Date.now();
      const secid = `${symbol.market}.${symbol.code}`;

      if (q.series.timeframe === '1m') {
        const bars = await fetchEastmoneyTrends({ port, baseUrl, secid, from, to, limit });
        return { bars: bars.map(toBar) };
      }

      const klt = KLT[q.series.timeframe];
      if (klt === undefined) {
        throw new Error(`eastmoney 不支持周期 ${String(q.series.timeframe)}。`);
      }
      const params = new URLSearchParams({
        secid,
        ut: KLINE_UT,
        fields1: 'f1,f2,f3,f4,f5,f6',
        fields2: 'f51,f52,f53,f54,f55,f56,f57',
        klt: String(klt),
        fqt: '1',
        beg: from > 0 ? dateStampOf(from) : '0',
        end: to > 0 ? dateStampOf(to) : '20500101',
        lmt: String(limit),
      });
      const response = await pacedFetchJson(port, `${baseUrl}/api/qt/stock/kline/get?${params.toString()}`);
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`东方财富 K 线接口返回 HTTP ${response.status}。`);
      }
      const inside = parseEastmoneyKline(response.body).filter((bar) => bar.time >= from && bar.time <= to);
      const sliced = inside.length > limit ? inside.slice(inside.length - limit) : inside;
      return { bars: sliced.map(toBar) };
    },
    classifyError(error) {
      const paced = classifyPacing(error);
      if (paced !== undefined) return paced;
      if (error instanceof Error && /HTTP 429/.test(error.message)) return 'rate-limited';
      return undefined;
    },
  };
}
