// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 涨跌家数：按最近交易日全市场的 `pct_chg` 计数。
 *
 * @module tests/breadth
 */

import { describe, expect, it } from 'vitest';
import type { DatasetReadContext } from 'dsh-invest';
import { createTushareClient } from '../src/host/http.ts';
import { createBreadthDataset } from '../src/host/breadth.ts';
import { okEnvelope, routedPort } from './helpers.ts';

/** 读一次。 */
async function read(params: Record<string, unknown>, port: ReturnType<typeof routedPort>): Promise<unknown> {
  const dataset = createBreadthDataset({
    client: createTushareClient({}),
    environment: () => ({ TUSHARE_TOKEN: 'test-token-not-real' }),
    now: () => Date.UTC(2026, 9, 22, 4),
  });
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return await dataset.read(ctx);
}

describe('tushare:market-breadth', () => {
  it('按 pct_chg 数涨跌平，缺失的行不计入', async () => {
    const port = routedPort({
      daily: okEnvelope(['ts_code', 'pct_chg'], [
        ['600519.SH', 2.1],
        ['000001.SZ', 0.4],
        ['300750.SZ', -1.3],
        ['600000.SH', 0],
        ['601398.SH', null],
      ]),
    });
    expect(await read({}, port)).toEqual({ rising: 2, falling: 1, flat: 1 });
  });
});
