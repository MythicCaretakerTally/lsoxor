// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 J4：自选。
 *
 * 新工作区的自选是空的：空态给出可读的下一步，不挂「等待行情」这种会一直转的
 * 状态，也不把「自动建了空文件」画成警告；从工具栏加一只票后，行里有真实价格。
 */
import { expect, test } from '@playwright/test';
import { addSymbol, openWatchlist, resetWatchlist, rowOf } from '../support/watchlist.ts';

test.describe('US-44 自选', () => {
  test('空态有出路、没有假等待，加一只后行情行出现', async ({ page }, testInfo) => {
    const panel = await openWatchlist(page);
    await resetWatchlist(page);

    await expect(panel.locator('.dsh-invest-watchlist-empty')).toBeVisible({ timeout: 20_000 });
    await expect(panel).toContainText(/自选为空|Watchlist is empty/);
    // 空表没有行情可等，不能显示一颗永远橙着的「等待行情」。
    await expect(panel).not.toContainText(/等待行情|Waiting for quotes/);
    // 首次运行自动建空文件是正常路径，不该顶一条系统警告。
    await expect(panel.locator('.dsh-invest-watchlist-banner')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('journey-watchlist-empty.png'), fullPage: true });

    // 用不带斜杠的代码，目录里落到 Binance 这只（ccxt.coinbase 的报价在本机偶发 301）。
    await addSymbol(page, 'BTCUSDT');
    // 读屏表是 canvas 的隐藏副本，行本身不可见；断言它的文本。
    const row = rowOf(page, 'BTCUSDT');
    await expect(row).toContainText(/[\d,]+\.\d{2}/, { timeout: 20_000 });
    await expect(panel).toContainText(/实时|Live/);

    // 加完先让表格落定再截图，别把更新中的半帧当结果。
    await page.waitForTimeout(800);
    await page.screenshot({ path: testInfo.outputPath('journey-watchlist.png'), fullPage: true });
  });
});
