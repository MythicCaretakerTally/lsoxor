// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 湖驱动：把逐日盘后包拼成单只股票的日线。
 *
 * 一个 480 天窗口约 320 个交易日，正好一页；全市场四年的包合计约 3 GB，
 * 由 {@link TdxDays} 的磁盘缓存保证同一天只下载一次。
 *
 * @module dsh-invest-provider-tdx/host/lake
 */

import type {
  BarRequest,
  BarSource,
  BarPage,
  EgressPort,
  InstrumentFile,
  VenueErrorKind,
} from 'dsh-invest';
import { equityOf, isEquityRow, LAKE_CALENDAR, TDX_FIRST_TS, TDX_MARKET, TDX_MAX_WINDOW_MS, TDX_VENUE } from '../shared/venue.ts';
import type { TdxDays } from './days.ts';
import { barsBetween } from './facets.ts';
import { TdxError } from './parse.ts';

/** 一个湖驱动。 */
export interface TdxLakeDriver extends BarSource {
  readonly timeframes: readonly ['1d'];
}

/**
 * 造 TDX 湖驱动。
 *
 * @param port - 出站面（目录与历史都从逐日包读）。
 * @param days - 逐日包缓存。
 * @returns 只含日线的 `BarSource`。
 */
export function createTdxLakeDriver(port: EgressPort, days: TdxDays): TdxLakeDriver {
  return {
    id: TDX_VENUE,
    marketTypes: [TDX_MARKET],
    kinds: ['trade'],
    timeframes: ['1d'],
    calendar: LAKE_CALENDAR,
    /*
     * 盘后包是静态文件，一次窗口最多读 480 天；不按请求次数限速，下载节奏交给
     * 包缓存（同一天单飞）与 4 路并发。窗口上限 480 天≈320 个交易日，正好一页。
     */
    limits: { weightPerMinute: 60, cost: () => 1, maxWindowMs: TDX_MAX_WINDOW_MS },
    emptyIsVerified: true,
    startsAtFirstBar: true,

    async listInstruments(): Promise<readonly InstrumentFile[]> {
      const { rows } = await days.latestRows(port);
      return rows
        .filter((row) => isEquityRow(row))
        .map((row) => ({
          schemaVersion: 1 as const,
          venue: TDX_VENUE,
          marketType: TDX_MARKET,
          symbol: row.code,
          status: 'TRADING',
          name: row.name,
          tickSize: 0.01,
          listings: [{ validFrom: TDX_FIRST_TS }],
        }));
    },

    async fetchBars(request: BarRequest): Promise<BarPage> {
      if (request.kind !== 'trade') {
        throw new TypeError(`tdx: 湖驱动只支持 trade，收到 ${request.kind}`);
      }
      if (request.tf !== '1d') {
        throw new TypeError(`tdx: 湖驱动只支持日线（1d），${request.tf} 没有逐日包。`);
      }
      if (equityOf(request.symbol) === undefined) {
        throw new TypeError(`tdx: ${request.symbol} 不是 A 股股票代码。`);
      }
      const records = await barsBetween(
        days,
        port,
        request.symbol,
        request.from,
        request.to,
        request.limit,
        Number.POSITIVE_INFINITY,
      );
      const last = records.at(-1);
      return {
        records,
        ...(last === undefined ? {} : { nextFrom: last.eventTime + 86_400_000 }),
      };
    },

    classifyError(error: unknown): VenueErrorKind {
      if (error instanceof TdxError) {
        if (error.code === 'rate-limited') return { kind: 'rate-limit', retryAfterMs: 60_000 };
        if (error.code === 'not-covered' || error.code === 'bad-args') return { kind: 'fatal' };
        return { kind: 'transient' };
      }
      return { kind: 'transient' };
    },
  };
}
