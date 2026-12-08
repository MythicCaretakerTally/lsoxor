// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 隐藏的自选页不再收行情：切到图表后行情推帧应停止，切回来再恢复。
 *
 * 走真实宿主与真实 mux，用 `/health.mux.pushedByKind` 的累计值判定，不猜帧。
 *
 * @module e2e/performance/hidden-page-push-budget
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../support/trading.ts';
import { openWatchlist, seedWatchlist } from '../support/watchlist.ts';
import {
  installLongTasks,
  longTaskStats,
  metricDelta,
  metrics,
  openCdp,
  readHealth,
  readLongTasks,
  writeBudget,
  type MuxHealth,
  type PerfHealth,
} from './harness.ts';

/** 一组合法的 Binance 现货标的；行情能否到达取决于公网。 */
const INSTRUMENTS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];

function quotesPushed(health: PerfHealth): number {
  return health.mux?.pushedByKind?.['quotes'] ?? 0;
}

function framesOut(health: PerfHealth): number {
  return health.mux?.framesOut ?? 0;
}

function muxOf(health: PerfHealth): MuxHealth | undefined {
  return health.mux;
}

test.describe.configure({ retries: 0 });

test('切走后行情推帧停止，切回来恢复', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const cdp = await openCdp(page);
  await installLongTasks(page);

  await openChart(page);
  await seedWatchlist(page, {
    groups: [{ id: 'g-perf', name: '性能', parentId: null, order: 0 }],
    items: INSTRUMENTS.map((ticker, index) => ({
      id: `i-${ticker.toLowerCase()}`,
      venue: 'binance',
      ticker,
      family: 'spot',
      groupId: 'g-perf',
      order: index,
      addedAt: 1,
    })),
  });
  await openWatchlist(page);

  // 等第一帧真的到达；上游不可达时这条故事没有可测对象。
  const first = await readHealth(page);
  const deadline = Date.now() + 30_000;
  while (quotesPushed(await readHealth(page)) <= quotesPushed(first)) {
    if (Date.now() >= deadline) test.skip(true, '30s 内没有收到行情推帧（Binance 上游不可达）');
    await page.waitForTimeout(1_000);
  }
  const before = await readHealth(page);
  await expect.poll(async () => (await readHealth(page)).mux?.sockets ?? 0, { timeout: 10_000 }).toBe(1);

  const pageNow = (): Promise<number> => page.evaluate(() => performance.now());
  const visibleFrom = await pageNow();
  const metricsBeforeVisible = await metrics(cdp);
  const wallVisible = Date.now();
  await page.waitForTimeout(6_000);
  const metricsAfterVisible = await metrics(cdp);
  const visibleTo = await pageNow();
  const afterVisible = await readHealth(page);

  // 切到图表：自选保活但不可见，订阅应停。
  await page.locator('.dsh-invest-nav-item[data-nav-id="chart"]').click();
  await page.waitForTimeout(3_000);
  const hiddenBefore = await readHealth(page);
  const hiddenFrom = await pageNow();
  const metricsBeforeHidden = await metrics(cdp);
  const wallHidden = Date.now();
  await page.waitForTimeout(7_000);
  const metricsAfterHidden = await metrics(cdp);
  const hiddenTo = await pageNow();
  const hiddenAfter = await readHealth(page);

  // 切回自选：应重新订阅并收到首帧。
  await page.locator('.dsh-invest-nav-item[data-nav-id="watchlist"]').click();
  await page.waitForTimeout(3_000);
  const restoredBefore = await readHealth(page);
  const restoredFrom = await pageNow();
  const metricsBeforeRestored = await metrics(cdp);
  const wallRestored = Date.now();
  await page.waitForTimeout(6_000);
  const metricsAfterRestored = await metrics(cdp);
  const restoredTo = await pageNow();
  const afterRestored = await readHealth(page);

  const longTasks = await readLongTasks(page);
  const visibleQuotes = quotesPushed(afterVisible) - quotesPushed(before);
  const hiddenQuotes = quotesPushed(hiddenAfter) - quotesPushed(hiddenBefore);
  const restoredQuotes = quotesPushed(afterRestored) - quotesPushed(restoredBefore);
  const visibleFrames = framesOut(afterVisible) - framesOut(before);
  const hiddenFrames = framesOut(hiddenAfter) - framesOut(hiddenBefore);
  const restoredFrames = framesOut(afterRestored) - framesOut(restoredBefore);

  expect(muxOf(afterVisible)?.sockets).toBe(1);
  expect(visibleQuotes).toBeGreaterThan(0);
  expect(hiddenQuotes).toBe(0);
  expect(restoredQuotes).toBeGreaterThan(0);

  const report = {
    instruments: INSTRUMENTS,
    phases: {
      visible: {
        wallMs: Date.now() - wallVisible,
        quotes: visibleQuotes,
        framesOut: visibleFrames,
        metrics: metricDelta(metricsBeforeVisible, metricsAfterVisible),
        longTasks: longTaskStats(longTasks, visibleFrom, visibleTo),
      },
      hidden: {
        wallMs: Date.now() - wallHidden,
        quotes: hiddenQuotes,
        framesOut: hiddenFrames,
        metrics: metricDelta(metricsBeforeHidden, metricsAfterHidden),
        longTasks: longTaskStats(longTasks, hiddenFrom, hiddenTo),
      },
      restored: {
        wallMs: Date.now() - wallRestored,
        quotes: restoredQuotes,
        framesOut: restoredFrames,
        metrics: metricDelta(metricsBeforeRestored, metricsAfterRestored),
        longTasks: longTaskStats(longTasks, restoredFrom, restoredTo),
      },
    },
    mux: {
      sockets: muxOf(afterVisible)?.sockets,
      logicalVisible: muxOf(afterVisible)?.logical,
      logicalHidden: muxOf(hiddenBefore)?.logical,
      logicalRestored: muxOf(afterRestored)?.logical,
    },
  };

  await writeBudget(testInfo, 'hidden-page-push-budget', report, [
    '──── 隐藏页行情推送预算 ────',
    `可见 6s：quotes ${visibleQuotes} 帧，framesOut ${visibleFrames}`,
    `隐藏 7s：quotes ${hiddenQuotes} 帧，framesOut ${hiddenFrames}`,
    `恢复 6s：quotes ${restoredQuotes} 帧，framesOut ${restoredFrames}`,
    `mux sockets ${report.mux.sockets}，logical 可见 ${report.mux.logicalVisible} / 隐藏 ${report.mux.logicalHidden} / 恢复 ${report.mux.logicalRestored}`,
  ], page, 'hidden-page-push.png');
});
