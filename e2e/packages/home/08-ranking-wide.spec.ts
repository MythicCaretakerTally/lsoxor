/**
 * 用户故事 8:宽屏下的热榜 —— 类目条与通用列表在整页宽下的排布。
 *
 * 判据是容器宽度，所以点右栏全屏键把面板拉到整页宽，再量几何。
 */

import { expect, test } from '@playwright/test';
import { openHome } from '../../support/home.ts';

test.describe('US-8 宽屏热榜', () => {
  test('类目条与列表不溢出；宽屏多列指标可见', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const root = await openHome(page);
    const fullscreen = page.locator('[data-sidebar-right-mode="fullscreen"]').first();
    await expect(fullscreen).toBeVisible({ timeout: 15_000 });
    await fullscreen.click();

    const tab = root.getByRole('tab', { name: /热榜|Hot list/ }).first();
    await expect(tab).toBeVisible({ timeout: 20_000 });
    if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
    const ranking = root.locator('.dsh-invest-home-ranking');
    await expect(ranking).toBeVisible({ timeout: 20_000 });

    await ranking.getByRole('tab', { name: /可转债|Convertibles/ }).first().click();
    const panel = ranking.locator('.dsh-invest-home-ranking-catpanel:not([hidden])');
    const rows = panel.locator('.dsh-invest-home-ranking-row');
    await expect(rows.first()).toBeVisible({ timeout: 60_000 });

    // ── 宽屏下 secondary 指标可见，整页不横向溢出 ───────────────────
    const secondary = rows.first().locator('.dsh-invest-home-ranking-metric[data-tier="secondary"]');
    await expect(secondary.first()).toBeVisible();
    const table = ranking.locator('.dsh-invest-home-ranking-table').first();
    const overflow = await table.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('us8-ranking-1440.png'), fullPage: true });

    // ── 拉到 1960 仍不溢出 ──────────────────────────────────────────
    await page.setViewportSize({ width: 1960, height: 1200 });
    await page.waitForTimeout(500);
    const wide = await table.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(wide).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('us8-ranking-1960.png'), fullPage: true });
  });
});
