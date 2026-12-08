// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * US-2：资讯列表、来源/时间、外链与「加载更多」。
 */
import { expect, test } from '@playwright/test';
import { clickTab, envelope, mockDetailSequence, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · 资讯', () => {
  test('第一页 2 条 → 加载更多 → 3 条', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const page1 = envelope('news', {
      items: [
        { id: 'n1', title: '第一条资讯', source: '证券时报', publishedAt: Date.now() - 60_000, url: 'https://example.com/1' },
        { id: 'n2', title: '第二条资讯', source: '东财', publishedAt: Date.now() - 3_600_000 },
      ],
      nextCursor: '2',
    });
    const page2 = envelope('news', {
      items: [{ id: 'n3', title: '第三条资讯', source: '东财', publishedAt: Date.now() }],
    });
    const calls = await mockDetailSequence(page, 'news', [page1, page2], [200, 200], '600519');
    await seedTencentSymbol(page, '600519');
    await openDetail(page);
    await clickTab(page, 'news');
    const items = page.locator('[data-testid="stock-detail-news-item"]');
    await expect(items).toHaveCount(2, { timeout: 20_000 });
    await expect(items.first()).toContainText('第一条资讯');
    await expect(items.first()).toHaveAttribute('target', '_blank');
    await shot(page, testInfo, 's2-news');
    await page.locator('[data-testid="stock-detail-news-more"]').click();
    await expect(items).toHaveCount(3, { timeout: 20_000 });
    await expect(page.locator('[data-testid="stock-detail-news-more"]')).toHaveCount(0);
    await shot(page, testInfo, 's2-news-more');
    expect(calls()).toBeGreaterThanOrEqual(2);
  });
});
