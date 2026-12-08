/**
 * 生命周期：follow 的 live → 暂停 → 恢复 → 删除；静态任务的暂停/恢复/延长
 * （extend 换更远的 to、旧 Intent 暂停、新 Intent 重新下完）。
 */
import { expect, test } from '@playwright/test';
import {
  dayAgo,
  deleteIntent,
  expectIntentDone,
  expectSeriesComplete,
  expectSeriesData,
  intentAction,
  intentFacts,
  intentSeries,
  openLedger,
  openManager,
  submitCase,
  waitForLive,
  waitForMarket,
  waitIntentsSettled,
} from './helpers.ts';

test('follow 暂停/恢复/删除，静态任务暂停/恢复/延长', async ({ page }) => {
  test.setTimeout(900_000);
  await page.route('**/dsh-invest/catalog/**', (route) => route.abort());
  const manager = await openManager(page);
  const market = await waitForMarket(page, 'ccxt.okx:spot');
  await openLedger(page, manager, 'ccxt.okx:spot');

  const follow = await submitCase(page, 'ccxt.okx::spot', {
    id: 'follow-lifecycle', action: 'follow', from: dayAgo(7),
    tfs: ['1d'], symbols: ['BTC/USDT'],
  });
  expect((await waitForLive(page, follow)).state).toBe('live');
  await intentAction(page, follow, 'pause');
  expect((await intentFacts(page, follow)).state).toBe('paused');
  await intentAction(page, follow, 'retry');
  expect((await intentFacts(page, follow)).state).toBe('paused');
  await intentAction(page, follow, 'resume');
  expect((await waitForLive(page, follow)).state).toBe('live');
  expect(await deleteIntent(page, follow)).toBeLessThan(300);
  expect(await deleteIntent(page, follow)).toBe(404);

  const id = await submitCase(page, 'ccxt.okx::spot', {
    id: 'static-lifecycle', action: 'static', from: dayAgo(60), to: dayAgo(30),
    tfs: ['1d'], symbols: ['BTC/USDT'],
  });
  await intentAction(page, id, 'pause');
  expect((await intentFacts(page, id)).state).toBe('paused');
  await intentAction(page, id, 'resume');
  const settled = await waitIntentsSettled(page, [id]);
  const done = settled.get(id)!;
  expectIntentDone(done);
  const rows = await intentSeries(page, id);
  expectSeriesComplete(rows, 1, 1);
  for (const row of rows) {
    await expectSeriesData('ccxt.okx:spot', row, { from: done.target.from, ...(done.target.to === undefined ? {} : { to: done.target.to }) }, market);
  }

  const extended = await intentAction(page, id, 'extend', { to: Date.now() - 86_400_000 });
  const next = (extended['intent'] ?? {}) as { id?: unknown };
  expect(typeof next.id).toBe('string');
  expect(next.id).not.toBe(id);
  expect((await intentFacts(page, id)).state).toBe('paused');
  const settledNext = await waitIntentsSettled(page, [next.id as string]);
  const nextDone = settledNext.get(next.id as string)!;
  expectIntentDone(nextDone);
  const nextRows = await intentSeries(page, next.id as string);
  expectSeriesComplete(nextRows, 1, 1);
  for (const row of nextRows) {
    await expectSeriesData('ccxt.okx:spot', row, { from: nextDone.target.from, ...(nextDone.target.to === undefined ? {} : { to: nextDone.target.to }) }, market);
  }
});
