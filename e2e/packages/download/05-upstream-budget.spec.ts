/**
 * 上游预算 + 数据完整性：一次真实公网下载，请求数/间隔/窗口去重都要被钉住，
 * 落盘数据再按市场日历校验一遍。
 */
import { expect, test } from '@playwright/test';
import {
  dayAgo,
  expectIntentDone,
  expectSeriesComplete,
  expectSeriesData,
  expectUpstreamBudget,
  intentSeries,
  openLedger,
  openManager,
  readLakeAttempts,
  submitCase,
  waitForMarket,
  waitIntentsSettled,
} from './helpers.ts';

test('binance 现货 90 天日线：不重复请求、不超速、数据与日历一致', async ({ page }) => {
  test.setTimeout(600_000);
  await page.route('**/dsh-invest/catalog/**', (route) => route.abort());
  const manager = await openManager(page);
  const market = await waitForMarket(page, 'binance:spot');
  await openLedger(page, manager, 'binance:spot');
  const id = await submitCase(page, 'binance::spot', {
    id: 'budget', action: 'static', from: dayAgo(90), to: dayAgo(2),
    tfs: ['1d'], symbols: ['BTCUSDT'],
  });
  const settled = await waitIntentsSettled(page, [id]);
  const facts = settled.get(id)!;
  expectIntentDone(facts);
  const window = { from: facts.target.from, ...(facts.target.to === undefined ? {} : { to: facts.target.to }) };
  const rows = await intentSeries(page, id);
  expectSeriesComplete(rows, 1, 1);
  for (const row of rows) await expectSeriesData('binance:spot', row, window, market);

  const home = process.env['DSH_E2E_HOME'];
  expect(home).toBeTruthy();
  const attempts = readLakeAttempts(home!, id);
  expect(attempts.length).toBeGreaterThan(0);
  const health = (market['health'] ?? {}) as { rate?: { weightPerMinute?: number }; lastError?: unknown };
  const weight = Number(health.rate?.weightPerMinute ?? 1200);
  expectUpstreamBudget(attempts, weight, 'binance:spot');
  expect(health.lastError ?? null).toBeNull();
});
