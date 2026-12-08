// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Binance USDT-M 永续驱动。
 *
 * 只做四件事：拼 URL、把 12 列 K 线翻成 `Bar`、把 `exchangeInfo` 翻成 `InstrumentFile`、
 * 把 HTTP 错误翻成三分类。核心不知道这些字段名。
 *
 * @module dsh-invest/host/lake/venues/binance-usdm
 */

import type { BarPage, BarRequest, BarSource, DataKind, FetchJson, VenueErrorKind } from 'dsh-invest';
import { bar, instrumentFileOf, timeframeMs, type Bar, type Timeframe } from './lake-types.ts';
import { TWENTY_FOUR_SEVEN_CALENDAR } from '../shared/calendar.ts';
import { COINM_BASE } from '../shared/descriptor.ts';
import { createVolumeLookup, type VolumeOf } from './binance-tickers.ts';
import { INVERSE_MARKET, LINEAR_MARKET } from '../shared/market.ts';
import { fetchArchiveKlines, utcMonthStart, type ArchiveMarket } from './binance-archive.ts';

const BASE = 'https://fapi.binance.com';
const MAX_LIMIT = 1500;
/** 合约归档的起点：USDⓈ-M 2020-01，COIN-M 2020-08。 */
const UM_ARCHIVE_START = Date.UTC(2020, 0, 1);
const CM_ARCHIVE_START = Date.UTC(2020, 7, 1);
/** 一次 bulk 最多交回多少根；1m 全史按段交给后续拍。 */
const MAX_BULK_BARS = 50_000;

/** K 线 URL。 */
export function klinesUrl(symbol: string, tf: Timeframe, startTime: number, limit: number, base = BASE, prefix = 'fapi'): string {
  const capped = Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)));
  return `${base}/${prefix}/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${tf}&startTime=${Math.floor(startTime)}&limit=${capped}`;
}

/**
 * 12 列 K 线 → `Bar`；列数或数值不对返回 `undefined`。
 *
 * 两种市场的**列含义不同**：USDⓈ-M 的第 6 列是基础币量、第 8 列是计价成交额；
 * COIN-M 的第 6 列是**张数**、第 8 列是**币量**（USD 成交额上游不给）。所以
 * coinm 的量取第 8 列、成交额省略 —— 把张数或币量当成交额会让同一个字段在
 * 两个市场里意思不同。
 * @param row - 上游 12 列数组。
 * @param marketType - 这个驱动服务的市场。
 * @returns 湖的 `Bar`；形状不对时 undefined。
 */
export function toBar(row: readonly unknown[], marketType: DerivativeMarket = LINEAR_MARKET): Bar | undefined {
  if (row.length !== 12) return undefined;
  const nums = row.map((value) => Number(value));
  if (nums.some((value, index) => index !== 6 && !Number.isFinite(value))) return undefined;
  const [eventTime, open, high, low, close, volume, , quoteVolume] = nums as [
    number, number, number, number, number, number, number, number, number, number, number, number,
  ];
  return marketType === INVERSE_MARKET
    ? bar(eventTime, open, high, low, close, quoteVolume)
    : bar(eventTime, open, high, low, close, volume, quoteVolume);
}

/** `exchangeInfo.symbols[]` 的一条 → `InstrumentFile`；usdm 以 USDT 计价，coinm 以 USD 计价。 */
export function fromExchangeInfo(item: unknown, marketType: DerivativeMarket = LINEAR_MARKET): ReturnType<typeof instrumentFileOf> {
  if (typeof item !== 'object' || item === null) return undefined;
  const record = item as Record<string, unknown>;
  const expectedQuote = marketType === INVERSE_MARKET ? 'USD' : 'USDT';
  // 股票/ETF/商品永续是 `TRADIFI_PERPETUAL`，与加密永续共用同一个 fapi K 线端点。
  const contractType = record['contractType'];
  const perpetual = contractType === 'PERPETUAL' || contractType === 'TRADIFI_PERPETUAL';
  if (!perpetual || record['quoteAsset'] !== expectedQuote) return undefined;
  const number = (name: string): number | undefined => {
    const value = Number(record[name]);
    return Number.isFinite(value) ? value : undefined;
  };
  const symbol = record['symbol'];
  if (typeof symbol !== 'string' || symbol === '') return undefined;
  const listedAt = number('onboardDate');
  // COIN-M 的 exchangeInfo 没有 `status`，交易状态在 `contractStatus`；不认这个字段
  // 会让整个 inverse-btc 目录都变成 UNKNOWN，被「只列可交易标的」的读路径滤空。
  const status = typeof record['status'] === 'string'
    ? record['status']
    : (typeof record['contractStatus'] === 'string' ? record['contractStatus'] : 'UNKNOWN');
  return instrumentFileOf({
    schemaVersion: 1,
    venue: 'binance',
    marketType,
    symbol,
    status,
    ...(number('tickSize') === undefined ? {} : { tickSize: number('tickSize') }),
    ...(number('stepSize') === undefined ? {} : { stepSize: number('stepSize') }),
    ...(number('minQty') === undefined ? {} : { minQty: number('minQty') }),
    ...(number('minNotional') === undefined ? {} : { minNotional: number('minNotional') }),
    ...(number('pricePrecision') === undefined ? {} : { pricePrecision: number('pricePrecision') }),
    ...(number('quantityPrecision') === undefined ? {} : { quantityPrecision: number('quantityPrecision') }),
    // 反向合约每张多少 USD；线性永续没有这个字段。
    ...(marketType === INVERSE_MARKET && number('contractSize') !== undefined ? { contractSize: number('contractSize') } : {}),
    ...(listedAt === undefined ? {} : { listedAt }),
    listings: [{ validFrom: listedAt ?? 0 }],
  });
}

