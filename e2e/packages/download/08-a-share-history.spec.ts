// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：A 股单标的的十年日线。
 *
 * 这是「全市场近十年」窗口形状的验收：480 天窗口、跨 2016–2026 的休市日历、
 * 上市前的首根对齐。全市场那条不进 CI（5224 只 × 8 个窗口约两天）。
 *
 * @module e2e/packages/download/08-a-share-history
 */

import { expect, test } from '@playwright/test';
import {
  dayAgo,
  expectIntentDone,
  expectSeriesComplete,
  expectSeriesData,
  intentSeries,
  openLedger,
  openManager,
  submitCase,
  waitForMarket,
  waitIntentsSettled,
} from './helpers.ts';

test('000001 从 2016-12-06 到最近的日线全部下完', async ({ page }, testInfo) => {
  test.setTimeout(900_000);
  await page.route('**/dsh-invest/catalog/**', (route) => route.abort());
  const manager = await openManager(page);
  const market = await waitForMarket(page, 'tencent:stock');
  await openLedger(page, manager, 'tencent:stock');

  const id = await submitCase(page, 'tencent::stock', {
    id: 'ten-year',
    action: 'static',
    from: '2016-12-06',
    to: dayAgo(1),
    tfs: ['1d'],
    symbols: ['000001'],
  });
  const settled = await waitIntentsSettled(page, [id], 600_000);
  const done = settled.get(id)!;
  expectIntentDone(done);

  const rows = await intentSeries(page, id);
  expectSeriesComplete(rows, 1, 1);
  const window = {
    from: done.target.from,
    ...(done.target.to === undefined ? {} : { to: done.target.to }),
  };
  for (const row of rows) await expectSeriesData('tencent:stock', row, window, market);

  // 十年 ≈ 2400 个交易日；首根不晚于窗口起点后的第一周。
  expect(rows[0]!.tailRows).toBeGreaterThan(2300);
  expect(rows[0]!.firstTs).toBeLessThanOrEqual(Date.parse('2016-12-09T00:00:00Z'));
  await page.screenshot({ path: testInfo.outputPath('a-share-ten-year.png'), fullPage: true });
});

test('2016 年后上市的 300750：上市前窗口收敛成 verified-empty，下载仍 done', async ({ page }) => {
  test.setTimeout(900_000);
  await page.route('**/dsh-invest/catalog/**', (route) => route.abort());
  const manager = await openManager(page);
  const market = await waitForMarket(page, 'tencent:stock');
  await openLedger(page, manager, 'tencent:stock');

  const id = await submitCase(page, 'tencent::stock', {
    id: 'ten-year-late-listing',
    action: 'static',
    from: '2016-12-06',
    to: dayAgo(1),
    tfs: ['1d'],
    symbols: ['300750'],
  });
  const settled = await waitIntentsSettled(page, [id], 600_000);
  const done = settled.get(id)!;
  expectIntentDone(done);

  const rows = await intentSeries(page, id);
  expectSeriesComplete(rows, 1, 1);
  const window = {
    from: done.target.from,
    ...(done.target.to === undefined ? {} : { to: done.target.to }),
  };
  for (const row of rows) await expectSeriesData('tencent:stock', row, window, market);

  // 宁德时代 2018-06-11 上市；首根不会早于这一天，上市前的窗口不能算 missing。
  expect(rows[0]!.firstTs).toBeGreaterThanOrEqual(Date.parse('2018-06-11T00:00:00Z'));
  expect(rows[0]!.segments.every((segment) => segment.status !== 'missing')).toBe(true);
});

