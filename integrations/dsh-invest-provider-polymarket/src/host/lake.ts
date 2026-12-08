// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Polymarket 的行情湖驱动：事件合约的**概率**序列。
 *
 * 目录与历史都复用现有切面：`listInstruments` 走 catalog（它已经跑过 resolver），
 * `fetchBars` 走 history（它已经把 CLOB 的价格点折成 OHLC）。湖只声明核心湖
 * 认识的周期（`1h` / `4h` / `1d`），并把它们映射到历史面的 Vela 写法
 * （`1h` / `4h` / `1d`）—— 两套周期名不是一个命名空间，不能直接透传。
 *
 * 湖里的 symbol 统一转成**大写**：模拟盘取证时核心会按结构化身份生成大小写候选
 * （`paperLakeSymbolsOf`），小写 hex ticker 也能命中。取价时再转回小写去问 CLOB；
 * ticker 本身只含十六进制与点号，大小写转换是无损的。
 *
 * @module dsh-invest-provider-polymarket/host/lake
 */

import type { BarSource, BarRequest, EgressPort, InstrumentFile, Timeframe } from 'dsh-invest';
import { MARKET_KEY, VENUE_ID } from '../shared/descriptor.ts';
import { TWENTY_FOUR_SEVEN_CALENDAR } from '../shared/calendar.ts';
import { createPolymarketCatalog, type CatalogOptions } from './catalog.ts';
import { createPolymarketHistory, type HistoryOptions } from './history.ts';
import { PolymarketError } from './errors.ts';

/** 湖能声明的周期（核心 `Timeframe` 的子集）。 */
export const LAKE_TIMEFRAMES: readonly Timeframe[] = ['1h', '4h', '1d'];

/** 湖周期 → 历史面的 Vela 写法。 */
const HISTORY_TIMEFRAME: Readonly<Record<string, string>> = {
  '1h': '1h',
  '4h': '4h',
  '1d': '1d',
};

/** 周期毫秒数；`nextFrom` 与未收线裁剪用它。 */
const TF_MS: Readonly<Record<string, number>> = {
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

/** 造驱动的入参。 */
export interface PolymarketDriverOptions {
  readonly catalog?: CatalogOptions;
  readonly history?: HistoryOptions;
}

/**
 * 造 Polymarket 的湖驱动。
 * @param port - 宿主出站面（目录/历史共用）。
 * @param options - origin/页数/时钟等可注入面。
 * @returns `BarSource` + 周期表。
 */
export function createPolymarketDriver(
  port: EgressPort,
  options: PolymarketDriverOptions = {},
): BarSource & { readonly timeframes: readonly Timeframe[] } {
  const catalog = createPolymarketCatalog(options.catalog);
  const history = createPolymarketHistory(options.history);
  return {
    id: VENUE_ID,
    marketTypes: [MARKET_KEY],
    kinds: ['trade'],
    calendar: TWENTY_FOUR_SEVEN_CALENDAR,
    timeframes: LAKE_TIMEFRAMES,
    // 事件合约没有成交的时段就是没有数据；空页是事实，不是缺口。
    emptyIsVerified: true,
    // CLOB 有 Cloudflare IP 层限流（docs.polymarket.com/api-reference/rate-limits）；
    // 历史走 gamma，30/min 远低于文档额度，留足给实时推送。
    limits: { weightPerMinute: 30, cost: () => 1 },
    async listInstruments(): Promise<readonly InstrumentFile[]> {
      const rows = await catalog.list(MARKET_KEY, port);
      return rows.map((row) => ({
        schemaVersion: 1,
        venue: VENUE_ID,
        marketType: MARKET_KEY,
        symbol: row.ticker.toUpperCase(),
        ...(row.description === undefined ? {} : { name: row.description }),
        status: 'active',
        ...(row.mintick === undefined ? {} : { tickSize: row.mintick }),
        listings: [{ validFrom: 0 }],
      }));
    },
    async fetchBars(request: BarRequest) {
      const timeframe = HISTORY_TIMEFRAME[request.tf];
      if (request.kind !== 'trade' || timeframe === undefined) {
        throw new TypeError(`polymarket: 湖不提供 ${request.tf} 的 ${request.kind}`);
      }
      const page = await history.fetch(
        {
          series: {
            venue: VENUE_ID,
            family: 'prediction',
            symbol: request.symbol.toLowerCase(),
            timeframe: timeframe as never,
          },
          from: request.from,
          to: request.to,
          limit: request.limit,
        },
        port,
      );
      const tfMs = TF_MS[request.tf] ?? 0;
      const closedAt = Date.now();
      const records = page.bars.filter((bar) => bar.eventTime >= request.from
        && bar.eventTime <= request.to
        && bar.eventTime + tfMs <= closedAt);
      const last = records.at(-1);
      return { records, ...(last === undefined ? {} : { nextFrom: last.eventTime + tfMs }) };
    },
    classifyError(error) {
      if (error instanceof PolymarketError) {
        if (error.code === 'rate-limited') return { kind: 'rate-limit', retryAfterMs: 60_000 };
        if (error.code === 'upstream-error') return { kind: 'transient' };
      }
      return { kind: 'fatal' };
    },
  };
}