/** HTTP 错误 → 三分类。 */
export function classifyBinanceError(error: unknown): VenueErrorKind {
  const status = typeof error === 'object' && error !== null ? (error as { status?: unknown }).status : undefined;
  if (status === 429 || status === 418) return { kind: 'rate-limit', retryAfterMs: 60_000 };
  if (typeof status === 'number' && status >= 500) return { kind: 'transient' };
  if (error instanceof Error && /超时|timeout|ECONN|ENOTFOUND/i.test(error.message)) return { kind: 'transient' };
  return { kind: 'fatal' };
}

/**
 * 非 2xx → 抛带 `status` 的错误。
 *
 * `FetchJson` 不因状态码抛错；不在这里挡，429/5xx 会被当成「上游这一页没数据」
 * 折成空页 —— `classifyBinanceError` 就永远收不到它们，限流与瞬时故障都会被
 * 误判成「区间已经取完」。
 */
export function assertHttpOk(response: { readonly status: number }): void {
  if (response.status < 200 || response.status >= 300) {
    throw Object.assign(new Error(`binance: HTTP ${response.status}`), { status: response.status });
  }
}

/** weight 成本。 */
function costOf(limit: number): number {
  if (limit <= 100) return 1;
  if (limit <= 500) return 2;
  if (limit <= 1000) return 5;
  return 10;
}

/** 合约的成交量查询（usdm：fapi；coinm：dapi）。 */
export function createBinanceDerivativeVolumeLookup(
  http: FetchJson,
  kind: 'futures' | 'coinm',
  now: () => number = Date.now,
): VolumeOf {
  const base = kind === 'coinm' ? COINM_BASE : BASE;
  const prefix = kind === 'coinm' ? 'dapi' : 'fapi';
  return createVolumeLookup(http, `${base}/${prefix}/v1/ticker/24hr`, now);
}

/** 造驱动。 */
export function createBinanceUsdmDriver(
  http: FetchJson,
  now: () => number = Date.now,
): BarSource & { readonly volumeOf: (symbol: string) => Promise<number | undefined> } {
  return createBinanceDerivativeDriver(http, now, {
    base: BASE, prefix: 'fapi', marketType: LINEAR_MARKET,
    archiveMarket: 'um', archiveStart: UM_ARCHIVE_START,
  });
}

/** 衍生品市场：`linear-usdt` 或 `inverse-btc`。 */
export type DerivativeMarket = typeof LINEAR_MARKET | typeof INVERSE_MARKET;

interface DerivativeDriverOptions {
  readonly base: string;
  readonly prefix: string;
  readonly marketType: DerivativeMarket;
  readonly archiveMarket: ArchiveMarket;
  readonly archiveStart: number;
}

