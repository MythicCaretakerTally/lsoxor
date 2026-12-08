// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 4：刷新还在，并能在工作台里打开同一份自选。
 *
 * 行为轨迹：加两只 → 刷新页面 → 再看自选仍在 → /watchlist 命令
 * → 屏幕上同时出现 tab 和窗口两个自选面。
 */

import { expect, test } from '@playwright/test';
import { addSymbol, gridRows, openWatchlist, openWatchlistWindow, resetWatchlist } from '../../support/watchlist.ts';

test.describe('US-4 持久化与工作台', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('刷新后数据还在；工作台打开第二个自选面', async ({ page }, testInfo) => {
    await addSymbol(page, 'BTCUSDT');
    await addSymbol(page, 'ETHUSDT');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openWatchlist(page);
    await expect(gridRows(page)).toHaveCount(2);
    await expect(gridRows(page).filter({ hasText: 'BTCUSDT' })).toHaveCount(1);

    await openWatchlistWindow(page);

    await page.screenshot({ path: testInfo.outputPath('us4-workbench.png') });
  });
});
