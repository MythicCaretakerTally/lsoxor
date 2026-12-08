// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 FMP-2：FMP 标的进自选，价格来自真实 EOD。
 *
 * 行为轨迹：打开自选 → 点「+」→ 在手动输入行写 `fmp:AAPL` → 加入
 * → 看到 FMP 的真实收盘价与涨跌幅 → 截图。
 *
 * FMP 免费订阅**没有盘中端点**(1 分钟/小时线一律 402),所以自选的最新价来自
 * 最近一根日线收盘。故事里只断言「有价、有涨跌幅、venue 是 fmp」。
 *
 * 需要 `FMP_API_KEY`。故事开始会把自选清空,不依赖前一个故事。
 *
 * @module e2e/integrations/dsh-invest-provider-fmp/02-watchlist
 */

import { expect, test } from '@playwright/test';
import { openWatchlist, resetWatchlist, surface, watchlistDocument } from '../../../support/watchlist.ts';

/*
 * 需要真实的 FMP API Key(免费档即可)。没有它就跳过 —— 这条故事走公网真实端点,
 * 与 ccxt 的 mock 故事不同,不能假装有数据。CI 的 e2e workflow 只跑 e2e/packages/watchlist,
 * 所以这里不配 Key 时整条文件静默跳过,不会让别的 workflow 变红。
 */
test.skip((process.env.FMP_API_KEY ?? '') === '', 'set FMP_API_KEY to hit the real FMP endpoints');

test.describe('FMP-2 自选', () => {
  test('手动加入 fmp:AAPL → 有价 → 重置', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openWatchlist(page);
    await resetWatchlist(page);

    const panel = surface(page);
    const dialog = page.getByTestId('batch-dialog');
    await panel.getByTestId('batch-add-button').click();
    await expect(dialog).toBeVisible();

    const manual = dialog.getByTestId('batch-manual-input');
    await manual.fill('fmp:AAPL');
    await dialog.getByTestId('batch-manual-add').click();

    // 行情是异步的:先等表格行出现真实价格,再关弹窗。
    const row = page.locator('tbody tr').filter({ hasText: 'AAPL' }).first();
    await expect(row).toContainText(/[\d,]+\.[\d]{2}/, { timeout: 60_000 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await expect(row).toBeVisible();
    await expect(row).toContainText(/[+-]\d+\.\d{2}%/);
    await expect(row).not.toContainText('—');
    const document = await watchlistDocument(page);
    const items = (document['items'] ?? []) as ReadonlyArray<{ venue?: string; ticker?: string }>;
    expect(items.some((item) => item.venue === 'fmp' && item.ticker === 'AAPL')).toBe(true);
    await page.waitForTimeout(800);
    await page.screenshot({ path: testInfo.outputPath('fmp-watchlist.png'), fullPage: true });

    // 刷新一次:证明 fmp:AAPL 真的落盘了(而不是只在内存里)。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openWatchlist(page);
    const restored = page.locator('tbody tr').filter({ hasText: 'AAPL' }).first();
    await expect(restored).toContainText(/[\d,]+\.[\d]{2}/, { timeout: 60_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath('fmp-watchlist-reload.png'), fullPage: true });

    await resetWatchlist(page);
  });
});
