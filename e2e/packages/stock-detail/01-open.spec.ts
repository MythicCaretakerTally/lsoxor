// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * US-1：打开「标的详情」，tab 条在标题位置，默认资讯，逐 tab 切换截图。
 *
 * tab 集合跟页面详情一致：核心三 tab + 插件按 templates 注册的 tab。
 */
import { expect, test } from '@playwright/test';
import { clickTab, envelope, mockDetail, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · 打开', () => {
  test('点顶栏面板按钮 → tab 集合跟页面一致 → 资讯/简况/盘口', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await mockDetail(page, 'news', envelope('news', {
      items: [{ id: 'n1', title: '测试资讯', source: '测试源', publishedAt: Date.now(), url: 'https://example.com/n1' }],
    }));
    await mockDetail(page, 'profile', envelope('profile', {
      title: '贵州茅台',
      subtitle: '600519 · 白酒',
      sections: [{ id: 'overview', title: '公司概况', kind: 'facts', facts: [{ label: '公司全称', value: '贵州茅台酒股份有限公司' }] }],
    }));

    await seedTencentSymbol(page, '600519');
    const panel = await openDetail(page);
    await expect(panel).toBeVisible();
    await expect(page.locator('[data-testid="instrument-detail-tab-core:news"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-testid="instrument-detail-tab-core:news"]')).toContainText(/资讯|News/);
    await expect(page.locator('[data-testid="instrument-detail-tab-core:profile"]')).toContainText(/简况|Profile/);
    await expect(page.locator('[data-testid="instrument-detail-tab-core:depth"]')).toContainText(/盘口|Depth/);
    // 插件注册的 tab 也在：面板的 tab 集合按标的具体模板算，不是固定的三个。
    await expect(page.locator('[data-testid="instrument-detail-tab-market:fundamentals"]')).toContainText(/基本面|Fundamentals/);
    await expect(panel).toHaveAttribute('data-venue', 'tencent');
    await expect(panel).toHaveAttribute('data-ticker', '600519');
    await shot(page, testInfo, 's1-open');

    await clickTab(page, 'profile');
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toBeVisible();
    await shot(page, testInfo, 's1-profile');

    await clickTab(page, 'news');
    await shot(page, testInfo, 's1-news');
  });
});
