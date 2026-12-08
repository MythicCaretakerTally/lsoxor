// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 8：资产页右上角「连接交易账户」打开偏好对话框的交易账户页。
 *
 * 断言的是整条链：资产页 → 核心的偏好请求面 → 宿主统一画的对话框。
 * 不需要真实交易所：只验证入口与落点，不建连接。
 */

import { expect, test } from '@playwright/test';
import { openAssets } from './helpers.ts';

test.describe('US-8 连接交易账户', () => {
  test('右上角按钮打开偏好对话框,停在交易账户页', async ({ page }, testInfo) => {
    const surface = await openAssets(page);
    const connect = surface.getByRole('button', { name: /Connect trading account|连接交易账户/ });
    await expect(connect).toBeVisible();

    await connect.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByRole('tab', { name: /Trading accounts|交易账户/ }))
      .toHaveAttribute('aria-selected', 'true');

    await page.screenshot({ path: testInfo.outputPath('asset-connect-account.png'), fullPage: true });

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
