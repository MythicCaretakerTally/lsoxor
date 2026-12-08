/**
 * 标的详情的首屏 K 线与盘口逐笔。
 *
 * 三条真实上游：Binance 现货、Binance USDⓈ-M 永续、腾讯 A 股。详情打开后
 * 历史 K 线必须自己就绪；Binance 的逐笔在 2026-04 上游分流后仍要走对路径。
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import { clickRow, openWatchlist, rowOf, seedWatchlist, surface } from '../../support/watchlist.ts';

/**
 * 永续行情走 `fapi.binance.com`；GitHub runner 在美区，该域返回 451。
 * 探测不到就只验现货与 A 股，别把环境限制记成产品失败。
 */
async function futuresReachable(): Promise<boolean> {
  try {
    const response = await fetch('https://fapi.binance.com/fapi/v1/ping', { signal: AbortSignal.timeout(5_000) });
    return response.ok;
  } catch {
    return false;
  }
}

test.describe('US-27 详情首屏与逐笔', () => {
  test('现货 / A 股（能连永续时再加永续）打开详情即加载 K 线；Binance 逐笔有成交', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const perp = await futuresReachable();
    const tickers = perp ? ['BTC/USDT', 'ANT/USDT:USDT', '600519'] : ['BTC/USDT', '600519'];
    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-core', name: '核心', parentId: null, order: 0 }],
      items: [
        { id: 'i-btc', venue: 'binance', market: 'spot', ticker: 'BTC/USDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 },
        ...(perp ? [{ id: 'i-ant', venue: 'binance', market: 'linear-usdt', ticker: 'ANT/USDT:USDT', family: 'perp', groupId: 'g-core', order: 1, addedAt: 1 }] : []),
        { id: 'i-600519', venue: 'tencent', ticker: '600519', family: 'stock', groupId: 'g-core', order: 2, addedAt: 1 },
      ],
    });
    await openWatchlist(page);
    const panel = surface(page);
    await expect(rowOf(page, 'BTC/USDT')).toHaveCount(1, { timeout: 20_000 });

    for (const ticker of tickers) {
      // 目录名解析后 A 股行只读得出「贵州茅台」，代码那行在 canvas 里不进无障碍文本。
      await clickRow(page, ticker === '600519' ? /600519|贵州茅台/ : ticker);
      const detail = page.getByTestId('instrument-detail-page').last();
      await expect(detail).toBeVisible({ timeout: 25_000 });
      // 宽屏分栏的出口是关闭详情，不是被隐藏的返回箭头。
      const close = page.getByTestId('instrument-detail-back').last();
      await expect(close).toBeVisible();
      await expect(close).toHaveAttribute('data-back-style', 'close');

      // 不点周期、不重试：详情打开后历史 K 线自己就绪。
      const chart = page.getByTestId('instrument-detail-chart').last();
      await expect(chart).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
      await expect(chart.locator('canvas').first()).toBeVisible();

      await page.getByTestId('instrument-detail-tab-core:depth').last().click();
      await expect(page.getByTestId('stock-detail-depth')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('stock-detail-trade').first()).toBeVisible({ timeout: 30_000 });
      await page.screenshot({
        path: testInfo.outputPath(`detail-${ticker.replace(/[^a-zA-Z0-9]/g, '_')}.png`),
        fullPage: true,
      });
      // 换下一只前先关掉当前分栏，避免详情实例把旧标的留在页面上。
      await close.click();
      await expect(page.getByTestId('watchlist-detail-pane')).toHaveCount(0);
    }

    await expect(panel).toBeVisible();
  });
});
