// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：真实联网的 A 股自选分时列（新浪 `sina.cn:sh600519`）。
 *
 * 不打 quote 替身：宿主 `bar-quotes` 读新浪的日线 + 1m（1m 带 amount），
 * 走势格画价格线 + 虚线均价（VWAP）。同时证明 A 股 venue 已接进自选。
 */
import { expect, test } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import { cellColors, clickRowIndex, gridLayout, openWatchlist, rowTexts, seedWatchlist, surface, watchlistDocument } from '../../support/watchlist.ts';

test.describe('US-30 自选分时列 · A 股真实联网（新浪）', () => {
  test.beforeEach(async ({ page }) => {
    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-core', name: '核心', parentId: null, order: 0 }],
      items: [{ id: 'i-600519', venue: 'sina.cn', ticker: 'sh600519', family: 'stock', groupId: 'g-core', order: 0, addedAt: 1 }],
    });
    await openWatchlist(page);
  });

  test('sh600519 的价格线 + 虚线均价都在', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const panel = surface(page);
    // 读屏表不保证首帧就有；持久化以文档为准，价格线由下面的像素断言回答。
    const document = await watchlistDocument(page);
    const items = (document['items'] ?? []) as ReadonlyArray<{ venue?: string; ticker?: string }>;
    expect(items.some((item) => item.venue === 'sina.cn' && item.ticker === 'sh600519')).toBe(true);
    // 先等报价真的到了(涨跌幅带 %):否则走势格可能还是占位符,截图证明不了线。
    await expect.poll(async () => (await rowTexts(page)).join(' '), {
      timeout: 90_000,
      intervals: [1_000, 2_000, 5_000],
    }).toContain('%');
    await clickRowIndex(page, 0);
    await expect.poll(async () => cellColors(page, 'dsh-invest-watchlist:spark', 0), {
      timeout: 90_000,
      intervals: [1_000, 2_000, 5_000],
    }).toBeGreaterThan(2);

    const layout = await gridLayout(page);
    let x = 0;
    let width = 0;
    for (const column of layout.columns) {
      if (column.id === 'dsh-invest-watchlist:spark') { width = column.width; break; }
      x += column.width;
    }
    expect(width).toBeGreaterThan(0);
    const canvas = panel.getByTestId('watchlist-grid').last().locator('canvas').first();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.screenshot({
      path: testInfo.outputPath('us30-watchlist-sina-spark.png'),
      clip: { x: box!.x + x, y: box!.y + layout.rowHeight, width, height: layout.rowHeight },
    });
    await page.screenshot({ path: testInfo.outputPath('us30-watchlist-sina.png') });
  });
});
