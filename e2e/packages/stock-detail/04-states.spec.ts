// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * US-5：not-covered 空态、502 错误卡 + 重试。
 */
import { expect, test } from '@playwright/test';
import { clickTab, envelope, mockDetail, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · 状态', () => {
  test('not-covered → 空态', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await mockDetail(page, 'news', { ok: false, code: 'not-covered', message: '没有资讯。', retryable: false }, 404, '600519');
    await seedTencentSymbol(page, '600519');
    await openDetail(page);
    await clickTab(page, 'news');
    await expect(page.locator('[data-testid="stock-detail-empty"]')).toContainText('没有资讯', { timeout: 20_000 });
    await shot(page, testInfo, 's5-empty');
  });

  test('502 → 错误卡 + 重试成功', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    let ok = false;
    await page.route('**/dsh-invest/detail/*/600519/news*', (route) => route.fulfill({
      status: ok ? 200 : 502,
      contentType: 'application/json',
      body: JSON.stringify(ok
        ? envelope('news', { items: [{ id: 'n1', title: '重试后的资讯', source: '东财', publishedAt: Date.now() }] })
        : { ok: false, code: 'upstream-error', message: '崩了', retryable: true }),
    }));
    await seedTencentSymbol(page, '600519');
    await openDetail(page);
    await clickTab(page, 'news');
    await expect(page.locator('[data-testid="stock-detail-error"]')).toContainText('崩了', { timeout: 20_000 });
    await shot(page, testInfo, 's5-error');
    ok = true;
    await page.locator('[data-testid="stock-detail-retry"]').click();
    await expect(page.locator('[data-testid="stock-detail-news-item"]')).toContainText('重试后的资讯', { timeout: 20_000 });
    await shot(page, testInfo, 's5-retry');
  });
});