function createBinanceDerivativeDriver(
  http: FetchJson,
  now: () => number,
  options: DerivativeDriverOptions,
): BarSource & { readonly volumeOf: (symbol: string) => Promise<number | undefined> } {
  /** 一页 REST K 线；`fetchBars` 与批量路径的兜底段共用。 */
  const restPage = async (request: BarRequest, from: number, to: number): Promise<Bar[]> => {
    const limit = Math.max(1, Math.min(MAX_LIMIT, Math.floor(request.limit)));
    const response = await http(klinesUrl(request.symbol, request.tf, from, limit, options.base, options.prefix));
    assertHttpOk(response);
    const rows = Array.isArray(response.body) ? response.body : [];
    const tfMs = timeframeMs(request.tf);
    const clock = now();
    const records: Bar[] = [];
    for (const row of rows) {
      if (!Array.isArray(row)) continue;
      const value = toBar(row, options.marketType);
      if (value === undefined) continue;
      if (value.eventTime + tfMs > clock) continue;
      if (value.eventTime < request.from || value.eventTime > to) continue;
      records.push(value);
    }
    return records;
  };
  return {
    id: 'binance',
    marketTypes: [options.marketType],
    kinds: ['trade'],
    calendar: TWENTY_FOUR_SEVEN_CALENDAR,
    // 合约官方 2400 weight/min；klines 的 weight 随 limit 变（costOf）。
    limits: { weightPerMinute: 2400, cost: (request: BarRequest) => costOf(request.limit) },
    // `rank` 选择器按 24h 成交额排序；缺了它 futures 只能退回目录顺序。
    volumeOf: createBinanceDerivativeVolumeLookup(http, options.prefix === 'dapi' ? 'coinm' : 'futures', now),
    async listInstruments() {
      const response = await http(`${options.base}/${options.prefix}/v1/exchangeInfo`);
      assertHttpOk(response);
      const body = response.body as { symbols?: unknown } | undefined;
      const symbols = Array.isArray(body?.symbols) ? body!.symbols : [];
      const out = [];
      for (const item of symbols) {
        const file = fromExchangeInfo(item, options.marketType);
        if (file !== undefined) out.push(file);
      }
      return out;
    },
    async fetchBars(request: BarRequest): Promise<BarPage> {
      if (request.kind !== 'trade') throw new TypeError('binance-usdm: 只支持 trade');
      const records = await restPage(request, request.from, request.to);
      const last = records.at(-1);
      return {
        records,
        ...(last === undefined ? {} : { nextFrom: last.eventTime + timeframeMs(request.tf) }),
      };
    },
    /*
     * 批量下载路径：只由调度器对「跨度足够长的非 reader 窗口」调用。历史整月走
     * 官方归档，归档发布前的起点与当月回退 REST；归档失败时整段回退 REST。
     */
    async fetchBulk(request: BarRequest): Promise<BarPage | undefined> {
      if (request.kind !== 'trade') throw new TypeError('binance-usdm: 只支持 trade');
      // 一页 REST 就能盖住的窗口不走归档。
      if (request.to - request.from <= Math.max(1, Math.min(MAX_LIMIT, Math.floor(request.limit))) * timeframeMs(request.tf)) return undefined;
      const clock = now();
      const archiveEnd = utcMonthStart(clock) - 1;
      const archiveFrom = Math.max(request.from, options.archiveStart);
      const archiveTo = Math.min(request.to, archiveEnd);
      const segments: Array<{ from: number; to: number }> = [];
      if (request.from < options.archiveStart) {
        segments.push({ from: request.from, to: Math.min(request.to, options.archiveStart - 1) });
      }
      if (request.to > archiveEnd) {
        segments.push({ from: Math.max(request.from, Math.max(options.archiveStart, archiveEnd + 1)), to: request.to });
      }
      const records: Bar[] = [];
      if (archiveFrom <= archiveTo) {
        try {
          const rows = await fetchArchiveKlines(http, {
            market: options.archiveMarket,
            symbol: request.symbol,
            tf: request.tf,
            from: archiveFrom,
            to: archiveTo,
            clock,
            marketType: options.marketType,
          });
          records.push(...rows);
          // 上个月的归档可能还没发布：没盖到 archiveTo 的尾巴交给 REST。
          const covered = rows.at(-1)?.eventTime;
          const tail = covered === undefined ? archiveFrom : covered + timeframeMs(request.tf);
          if (tail <= archiveTo) segments.push({ from: tail, to: archiveTo });
        } catch {
          segments.push({ from: archiveFrom, to: archiveTo });
        }
      }
      for (const segment of segments) {
        if (segment.from > segment.to) continue;
        records.push(...await restPage(request, segment.from, segment.to));
      }
      const byTime = new Map<number, Bar>();
      for (const value of records) byTime.set(value.eventTime, value);
      const sorted = [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime).slice(0, MAX_BULK_BARS);
      const last = sorted.at(-1);
      return {
        records: sorted,
        ...(last === undefined ? {} : { nextFrom: last.eventTime + timeframeMs(request.tf) }),
      };
    },
    classifyError: classifyBinanceError,
  };
}

export type { DataKind };

/** Binance COIN-M 驱动；路径与 USDT-M 分开，但 K 线列形状相同。 */
export function createBinanceCoinmDriver(
  http: FetchJson,
  now: () => number = Date.now,
): BarSource & { readonly volumeOf: (symbol: string) => Promise<number | undefined> } {
  return createBinanceDerivativeDriver(http, now, {
    base: COINM_BASE, prefix: 'dapi', marketType: INVERSE_MARKET,
    archiveMarket: 'cm', archiveStart: CM_ARCHIVE_START,
  });
}
