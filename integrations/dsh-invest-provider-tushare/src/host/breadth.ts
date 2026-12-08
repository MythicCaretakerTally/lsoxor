/**
 * 涨跌家数：按最近一个交易日全市场的 `pct_chg` 计数。
 *
 * `daily` 一次调用给全市场（约五千行）；只数三档，不把整张表交给界面。
 *
 * @module dsh-invest-provider-tushare/host/breadth
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import type { DatasetOptions } from './datasets.ts';
import { missingTokenError, TushareError } from './errors.ts';
import { createTushareClient } from './http.ts';
import { resolveToken } from './auth.ts';
import { latestTradingRows } from './latest.ts';
import { optionalNumberOf } from './parse.ts';

/** dataset id。 */
export const MARKET_BREADTH_DATASET = 'tushare:market-breadth';

/** 载荷。 */
export interface MarketBreadthPayload {
  readonly rising: number;
  readonly falling: number;
  readonly flat: number;
}

/**
 * 造涨跌家数的 dataset。
 * @param options - 凭据、客户端与时钟。
 * @returns dataset。
 */
export function createBreadthDataset(options: DatasetOptions = {}): DatasetProvider {
  const client = options.client ?? createTushareClient(
    options.origin === undefined ? {} : { origin: options.origin },
  );
  return {
    id: MARKET_BREADTH_DATASET,
    title: { zh: '涨跌家数（TuShare）', en: 'Market breadth (TuShare)' },
    description: {
      zh: '最近一个交易日全市场涨/跌/平家数（需 Token）',
      en: 'Rising / falling / flat counts for the latest trading day (token required)',
    },
    minIntervalMs: 60_000,
    cacheTtlMs: 60_000,
    classifyError(error) {
      if (!(error instanceof TushareError)) return undefined;
      if (error.code === 'unconfigured' || error.code === 'rate-limited' || error.code === 'not-covered') {
        return error.code;
      }
      return undefined;
    },
    async read(ctx: DatasetReadContext): Promise<MarketBreadthPayload> {
      const token = await resolveToken(options);
      if (token === undefined) throw missingTokenError();
      const table = await latestTradingRows(client, ctx.port, {
        api: 'daily',
        token,
        ...(options.now === undefined ? {} : { now: options.now }),
      });
      let rising = 0;
      let falling = 0;
      let flat = 0;
      for (const row of table.rows) {
        const pct = optionalNumberOf(row['pct_chg'], 'daily 的 pct_chg');
        if (pct === undefined) continue;
        if (pct > 0) rising += 1;
        else if (pct < 0) falling += 1;
        else flat += 1;
      }
      return { rising, falling, flat };
    },
  };
}
