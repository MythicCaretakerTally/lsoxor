/**
 * 选择器/窗口/去重场景（ccxt mock，不碰公网）：all、list、rank、单日 1m、
 * 叠一次同样的请求不该产生第二条 Intent。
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

test('all / list / rank / 单日 1m / 重复请求复用', async ({ page }) => {
  test.setTimeout(1_200_000);
  await page.route('**/dsh-invest/catalog/**', (route) => route.abort());
  const manager = await openManager(page);
  const market = await waitForMarket(page, 'ccxt.okx:spot');
  await openLedger(page, manager, 'ccxt.okx:spot');

  const all = await submitCase(page, 'ccxt.okx::spot', {
    id: 'all', action: 'static', from: dayAgo(30), to: dayAgo(2),
    tfs: ['1d'], symbols: [], selector: 'all',
  });
  const allDone = (await waitIntentsSettled(page, [all])).get(all)!;
  expectIntentDone(allDone);
  const allWindow = { from: allDone.target.from, ...(allDone.target.to === undefined ? {} : { to: allDone.target.to }) };
  const allRows = await intentSeries(page, all);
  expectSeriesComplete(allRows, allDone.selector.symbols.length, allDone.tfs.length);
  for (const row of allRows) await expectSeriesData('ccxt.okx:spot', row, allWindow, market);

  // 同样的请求再来一次：内容去重复用同一条。
  const again = await submitCase(page, 'ccxt.okx::spot', {
    id: 'all-again', action: 'static', from: dayAgo(30), to: dayAgo(2),
    tfs: ['1d'], symbols: [], selector: 'all',
  });
  expect(again).toBe(all);

  const rank = await submitCase(page, 'ccxt.okx::spot', {
    id: 'rank', action: 'static', from: dayAgo(30), to: dayAgo(2),
    tfs: ['1d'], symbols: [], selector: 'rank', rank: 3,
  });
  const rankDone = (await waitIntentsSettled(page, [rank])).get(rank)!;
  expectIntentDone(rankDone);
  const rankRows = await intentSeries(page, rank);
  expectSeriesComplete(rankRows, rankDone.selector.symbols.length, rankDone.tfs.length);
  for (const row of rankRows) {
    await expectSeriesData('ccxt.okx:spot', row, { from: rankDone.target.from, ...(rankDone.target.to === undefined ? {} : { to: rankDone.target.to }) }, market);
  }

  const day = await submitCase(page, 'ccxt.okx::spot', {
    id: 'minute-day', action: 'static', from: dayAgo(1), to: dayAgo(1),
    tfs: ['1m'], symbols: ['BTC/USDT'],
  });
  const dayDone = (await waitIntentsSettled(page, [day])).get(day)!;
  expectIntentDone(dayDone);
  const dayRows = await intentSeries(page, day);
  expectSeriesComplete(dayRows, 1, 1);
  for (const row of dayRows) {
    await expectSeriesData('ccxt.okx:spot', row, { from: dayDone.target.from, ...(dayDone.target.to === undefined ? {} : { to: dayDone.target.to }) }, market);
  }
});
