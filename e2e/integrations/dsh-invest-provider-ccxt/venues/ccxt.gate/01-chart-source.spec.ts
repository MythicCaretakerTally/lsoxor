// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CCXT 长尾源在真实 DSH 页面里的图表故事。
 *
 * 用 mock ccxt 模块(见 e2e/fixtures/mock-ccxt.mjs),所以不依赖公网:
 * 导入一张 `GATE:BTC/USDT` 的图 → 图表必须真的向 gate 这个 venue 取 K 线并画出来。
 */

import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { dismissStartupGates, openChartTabs, openMenu, isBarsUrl } from '../../../../support/chart.ts';

test.describe('CCXT 长尾源图表', () => {
  test('导入 GATE 图表并画出 K 线', async ({ page }, testInfo) => {
    await openChartTabs(page);
    const menu = await openMenu(page);
    await menu.locator('[data-role="import"]').click();
    const importDialog = page.locator('.dsh-invest-charts-import');
    await expect(importDialog).toBeVisible();
    await importDialog.locator('.dsh-invest-charts-import-input').setInputFiles(
      join(process.cwd(), 'e2e', 'integrations', 'dsh-invest-provider-ccxt', 'fixtures', 'gate-chart.json'),
    );
    await expect(importDialog).toContainText('ccxt gate chart', { timeout: 15_000 });
    const barsResponse = page.waitForResponse(
      (response) => isBarsUrl(response.url()) && response.request().method() === 'GET',
      { timeout: 30_000 },
    );
    await importDialog.locator('.dsh-invest-charts-import-confirm').click();
    await expect(page.locator('.dsh-invest-chart-tabs [role="tab"][data-slug="ccxt-gate-chart"]'))
      .toBeVisible({ timeout: 20_000 });
    await page.locator('.dsh-invest-chart-tabs [role="tab"][data-slug="ccxt-gate-chart"]').click();
    await dismissStartupGates(page);

    const chart = page.locator('.dsh-invest-chart-root');
    await expect(chart).toContainText(/GATE/, { timeout: 20_000 });
    // 直接看 HostFeed 的响应:mock ccxt 真的返回了 K 线,而不是画了个空画布。
    const response = await barsResponse;
    expect(response.status()).toBe(200);
    const body = await response.json() as { bars?: unknown[] };
    const payload = (body as { readonly data?: { readonly bars?: unknown[] } }).data ?? body;
    expect(Array.isArray(payload.bars)).toBe(true);
    expect(payload.bars?.length ?? 0).toBeGreaterThan(10);
    await expect(chart.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('ccxt-gate-chart.png'), fullPage: true });
  });
});
