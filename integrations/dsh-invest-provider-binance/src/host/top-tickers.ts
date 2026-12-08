// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页加密「涨幅 / 成交额」两榜：一次 `ticker/24hr` 全量快照，过滤 USDT 现货对。
 *
 * 上游给的是交易对（`BTCUSDT`），首页的榜按币种排（`BTC`）；同一个币种只留一行。
 * 这里没有市值，所以只供涨幅与成交额两榜，不供市值榜。
 *
 * @module dsh-invest-provider-binance/host/top-tickers
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import { SPOT_DATA_BASE } from '../shared/descriptor.ts';

/** dataset id。 */
export const BINANCE_TOP_TICKERS_DATASET = 'binance:top-tickers';

/** 首页加密榜的一行（与 CoinGecko 的 `TopCoinRow` 同形，除市值外全有）。 */
export interface TopTickerRow {
  readonly id: string;
  readonly symbol: string;
  readonly name: string;
  readonly rank: number;
  readonly price: number;
  readonly changePct24h: number;
  readonly volume24h?: number;
}

/** 载荷。 */
export interface TopTickersPayload {
  readonly rows: readonly TopTickerRow[];
}

/** 排序口径。 */
type TopSort = 'gainers' | 'volume';

/** 行数上限。 */
const MAX_LIMIT = 100;

/** 缺省行数。 */
const DEFAULT_LIMIT = 50;

/** 造一个带 code 的失败（核心按 `code` 分类）。 */
function failure(code: 'bad-args' | 'rate-limited' | 'upstream-error', message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** 数字或数字字符串。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 全量 ticker 数组 → 按币种去重的行。
 * @param payload - 上游数组。
 * @returns 只含 `*USDT` 现货对；同一币种取第一行。
 */
export function topTickersOf(payload: readonly unknown[]): TopTickerRow[] {
  const byBase = new Map<string, { price: number; changePct24h: number; volume24h?: number }>();
  for (const raw of payload) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const symbol = typeof row['symbol'] === 'string' ? row['symbol'].trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{2,15}USDT$/u.test(symbol)) continue;
    const base = symbol.slice(0, -'USDT'.length);
    if (byBase.has(base)) continue;
    const price = numberOf(row['lastPrice']);
    const changePct24h = numberOf(row['priceChangePercent']);
    if (price === undefined || changePct24h === undefined) continue;
    const volume24h = numberOf(row['quoteVolume']);
    byBase.set(base, { price, changePct24h, ...(volume24h === undefined ? {} : { volume24h }) });
  }
  return [...byBase.entries()].map(([base, one]) => ({
    id: base,
    symbol: base,
    name: base,
    rank: 0,
    price: one.price,
    changePct24h: one.changePct24h,
    ...(one.volume24h === undefined ? {} : { volume24h: one.volume24h }),
  }));
}

/**
 * 造首页加密两榜的 dataset。
 * @param options - 源站（测试注入）。
 * @returns dataset。
 */
export function createTopTickersDataset(
  options: { readonly origin?: string } = {},
): DatasetProvider {
  const origin = options.origin ?? SPOT_DATA_BASE;
  return {
    id: BINANCE_TOP_TICKERS_DATASET,
    title: { zh: 'Binance 24h 榜', en: 'Binance 24h movers' },
    description: {
      zh: 'USDT 现货对的 24h 涨幅 / 成交额排行（按币种去重，没有市值）',
      en: '24h gainers and turnover for USDT spot pairs, deduped by coin (no market cap)',
    },
    minIntervalMs: 30_000,
    cacheTtlMs: 30_000,
    classifyError(error) {
      return (error as { code?: unknown }).code === 'rate-limited' ? 'rate-limited' : undefined;
    },
    params: {
      limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `行数，缺省 ${String(DEFAULT_LIMIT)}` },
      sort: { type: 'string', enum: ['gainers', 'volume'], description: 'gainers / volume，缺省 gainers' },
    },
    async read(ctx: DatasetReadContext): Promise<TopTickersPayload> {
      const rawLimit = ctx.params['limit'];
      const limit = typeof rawLimit === 'number' && Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= MAX_LIMIT
        ? rawLimit
        : DEFAULT_LIMIT;
      const rawSort = ctx.params['sort'];
      if (rawSort !== undefined && rawSort !== 'gainers' && rawSort !== 'volume') {
        throw failure('bad-args', 'sort 只能是 gainers / volume');
      }
      const sort: TopSort = rawSort === 'volume' ? 'volume' : 'gainers';
      let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
      try {
        response = await ctx.port.fetchJson(`${origin}/api/v3/ticker/24hr`);
      } catch (error) {
        throw failure('upstream-error', `Binance 24h ticker 请求失败：${error instanceof Error ? error.message : String(error)}`);
      }
      if (response.status === 429) throw failure('rate-limited', 'Binance 24h ticker 被限速（HTTP 429）。');
      if (response.status < 200 || response.status >= 300) {
        throw failure('upstream-error', `Binance 24h ticker 返回 HTTP ${String(response.status)}。`);
      }
      if (!Array.isArray(response.body)) {
        throw failure('upstream-error', 'Binance 24h ticker 返回的不是数组。');
      }
      const sorted = topTickersOf(response.body)
        .sort((left, right) => (sort === 'volume'
          ? (right.volume24h ?? 0) - (left.volume24h ?? 0)
          : right.changePct24h - left.changePct24h))
        .slice(0, limit)
        .map((row, index) => ({ ...row, rank: index + 1 }));
      return { rows: sorted };
    },
  };
}
