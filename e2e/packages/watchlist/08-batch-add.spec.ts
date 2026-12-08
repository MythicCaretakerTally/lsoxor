// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 8：自选「+」打开多选器，一次加入多个市场。
 *
 * 行为轨迹：打开自选 → 点「+」→ 搜索 BTC/ETH/SOL → 逐个勾选 → 添加。
 *
 * 目录三条 HTTP 用 `page.route` 换成确定性数据：这条故事要证明的是多选器
 * 的勾选/提交，不是某个交易所此刻的目录。
 */

import { expect, test, type Page } from '@playwright/test';
import { gridRows, openWatchlist, resetWatchlist } from '../../support/watchlist.ts';

const ROWS = [
  { venue: 'binance', market: 'spot', ticker: 'BTCUSDT', description: 'BTC / USDT', base: 'BTC', quote: 'USDT' },
  { venue: 'binance', market: 'spot', ticker: 'ETHUSDT', description: 'ETH / USDT', base: 'ETH', quote: 'USDT' },
  { venue: 'binance', market: 'spot', ticker: 'SOLUSDT', description: 'SOL / USDT', base: 'SOL', quote: 'USDT' },
];

/** 把 `/dsh-invest/catalog/*` 三条路由换成三行确定性数据。 */
async function mockCatalog(page: Page): Promise<void> {
  await page.route('**/dsh-invest/catalog/**', async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown): Promise<void> => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
    const warming = { running: false, total: 1, done: 1, failed: 0, pending: 0, active: 0 };
    if (url.pathname.endsWith('/catalog/status')) {
      await json({
        ok: true,
        index: { available: true, rows: ROWS.length, venues: [{ venue: 'binance', rows: ROWS.length, fetchedAt: 1 }], updatedAt: 1 },
        warming,
      });
      return;
    }
    if (url.pathname.endsWith('/catalog/warm')) {
      await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ ok: true, warming }) });
      return;
    }
    if (url.pathname.endsWith('/catalog/search')) {
      const q = (url.searchParams.get('q') ?? '').toUpperCase();
      const rows = ROWS.filter((row) => q === '' || row.ticker.includes(q));
      await json({ ok: true, q, limit: 500, total: rows.length, rows, warming });
      return;
    }
    await route.continue();
  });
}

test.describe('US-8 批量加入自选', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('搜索并勾选多个标的后一次加入', async ({ page }, testInfo) => {
    await mockCatalog(page);
    const surface = page.getByTestId('watchlist-surface').last();
    await surface.getByTestId('batch-add-button').click();
    const dialog = page.getByTestId('batch-dialog');
    await expect(dialog).toBeVisible();
    const search = dialog.getByTestId('batch-input');
    for (const ticker of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']) {
      await search.fill(ticker);
      const row = dialog.locator('.dsh-invest-watchlist-add-row').filter({ hasText: ticker.slice(0, 3) }).first();
      await expect(row).toBeVisible({ timeout: 15_000 });
      await row.locator('input[type="checkbox"]').check();
    }
    await expect(dialog.getByTestId('batch-submit')).toBeEnabled();
    await dialog.getByTestId('batch-submit').click();
    await expect(gridRows(page)).toHaveCount(3, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('us8-batch-add.png') });
  });
});
