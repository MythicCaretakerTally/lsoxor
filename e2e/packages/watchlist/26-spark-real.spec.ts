// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：自选分时列用**真实联网**的 1m 数据画价格线 + 均价。
 *
 * 不替身 quote：宿主批量报价真的读 Binance 1m（带 quoteVolume），
 * `sparkAverage` 由同一份 `vwapOf` 算；客户端只在可见窗口补一次 HTTP 快照。
 * 没有网络/上游限流时明确失败，不伪造。
 */
import { expect, test } from '@playwright/test';
import { addSymbol, cellColors, gridLayout, gridRows, openWatchlist, resetWatchlist, rowOf, surface } from '../../support/watchlist.ts';

test.describe('US-25 自选分时列 · 真实联网', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('真实 BTCUSDT：走势格价格线 + 虚线均价 + 零点虚线', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await addSymbol(page, 'BTCUSDT');
    await expect(gridRows(page)).toHaveCount(1);
    await expect(rowOf(page, 'BTCUSDT')).toContainText(/[\d,]+\.[\d]{2}/);
    // 报价与 1m 是异步的；等走势格真的出现价格色，而不是占位符。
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
    const panel = surface(page);
    const canvas = panel.getByTestId('watchlist-grid').last().locator('canvas').first();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.screenshot({
      path: testInfo.outputPath('us25-watchlist-spark-real.png'),
      clip: { x: box!.x + x, y: box!.y + layout.rowHeight, width, height: layout.rowHeight },
    });
    await page.screenshot({ path: testInfo.outputPath('us25-watchlist-real.png') });
  });
});
