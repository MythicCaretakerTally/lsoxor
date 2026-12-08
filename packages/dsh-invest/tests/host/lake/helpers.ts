/**
 * 湖测试的共享替身：造驱动形状，以及每个用例一个临时湖根。
 *
 * 测试用驱动一律走这里，避免每个 spec 各写一份 `BarSource` 字面量 ——
 * 契约一改就要改十几处。
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BarSource, FundingSeriesKey, FundingSource } from '../../../src/host/lake/venues/types.ts';
import { bar } from '../../../src/host/lake/types.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

/** 一个 bar-only 驱动：取数返回一根固定 bar，名录为空。 */
export function fakeBars(id: string, marketTypes: readonly string[]): BarSource {
  return {
    id,
    marketTypes,
    kinds: ['trade'],
    calendar: ALWAYS_OPEN_CALENDAR,
    limits: { weightPerMinute: 100, cost: () => 1 },
    listInstruments: async () => [],
    fetchBars: async () => ({ records: [bar(1, 1, 1, 1, 1)] }),
    classifyError: () => ({ kind: 'fatal' }),
  };
}

/** 一个 funding 驱动：只覆盖形状，取数返回空页。 */
export function fakeFunding(id: string, marketTypes: readonly string[]): FundingSource {
  return {
    id,
    marketTypes,
    fetchFunding: async () => ({ records: [] }),
    classifyError: () => ({ kind: 'fatal' }),
  };
}

const tempRoots: string[] = [];

/**
 * 一个临时湖根（`mkdtemp`）。
 *
 * 删除不在 `tempLake` 里做：调用点通常直接把它传给被测函数，没有 try/finally 的机会。
 * 用例的 `afterEach` 挂 {@link cleanupTempLakes} 即可。
 */
export async function tempLake(prefix = 'lake-test-'): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

/** 删掉本进程里所有 `tempLake` 造出的根；重复调用安全。 */
export async function cleanupTempLakes(): Promise<void> {
  const roots = tempRoots.splice(0);
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
}

/** funding 用例的固定键；与盘上路径无关，只决定目录名。 */
export const fundingKey: FundingSeriesKey = { venue: 'binance', marketType: 'usdm', symbol: 'BTCUSDT' };
