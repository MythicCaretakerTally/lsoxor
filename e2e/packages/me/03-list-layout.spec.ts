// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「我的」列表分区:插件条目在上、自带条目在下,两组之间留空。
 *
 * 顺序由条目契约(`section` + `order`)决定,不依赖插件挂载先后;
 * 这里在真页面里量 DOM 顺序与可见间距,并留一张与设计稿同视角的截图。
 *
 * @module e2e/packages/me/03-list-layout
 */

import { expect, test, type Locator } from '@playwright/test';
import { meSurface, openMe } from '../../support/me.ts';

const PLUGIN_ORDER = ['token-plan', 'schedule', 'event-alerts', 'price-alerts'];
const BUILTIN_ORDER = ['settings', 'about', 'diagnostics'];

/** 一个分区里各行的 data-entry-id,按 DOM 顺序。 */
async function entryIds(section: Locator): Promise<(string | null)[]> {
  return section.locator('.dsh-invest-me-row').evaluateAll((rows) =>
    rows.map((row) => row.getAttribute('data-entry-id')));
}

/** 两个分区之间的可见空白。 */
async function sectionGap(surface: Locator): Promise<number> {
  return surface.locator('.dsh-invest-me-groups').evaluate((node) => {
    const first = node.children[0]?.getBoundingClientRect();
    const second = node.children[1]?.getBoundingClientRect();
    if (first === undefined || second === undefined) return -1;
    return second.top - first.bottom;
  });
}

test.describe('US-113 「我的」列表按分区排版', () => {
  test('插件条目在上、自带条目在下,两组之间留空', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await openMe(page);
    await page.getByText(/Could not save chart appearance|外观设置未能保存/).waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
    const surface = meSurface(page);
    const sections = surface.locator('.dsh-invest-me-list');
    await expect(sections).toHaveCount(2);
    await expect(sections.nth(0)).toHaveAttribute('data-section', 'plugin');
    await expect(sections.nth(1)).toHaveAttribute('data-section', 'builtin');
    expect(await entryIds(sections.nth(0))).toEqual(PLUGIN_ORDER);
    expect(await entryIds(sections.nth(1))).toEqual(BUILTIN_ORDER);
    expect(await sectionGap(surface)).toBeGreaterThanOrEqual(20);
    await page.screenshot({ path: testInfo.outputPath('me-groups.png'), fullPage: true });
  });

  test('390px 下两个分区仍分开,不横向溢出', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await openMe(page);
    const surface = meSurface(page);
    await expect(surface.locator('.dsh-invest-me-list')).toHaveCount(2);
    expect(await sectionGap(surface)).toBeGreaterThanOrEqual(20);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const overflow = await surface.evaluate((node) => node.scrollWidth <= node.clientWidth);
    expect(overflow).toBe(true);
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('me-groups-phone.png'), fullPage: true });
  });
});
