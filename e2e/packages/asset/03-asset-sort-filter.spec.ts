// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 3：持仓按敞口/盈亏排序、按多空筛选。
 *
 * 组合数据由 mux 替身固定，而且**故意让两种排序给出不同顺序**：
 * 敞口 AAA > BBB > CCC，盈亏 BBB > CCC > AAA。只看默认顺序是看不出排序生效的。
 *
 * 断言只看顺序、只数与空态，不绑定金额。
 */

import { expect, test } from '@playwright/test';
import { assetsSurface, mockPortfolios, openAssets } from './helpers.ts';

/** 一个账户、三个持仓：两个多、一个空，盈亏序与敞口序不同。 */
const BODY = {
  portfolios: [{
    id: 'acct:sort-demo',
    scope: { kind: 'account', accountId: 'sort-demo' },
    label: 'Sort · Demo',
    asOf: 1_763_800_698_000,
    cash: 4_000,
    equity: 10_000,
    positions: [
      { instrument: { venue: 'binance', ticker: 'AAA/USDT' }, qty: 1, avgPrice: 3_000, markPrice: 3_000, notional: 3_000, unrealizedPnl: -100, weight: 0.3 },
      { instrument: { venue: 'binance', ticker: 'BBB/USDT' }, qty: -1, avgPrice: 2_000, markPrice: 2_000, notional: -2_000, unrealizedPnl: 900, weight: -0.2 },
      { instrument: { venue: 'binance', ticker: 'CCC/USDT' }, qty: 1, avgPrice: 1_000, markPrice: 1_000, notional: 1_000, unrealizedPnl: 50, weight: 0.1 },
    ],
    exposure: { net: 2_000, gross: 6_000 },
    realizedPnl: 0,
    unrealizedPnl: 850,
  }],
  failures: [],
};

test.describe('US-3 持仓排序与筛选', () => {
  test('两种排序、多空筛选与筛选计数', async ({ page }, testInfo) => {
    await mockPortfolios(page, BODY);

    await openAssets(page);
    const surface = assetsSurface(page);
    const head = surface.locator('.dsh-invest-asset-positions-head');
    await expect(head).toContainText('Positions');

    const symbols = (): Promise<string[]> => surface
      .locator('.dsh-invest-asset-position .dsh-invest-asset-symbol')
      .allTextContents();

    // 默认：按敞口降序。
    await expect.poll(symbols).toEqual(['AAA/USDT', 'BBB/USDT', 'CCC/USDT']);

    // 按盈亏：BBB 最大，AAA 亏。
    await surface.getByRole('button', { name: 'P&L', exact: true }).click();
    await expect.poll(symbols).toEqual(['BBB/USDT', 'CCC/USDT', 'AAA/USDT']);

    // 只看空头：剩一个，计数变成 1 / 3。
    await surface.getByRole('button', { name: 'Short', exact: true }).click();
    await expect.poll(symbols).toEqual(['BBB/USDT']);
    await expect(head).toContainText('1 / 3');
    await page.screenshot({ path: testInfo.outputPath('asset-filtered-short.png'), fullPage: true });

    // 换回敞口排序不丢筛选；切回全部再恢复三行。
    await surface.getByRole('button', { name: 'Exposure', exact: true }).click();
    await expect.poll(symbols).toEqual(['BBB/USDT']);
    await surface.getByRole('button', { name: 'All', exact: true }).click();
    await expect.poll(symbols).toEqual(['AAA/USDT', 'BBB/USDT', 'CCC/USDT']);
    await expect(head).not.toContainText('/');
  });
});
