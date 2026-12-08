// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 现货行情湖驱动。
 *
 * 与永续驱动平行的第二个 `(venue, marketType)` 所有者：现货没有资金费、没有
 * `contractType`，所以它只有 `bars`，且 exchangeInfo 的判据不同（现货不用
 * `PERPETUAL` 筛）。
 *
 * @module dsh-invest-provider-binance/host/binance-spot-lake
 */

import type { Bar, BarPage, BarRequest, BarSource, FetchJson, InstrumentFile } from 'dsh-invest';
import { TWENTY_FOUR_SEVEN_CALENDAR } from '../shared/calendar.ts';
import { createVolumeLookup, type VolumeOf } from './binance-tickers.ts';
import { SPOT_DATA_BASE } from '../shared/descriptor.ts';
import { assertHttpOk, classifyBinanceError, toBar } from './binance-usdm.ts';
import { instrumentFileOf, timeframeMs, type Timeframe } from './lake-types.ts';
import { fetchArchiveKlines, utcMonthStart } from './binance-archive.ts';
import { positiveOf, softRecord } from './parse.ts';

const MAX_LIMIT = 1000;
/** 现货归档的起点（Binance Public Data 最早的现货月）。 */
const ARCHIVE_START = Date.UTC(2017, 6, 14);
/**
 * 一次 bulk 最多交回多少根。1m 全史按归档整段读会是几百万根，一口气写进内存
 * 既慢又没必要；切一段后 `nextFrom` 会让调度器从下一段继续（最多重读一个月）。
 */
const MAX_BULK_BARS = 50_000;

/** 现货 K 线 URL。 */
export function spotKlinesUrl(symbol: string, tf: Timeframe, from: number, to: number, limit: number): string {
  const capped = Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)));
  const params = new URLSearchParams({
    symbol,
    interval: tf,
    startTime: String(Math.floor(from)),
    endTime: String(Math.floor(to)),
    limit: String(capped),
  });
  return `${SPOT_DATA_BASE}/api/v3/klines?${params.toString()}`;
}

/** `exchangeInfo.symbols[]` 里按 `filterType` 找一条 filter。 */
function filterOf(entry: Record<string, unknown>, ...types: readonly string[]): Record<string, unknown> | undefined {
  const filters = entry['filters'];
  if (!Array.isArray(filters)) return undefined;
  for (const filter of filters) {
    const row = softRecord(filter);
    if (row !== undefined && types.includes(String(row['filterType']))) return row;
  }
  return undefined;
}

/**
 * 现货 `exchangeInfo.symbols[]` 的一条 → `InstrumentFile`。
 *
 * 不按 `status` 筛：名录要留下已下架/暂停的标的，`status` 本身就是给湖判断有效期
 * 的字段（永续驱动同样只丢掉非对象和缺 symbol 的行）。`NOTIONAL` 是新 filter 名，
 * 老接口叫 `MIN_NOTIONAL`，两个都认。
 */
export function fromSpotExchangeInfo(item: unknown): InstrumentFile | undefined {
  const entry = softRecord(item);
  if (entry === undefined) return undefined;
  const symbol = entry['symbol'];
  if (typeof symbol !== 'string' || symbol === '') return undefined;

  const price = filterOf(entry, 'PRICE_FILTER');
  const lot = filterOf(entry, 'LOT_SIZE');
  const notional = filterOf(entry, 'NOTIONAL', 'MIN_NOTIONAL');
  const optional: { tickSize?: number; stepSize?: number; minQty?: number; minNotional?: number } = {};
  const tick = positiveOf(price?.['tickSize']);
  const step = positiveOf(lot?.['stepSize']);
  const minQty = positiveOf(lot?.['minQty']);
  const minNotional = positiveOf(notional?.['minNotional']);
  if (tick !== undefined) optional.tickSize = tick;
  if (step !== undefined) optional.stepSize = step;
  if (minQty !== undefined) optional.minQty = minQty;
  if (minNotional !== undefined) optional.minNotional = minNotional;

  return instrumentFileOf({
    schemaVersion: 1,
    venue: 'binance',
    marketType: 'spot',
    symbol,
    status: typeof entry['status'] === 'string' ? entry['status'] : 'UNKNOWN',
    ...optional,
    listings: [{ validFrom: 0 }],
  });
}

/** 现货驱动（核心 `VenueDriver` 的同形副本；只有 bars）。 */
export interface BinanceSpotLakeDriverLike {
  readonly id: 'binance';
  readonly marketTypes: readonly ['spot'];
  readonly kinds: readonly ['trade'];
  readonly bars: BarSource;
  /** 现货的 24h 报价成交量；`rank` 选择器按它排序。 */
  readonly volumeOf?: VolumeOf;
}

/**
 * 造现货湖驱动。
 * @param http - 出站面（注入而不是直接用 fetch）。
 * @param now - 时钟；用来丢掉还没收线的 K 线。
 */
