// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * CCXT 交易所 Key：在真实设置页里选 gate → 填 mock Key → 探针 → 派生卡片。
 *
 * mock ccxt 的 fetchBalance 只认非空 apiKey,所以这条故事同时证明了凭据从设置页
 * 进到 probe 的完整链路;真实交易所的同一路径由 US-15 用本机 Binance Key 覆盖。
 */

import { expect, test } from '@playwright/test';
import { closeSettings, openExchangeTab } from '../../../support/trading.ts';

test.describe('CCXT 交易所 Key', () => {
  test('gate 探针成功并派生账户卡', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const panel = await openExchangeTab(page);
    await expect(panel.getByTestId('exchange-id')).toBeVisible({ timeout: 20_000 });
    const options = await panel.getByTestId('exchange-id').locator('option').allTextContents();
    expect(options.join(' ')).toMatch(/Gate/i);

    await panel.getByTestId('exchange-id').selectOption('gate');
    await panel.getByTestId('exchange-label').fill(`E2E Gate ${Date.now().toString(36)}`);
    await panel.getByTestId('exchange-api-key').fill('mock-key');
    await panel.getByTestId('exchange-credential-secret').fill('mock-secret');
    await panel.getByTestId('exchange-probe').click();

    const probe = panel.locator('.dsh-invest-exchange-probe');
    await expect(probe).toHaveAttribute('data-kind', 'done', { timeout: 30_000 });
    const capabilities = probe.locator('.dsh-invest-exchange-capability');
    await expect(capabilities).toHaveCount(4, { timeout: 20_000 });
    for (let index = 0; index < 4; index += 1) {
      await expect(capabilities.nth(index)).toHaveAttribute('data-available', 'true');
    }
    await page.screenshot({ path: testInfo.outputPath('ccxt-gate-probe.png'), fullPage: true });

    const card = panel.locator('.dsh-invest-exchange-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card.locator('.dsh-invest-exchange-derived-group')).toHaveCount(1, { timeout: 20_000 });
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('ccxt-gate-connected.png'), fullPage: true });

    // 连接卡里是两张由 Key 探针派生的账户卡。
    const accounts = card.locator('.dsh-invest-exchange-derived[data-kind="account"]');
    await expect(accounts).toHaveCount(2, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('ccxt-gate-accounts.png'), fullPage: true });

    await closeSettings(page);
  });
});
