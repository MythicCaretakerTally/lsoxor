// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：投资面板在三个桌面平台都能打开，工作区是当前平台的绝对路径。
 */
import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { workspaceDir } from '../support/env.ts';
import { openChart } from '../support/trading.ts';

test.describe('US-117 跨平台投资面板与工作区', () => {
  test('投资面板打开，工作区路径是当前平台的绝对路径', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const workspace = workspaceDir();
    expect(workspace).toMatch(process.platform === 'win32' ? /^[A-Za-z]:\\/u : /^\//u);
    expect(existsSync(workspace)).toBe(true);
    const chart = await openChart(page);
    await expect(chart).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.dsh-invest-nav-item[data-nav-id="watchlist"]')).toBeVisible();
    await expect(page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('platform-invest-panel.png'), fullPage: true });
  });
});