export function createBinanceSpotLakeDriver(
  http: FetchJson,
  now: () => number = Date.now,
): BinanceSpotLakeDriverLike {
  const bars: BarSource = {
    id: 'binance',
    marketTypes: ['spot'],
    kinds: ['trade'],
    calendar: TWENTY_FOUR_SEVEN_CALENDAR,
    limits: {
      // 官方硬限制 6000 weight/min（Binance API FAQ / exchangeInfo），现货 klines
      // 在 limit ≤ 1000 时固定 weight 2。取 1200（约 20%）给并发的目录/行情留余量。
      weightPerMinute: 1200,
      cost: () => 2,
    },
    async listInstruments(): Promise<readonly InstrumentFile[]> {
      const response = await http(`${SPOT_DATA_BASE}/api/v3/exchangeInfo`);
      assertHttpOk(response);
      const body = softRecord(response.body);
      const symbols = Array.isArray(body?.['symbols']) ? body['symbols'] : [];
      const out: InstrumentFile[] = [];
      for (const item of symbols) {
        const file = fromSpotExchangeInfo(item);
        if (file !== undefined) out.push(file);
      }
      return out;
    },
    async fetchBars(request: BarRequest): Promise<BarPage> {
      if (request.kind !== 'trade') throw new TypeError('binance-spot: 只支持 trade');
      const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(request.limit)));
      const response = await http(
        spotKlinesUrl(request.symbol, request.tf, request.from, request.to, limit),
      );
      assertHttpOk(response);
      const rows = Array.isArray(response.body) ? response.body : [];
      const tfMs = timeframeMs(request.tf);
      const clock = now();
      const records: Bar[] = [];
      for (const row of rows) {
        if (!Array.isArray(row)) continue;
        const value = toBar(row);
        if (value === undefined) continue;
        if (value.eventTime + tfMs > clock) continue;
        if (value.eventTime < request.from || value.eventTime > request.to) continue;
        records.push(value);
      }
      const last = records.at(-1);
      return {
        records,
        ...(last === undefined ? {} : { nextFrom: last.eventTime + tfMs }),
      };
    },
    /*
     * 批量下载路径：只由调度器对「跨度足够长的非 reader 窗口」调用。历史整月走
     * 官方归档，归档发布前的起点与当月回退 REST；归档失败时整段回退 REST。
     */
    async fetchBulk(request: BarRequest): Promise<BarPage | undefined> {
      if (request.kind !== 'trade') throw new TypeError('binance-spot: 只支持 trade');
      const tfMs = timeframeMs(request.tf);
      const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(request.limit)));
      // 一页 REST 就能盖住的窗口不走归档：多下十几个 ZIP 反而更慢。
      if (request.to - request.from <= limit * tfMs) return undefined;
      const clock = now();
      const archiveEnd = utcMonthStart(clock) - 1;
      const archiveFrom = Math.max(request.from, ARCHIVE_START);
      const archiveTo = Math.min(request.to, archiveEnd);
      const segments: Array<{ from: number; to: number }> = [];
      if (request.from < ARCHIVE_START) {
        segments.push({ from: request.from, to: Math.min(request.to, ARCHIVE_START - 1) });
      }
      if (request.to > archiveEnd) {
        segments.push({ from: Math.max(request.from, Math.max(ARCHIVE_START, archiveEnd + 1)), to: request.to });
      }
      const records: Bar[] = [];
      if (archiveFrom <= archiveTo) {
        try {
          const rows = await fetchArchiveKlines(http, {
            market: 'spot', symbol: request.symbol, tf: request.tf, from: archiveFrom, to: archiveTo, clock,
          });
          records.push(...rows);
          /*
           * 整月归档不是每月 1 号就发布：上个月的 ZIP 常常还没生成。归档没盖到
           * archiveTo 时，剩下的尾巴交给 REST，否则那几个月的覆盖会永远缺着。
           */
          const covered = rows.at(-1)?.eventTime;
          const tail = covered === undefined ? archiveFrom : covered + tfMs;
          if (tail <= archiveTo) segments.push({ from: tail, to: archiveTo });
        } catch {
          segments.push({ from: archiveFrom, to: archiveTo });
        }
      }
      for (const segment of segments) {
        if (segment.from > segment.to) continue;
        const response = await http(
          spotKlinesUrl(request.symbol, request.tf, segment.from, segment.to, limit),
        );
        assertHttpOk(response);
        const rows = Array.isArray(response.body) ? response.body : [];
        for (const row of rows) {
          if (!Array.isArray(row)) continue;
          const value = toBar(row);
          if (value === undefined) continue;
          if (value.eventTime + tfMs > clock) continue;
          if (value.eventTime < request.from || value.eventTime > request.to) continue;
          records.push(value);
        }
      }
      const byTime = new Map<number, Bar>();
      for (const value of records) byTime.set(value.eventTime, value);
      const sorted = [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime).slice(0, MAX_BULK_BARS);
      const last = sorted.at(-1);
      return {
        records: sorted,
        ...(last === undefined ? {} : { nextFrom: last.eventTime + tfMs }),
      };
    },
    classifyError: classifyBinanceError,
  };

  return {
    id: 'binance',
    marketTypes: ['spot'],
    kinds: ['trade'],
    bars,
    volumeOf: createVolumeLookup(http, `${SPOT_DATA_BASE}/api/v3/ticker/24hr`, now),
  };
}
