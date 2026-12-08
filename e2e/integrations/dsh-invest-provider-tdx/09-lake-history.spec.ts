// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * TDX venue 的真实落地：从官网逐日盘后包拼出单标日线，走湖下载与结算。
 *
 * tdx 没有执行面，管理页里没有它的执行器行，所以从 HTTP 入口建 Intent（与
 * `download.create` 同一个路由）；其余读接口与页面故事共用。
 *
 * @module e2e/integrations/dsh-invest-provider-tdx/09-lake-history
 */

import { test, expect } from '@playwright/test';
import {
  dayAgo,
  expectIntentDone,
  expectSeriesComplete,
  expectSeriesData,
  intentSeries,
  lakePost,
  waitForMarket,
  waitIntentsSettled,
} from '../../packages/download/helpers.ts';

test('tdx:stock 600519 最近两周的日线全部下完', async ({ page }) => {
  test.setTimeout(900_000);
  const market = await waitForMarket(page, 'tdx:stock');

  const created = await lakePost(page, '/dsh-invest/lake/downloads/static', {
    venue: 'tdx',
    marketType: 'stock',
    from: Date.parse(`${dayAgo(14)}T00:00:00Z`),
    to: Date.parse(`${dayAgo(1)}T00:00:00Z`),
    kinds: ['trade'],
    tfs: ['1d'],
    selector: { kind: 'list', symbols: ['600519'] },
    requestId: 'tdx-e2e-recent-days',
  });
  const id = String((created['intent'] as Record<string, unknown>)['id']);

  const settled = await waitIntentsSettled(page, [id], 600_000);
  const done = settled.get(id)!;
  expectIntentDone(done);

  const rows = await intentSeries(page, id);
  expectSeriesComplete(rows, 1, 1);
  const window = {
    from: done.target.from,
    ...(done.target.to === undefined ? {} : { to: done.target.to }),
  };
  for (const row of rows) await expectSeriesData('tdx:stock', row, window, market);

  expect(rows[0]!.tailRows).toBeGreaterThanOrEqual(7);
  expect(rows[0]!.firstTs).toBeGreaterThanOrEqual(done.target.from - 7 * 86_400_000);
});
