// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Binance USDⓈ-M 资金费驱动。
 *
 * 资金费不是 bar：结算时刻 + 费率是两列独立的数据，装不进 `Bar`。所以它是
 * `VenueDriver.funding`，与 bar 驱动同一个 `(venue, marketType)` 所有者。
 *
 * 核心的 `FundingSource` / `FundingRecord` 还没进公开类型面，这里用结构类型描述
 * 自己的返回值；等它们公开后换成 `import type` 不会有行为差异。
 *
 * @module dsh-invest-provider-binance/host/binance-usdm-funding
 */

import type { FetchJson, VenueErrorKind } from 'dsh-invest';
import { assertHttpOk, classifyBinanceError } from './binance-usdm.ts';
import { LINEAR_MARKET } from '../shared/market.ts';

const BASE = 'https://fapi.binance.com';
/** fapi `/fapi/v1/fundingRate` 的硬上限。 */
const MAX_LIMIT = 1000;

/** funding 序列的逻辑键（核心 `FundingSeriesKey` 的同形副本）。 */
export interface FundingSeriesKeyLike {
  readonly venue: string;
  readonly marketType: string;
  readonly symbol: string;
}

/** 一次取数请求（核心 `FundingPage` 请求侧的同形副本）。 */
export interface FundingRequestLike {
  readonly key: FundingSeriesKeyLike;
  readonly from: number;
  readonly to: number;
  readonly limit: number;
}

/** 一条资金费记录（核心 `FundingRecord` 的同形副本）。 */
export interface FundingRecordLike {
  readonly eventTime: number;
  readonly fundingRate: number;
  readonly markPrice?: number;
}

/** 一页资金费。 */
export interface FundingPageLike {
  readonly records: readonly FundingRecordLike[];
  readonly nextFrom?: number;
}

/** 资金费驱动（核心 `FundingSource` 的同形副本）。 */
export interface FundingSourceLike {
  readonly id: string;
  readonly marketTypes: readonly string[];
  fetchFunding(request: FundingRequestLike): Promise<FundingPageLike>;
  classifyError(error: unknown): VenueErrorKind;
}

/** funding 翻页 URL。 */
export function fundingUrl(symbol: string, from: number, to: number, limit: number): string {
  const capped = Math.max(1, Math.min(MAX_LIMIT, Math.floor(limit)));
  const params = new URLSearchParams({
    symbol,
    startTime: String(Math.floor(from)),
    endTime: String(Math.floor(to)),
    limit: String(capped),
  });
  return `${BASE}/fapi/v1/fundingRate?${params.toString()}`;
}

/**
 * 上游的数字字段。
 *
 * `fundingRate` / `markPrice` 是字符串，`fundingTime` 是数字，两种都收；但 `null`
 * 不能当 0 —— `Number(null) === 0` 会把一条坏记录变成一笔 0 费率结算。
 */
function numberField(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * 一条上游记录 → `FundingRecord`；坏行返回 `undefined`。
 *
 * `markPrice` 坏掉只丢这个字段，不丢整条：一次结算真实发生了，丢记录会漏掉一笔
 * 资金费，缺 mark 回放时还有帧 mark 兜底。
 */
export function toFundingRecord(raw: unknown): FundingRecordLike | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const eventTime = numberField(record['fundingTime']);
  const fundingRate = numberField(record['fundingRate']);
  if (eventTime === undefined || eventTime <= 0) return undefined;
  if (fundingRate === undefined) return undefined;
  const markPrice = numberField(record['markPrice']);
  return {
    eventTime: Math.floor(eventTime),
    fundingRate,
    ...(markPrice === undefined ? {} : { markPrice }),
  };
}

/**
 * 造资金费驱动。
 * @param http - 出站面（注入而不是直接用 fetch）。
 * @param now - 时钟；只用来挡住「结算时刻还没到」的异常记录。
 */
export function createBinanceUsdmFunding(
  http: FetchJson,
  now: () => number = Date.now,
): FundingSourceLike {
  return {
    id: 'binance',
    marketTypes: [LINEAR_MARKET],
    async fetchFunding(request: FundingRequestLike): Promise<FundingPageLike> {
      const capped = Math.max(1, Math.min(MAX_LIMIT, Math.floor(request.limit)));
      const response = await http(fundingUrl(request.key.symbol, request.from, request.to, request.limit));
      assertHttpOk(response);
      const rows = Array.isArray(response.body) ? response.body : [];
      const clock = now();
      const records: FundingRecordLike[] = [];
      for (const row of rows) {
        const record = toFundingRecord(row);
        if (record === undefined) continue;
        // 未来的结算还没发生；放进来会让 coverage 越过 now，回放凭空多一笔。
        if (record.eventTime > clock) continue;
        records.push(record);
      }
      const last = records.at(-1);
      // 满页才继续：不满页说明上游已经把区间给完了。判据用原始行数，坏行不该让
      // 翻页提前停住 —— 否则一页里混进坏行就漏掉后面的结算。
      const full = rows.length >= capped;
      return {
        records,
        ...(full && last !== undefined ? { nextFrom: last.eventTime + 1 } : {}),
      };
    },
    classifyError: classifyBinanceError,
  };
}
