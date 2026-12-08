// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * US-7：窄面板（560px 宽）无横向滚动。
 */
import { expect, test } from '@playwright/test';
import { envelope, mockDetail, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · 窄面板', () => {
  test('560px 下仍可读、无横向滚动', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await mockDetail(page, 'news', envelope('news', { items: [{ id: 'n1', title: '窄面板资讯', source: '东财', publishedAt: Date.now() }] }));
    // 先在桌面视口把标的准备好；560px 下 Vela 的 symbol picker 更窄，
    // 把它混进 seed 会让失败原因与「窄面板布局」无关。
    await seedTencentSymbol(page, '600519');
    // 先在桌面视口打开详情，再缩到 560px：窄视口下 Vela 工具栏会把详情按钮
    // 收进溢出菜单，openDetail 的固定按钮选择器在那里不可见。
    const panel = await openDetail(page);
    await expect(panel).toBeVisible();
    await page.setViewportSize({ width: 560, height: 900 });
    await expect(page.locator('[data-testid="stock-detail-panel"]')).toBeVisible();
    const overflow = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="stock-detail-panel"]') as HTMLElement | null;
      const scroll = panel?.querySelector('.dsh-invest-instrument-dock-body, .dsh-invest-detail-scroll') as HTMLElement | null;
      return document.documentElement.scrollWidth > window.innerWidth
        || (panel !== null && panel.scrollWidth > panel.clientWidth + 1)
        || (scroll !== null && scroll.scrollWidth > scroll.clientWidth + 1);
    });
    expect(overflow).toBe(false);
    await shot(page, testInfo, 's7-narrow');
  });
});
