/**
 * US-6：tab 持久化到 chart.json；切标的后仍是简况。
 */
import { expect, test } from '@playwright/test';
import { clickTab, envelope, mockDetail, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · 持久化与切标的', () => {
  test('简况 → reload 仍简况；切 000001 后仍简况', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const profile = envelope('profile', {
      title: '贵州茅台',
      sections: [{ id: 'overview', title: '公司概况', kind: 'facts', facts: [{ label: '公司全称', value: '贵州茅台酒股份有限公司' }] }],
    });
    await mockDetail(page, 'news', envelope('news', { items: [] }));
    await mockDetail(page, 'profile', profile);
    await seedTencentSymbol(page, '600519');
    await openDetail(page);
    await clickTab(page, 'profile');
    await page.waitForTimeout(1_000);
    // dock 实例的 tab 持久化在 localStorage（chart.json 不再承担）；
    const storedTab = await page.evaluate(() => localStorage.getItem('dsh-invest:detail:tab:dock:dock'));
    expect(storedTab).toBe('core:profile');
    await shot(page, testInfo, 's6-persist');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await openDetail(page);
    await expect(page.locator('[data-testid="stock-detail-panel"]')).toHaveAttribute('data-tab', 'profile', { timeout: 20_000 });
    await shot(page, testInfo, 's6-reload');

    await seedTencentSymbol(page, '000001');
    await openDetail(page);
    await expect(page.locator('[data-testid="stock-detail-panel"]')).toHaveAttribute('data-ticker', '000001', { timeout: 20_000 });
    await expect(page.locator('[data-testid="stock-detail-panel"]')).toHaveAttribute('data-tab', 'profile');
    await shot(page, testInfo, 's6-switch');
  });
});
