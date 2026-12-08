// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * US-8：真实腾讯盘口 + 东财新闻/F10（opt-in）。
 * 只有 `DSH_E2E_REAL_DETAIL=1` 才跑；网络/风控失败 skip，不假装通过。
 */
import { expect, test } from '@playwright/test';
import { clickTab, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · 真实 provider', () => {
  test('真实 600519 三 tab', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    test.skip(process.env.DSH_E2E_REAL_DETAIL !== '1', '需要 DSH_E2E_REAL_DETAIL=1 与公网');
    await seedTencentSymbol(page, '600519');
    await openDetail(page);
    await expect(page.locator('[data-testid="stock-detail-news-item"]').first()).toBeVisible({ timeout: 60_000 });
    await shot(page, testInfo, 's8-real-news');
    await clickTab(page, 'profile');
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toBeVisible({ timeout: 60_000 });
    await shot(page, testInfo, 's8-real-profile');
    await clickTab(page, 'depth');
    await expect(page.locator('[data-testid="stock-detail-depth"]')).toBeVisible({ timeout: 60_000 });
    await shot(page, testInfo, 's8-real-depth');
  });
});
