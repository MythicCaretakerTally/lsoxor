// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 5：告警区。
 *
 * 读取失败、宿主的逐条 failures、页级对账差额在真实页面里都读得出，三种提示用同一套
 * 页边批注；亮/暗与 390 下版面仍成立。数据由 mux 替身固定，判断的是提示面，
 * 不是某一刻的真实权益。
 */

import { expect, test } from '@playwright/test';
import { mockPortfolios, openAssets } from './helpers.ts';

/** 一个带对账差额的账户。 */
const ACCOUNT = {
  id: 'acct:binance-spot',
  scope: { kind: 'account', accountId: 'binance-spot' },
  label: 'Binance · Spot',
  asOf: 1_763_800_698_000,
  cash: 12_400.2,
  equity: 42_180.55,
  positions: [
    {
      instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      qty: 0.35,
      avgPrice: 61_200,
      markPrice: 65_340,
      notional: 22_869,
      unrealizedPnl: 1_449,
      weight: 0.5421,
    },
  ],
  exposure: { net: 22_869, gross: 22_869 },
  reconciliation: [
    { instrument: { venue: 'binance', ticker: 'ETH/USDT' }, oursQty: 3, venueQty: 2, diffQty: -1 },
  ],
  realizedPnl: 620.4,
  unrealizedPnl: 1_449,
};

/** 成功:一条 failures + 一条对账差额。 */
const SUCCESS = {
  portfolios: [ACCOUNT],
  failures: [{ id: 'acct:binance-spot', message: 'Account snapshot is stale.' }],
};

/** 读取失败。 */
const FAILURE = { code: 'not-implemented', message: 'Trading runtime is not attached.' };

test.describe('US-5 告警区', () => {
  test('三种提示共用页边批注,亮/暗/390 都读得出', async ({ page }, testInfo) => {
    const mock = await mockPortfolios(page, SUCCESS);
    mock.fail(FAILURE);

    const root = await openAssets(page, { retryOnError: false });
    const errorNotice = root.locator('.dsh-invest-asset-notice.is-error');
    await expect(errorNotice).toBeVisible();
    await expect(errorNotice).toContainText(FAILURE.message);
    await expect(errorNotice.locator('.dsh-invest-asset-notice-code')).toHaveText(FAILURE.code);
    await page.screenshot({ path: testInfo.outputPath('asset-notice-error.png'), fullPage: true });

    // 读恢复后:错误批注消失,警告(对账)与诊断(failures)同时出现。
    await errorNotice.getByRole('button', { name: /Retry|重试/ }).click();
    const warn = root.locator('.dsh-invest-asset-notice.is-warn');
    const info = root.locator('.dsh-invest-asset-notice.is-info');
    await expect(warn).toBeVisible();
    await expect(info).toBeVisible();
    await expect(warn.locator('.dsh-invest-asset-notice-count')).toHaveText('1');
    await expect(info.locator('.dsh-invest-asset-notice-count')).toHaveText('1');
    await expect(warn).toContainText('ETH/USDT');
    await expect(warn.locator('.dsh-invest-asset-notice-diff')).toHaveText('-1');
    await page.screenshot({ path: testInfo.outputPath('asset-notice-mixed.png'), fullPage: true });

    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', ''); });
    await page.waitForTimeout(200);
    await page.screenshot({ path: testInfo.outputPath('asset-notice-dark.png'), fullPage: true });
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await expect(warn).toBeVisible();
    const overflow = await root.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('asset-notice-390.png'), fullPage: true });
  });
});
