// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选行情预算：5000 行文档下，空增量帧、滚动重订、隐藏暂停各花多少。
 *
 * 行情由 mux 替身推，只把「表格收到一帧之后做什么」隔离出来；文档、单元格、
 * 订阅协商都是真的。数字只做同机前后对比，断言只钉行为（订阅数、可见行）。
 *
 * @module e2e/performance/watchlist-quotes-budget
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../support/trading.ts';
import { canvasBox, dataRowCount, openWatchlist, rowOf, seedWatchlist, surface } from '../support/watchlist.ts';
import { mockQuotesMux, quoteOf, watchlistSeed } from './helpers.ts';
import {
  installLongTasks,
  longTaskStats,
  metricDelta,
  metrics,
  openCdp,
  readLongTasks,
  writeBudget,
  type MetricDelta,
} from './harness.ts';

interface PhaseSample {
  readonly name: string;
  readonly wallMs: number;
  readonly metrics: MetricDelta;
  readonly longTasks: { count: number; totalMs: number; longestMs: number };
}

test.describe.configure({ retries: 0 });

test('5000 行自选：空帧、滚动重订与隐藏暂停', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const cdp = await openCdp(page);
  await installLongTasks(page);
  // mux 在 apply 期就连，替身必须先装。
  const mock = await mockQuotesMux(page);
  await openChart(page);
  await seedWatchlist(page, watchlistSeed(5_000));
  const panel = await openWatchlist(page);
  await expect(panel).toContainText(/5000\s*(条|行)|5000 rows/, { timeout: 60_000 });
  await expect.poll(() => mock.active(), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(() => dataRowCount(page), { timeout: 30_000 }).toBeGreaterThan(0);

  const pageNow = (): Promise<number> => page.evaluate(() => performance.now());
  const phase = async (name: string, run: () => Promise<void>): Promise<PhaseSample> => {
    const before = await metrics(cdp);
    const from = await pageNow();
    const started = Date.now();
    await run();
    const to = await pageNow();
    const after = await metrics(cdp);
    return {
      name,
      wallMs: Date.now() - started,
      metrics: metricDelta(before, after),
      longTasks: longTaskStats(await readLongTasks(page), from, to),
    };
  };

  await page.waitForTimeout(500);
  const idle = await phase('idle', async () => { await page.waitForTimeout(2_000); });

  // 首帧完整，之后才有 base 可对。
  let seq = 0;
  mock.pushFull([quoteOf('binance:TST0000', 123.45)], 0);
  await expect(rowOf(page, 'TST0000')).toContainText(/123\.45/, { timeout: 10_000 });
  await page.waitForTimeout(500);

  const empty = await phase('empty-deltas', async () => {
    for (let index = 0; index < 10; index += 1) {
      seq += 1;
      mock.pushDelta([], seq - 1, seq);
      await page.waitForTimeout(100);
    }
  });

  const price = await phase('price-deltas', async () => {
    for (let index = 0; index < 10; index += 1) {
      seq += 1;
      mock.pushDelta([quoteOf('binance:TST0000', 200.1 + index)], seq - 1, seq);
      await page.waitForTimeout(100);
    }
  });
  await expect(rowOf(page, 'TST0000')).toContainText(/209\.1/, { timeout: 10_000 });

  const scroll = await phase('scroll', async () => {
    const box = await canvasBox(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let index = 0; index < 20; index += 1) {
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(80);
    }
    // 让 20ms 防抖与 1s 宽限期都落完。
    await page.waitForTimeout(1_500);
  });

  const activeAfterScroll = mock.active();
  const subscribedAfterScroll = mock.subscribed();
  const unsubscribedAfterScroll = mock.unsubscribed();
  const maxRows = mock.maxRows();

  await page.locator('.dsh-invest-nav-item[data-nav-id="chart"]').click();
  await page.waitForTimeout(1_500);
  const activeHidden = mock.active();
  const hidden = await phase('hidden', async () => { await page.waitForTimeout(2_000); });

  await page.locator('.dsh-invest-nav-item[data-nav-id="watchlist"]').click();
  await page.waitForTimeout(1_000);
  const activeRestored = mock.active();

  // 行为判据：只订阅可见窗口；滚完只剩一条；隐藏即退订；回来能重订。
  expect(maxRows).toBeLessThan(300);
  expect(activeAfterScroll).toBeLessThanOrEqual(2);
  // 20 次滚轮最多几次窗口变化；这条挡的是「每个滚动事件都重订」那一类回归。
  expect(subscribedAfterScroll).toBeLessThan(20);
  expect(unsubscribedAfterScroll).toBeGreaterThanOrEqual(subscribedAfterScroll - 1);
  expect(activeHidden).toBe(0);
  expect(activeRestored).toBeGreaterThan(0);
  expect(await dataRowCount(page)).toBeGreaterThan(0);

  const phases = { idle, empty, price, scroll, hidden };
  const report = {
    rows: 5_000,
    phases,
    subscriptions: {
      visible: activeAfterScroll,
      hidden: activeHidden,
      restored: activeRestored,
      subscribed: subscribedAfterScroll,
      unsubscribed: unsubscribedAfterScroll,
      maxRowsPerKey: maxRows,
    },
    note: 'empty-deltas 与 price-deltas 各 10 帧、间隔 100ms；滚动 20 次 600px。',
  };

  const header = '阶段          墙钟      任务      脚本      布局    重算样式   堆增量   长任务';
  const rows = (Object.values(phases) as PhaseSample[]).map((sample) => {
    const m = sample.metrics;
    return `${sample.name.padEnd(12)} ${String(sample.wallMs).padStart(6)}ms `
      + `${String(m.taskMs).padStart(7)}ms ${String(m.scriptMs).padStart(7)}ms `
      + `${String(m.layoutMs).padStart(6)}ms ${String(m.recalcStyleMs).padStart(7)}ms `
      + `${String(m.heapDeltaMb).padStart(7)}MB ${String(sample.longTasks.count).padStart(5)}次/${sample.longTasks.totalMs}ms`;
  });

  await writeBudget(testInfo, 'watchlist-quotes-budget', report, [
    '──── 自选行情预算（5000 行）────',
    header,
    ...rows,
    '',
    `订阅：滚完存活 ${activeAfterScroll}（累计 sub ${subscribedAfterScroll} / unsub ${unsubscribedAfterScroll}，`
      + `单条最多 ${maxRows} 行）；隐藏后 ${activeHidden}，回来 ${activeRestored}`,
    `脚本耗时：空帧 ${empty.metrics.scriptMs}ms/10，价格帧 ${price.metrics.scriptMs}ms/10，`
      + `滚动 ${scroll.metrics.scriptMs}ms/20 次滚轮`,
  ], page, 'watchlist-5k.png');
  await expect(surface(page)).toBeVisible();
});
