// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * US-20：相邻 tab 的延迟预加载，以及切页的方向动画。
 *
 * 判据刻意只认核心自己的标记，不断言插件 tab 的正文内容：
 *  - 预热到点后相邻 tab 的按钮带 `data-warm`；
 *  - 预热正文不进页面 DOM（页面里只有当前 tab 的一个 panel）；
 *  - 切过去的正文带方向 `data-enter`，CSS 动画挂在 panel 上；
 *  - `prefers-reduced-motion: reduce` 时不动。
 */
import { expect, test } from '@playwright/test';
import { clickTab, envelope, mockDetail, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

const NEWS = envelope('news', {
  items: [{ id: 'n1', title: '测试资讯', source: '测试源', publishedAt: Date.now(), url: 'https://example.com/n1' }],
});

test.describe('US 标的详情 · 相邻 tab 预加载', () => {
  test('停留后预热左右 tab；切过去带方向动画', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await mockDetail(page, 'news', NEWS);
    await seedTencentSymbol(page, '600519');
    const panel = await openDetail(page);
    await expect(panel).toHaveAttribute('data-tab', 'news');

    // 延迟到点：news 的左右邻居（盘口 / 基本面）被标成预热。
    await expect(page.locator('[data-testid="instrument-detail-tab-core:depth"]'))
      .toHaveAttribute('data-warm', '1', { timeout: 10_000 });
    await expect(page.locator('[data-testid="instrument-detail-tab-market:fundamentals"]'))
      .toHaveAttribute('data-warm', '1');
    // 预热正文在离屏宿主里：页面里只有当前 tab 一个 panel，测试 id 不会重复。
    await expect.poll(() => page.locator('[data-testid^="instrument-detail-panel-"]').count()).toBe(1);
    await shot(page, testInfo, 'us20-warm');

    // 切到左边的盘口：方向是 backward，动画挂在正文块上。
    await clickTab(page, 'depth');
    const depthPanel = page.locator('[data-testid="instrument-detail-panel-core:depth"]');
    await expect(depthPanel).toBeVisible();
    await expect(depthPanel).toHaveAttribute('data-enter', 'backward');
    const animation = await depthPanel.evaluate((element) => {
      const style = getComputedStyle(element);
      return { name: style.animationName, duration: style.animationDuration };
    });
    expect(animation.name).toBe('dsh-invest-detail-tabpanel-backward');
    expect(animation.duration).toBe('0.18s');
    await shot(page, testInfo, 'us20-depth');

    // 切到右边的资讯：方向反过来。
    await clickTab(page, 'news');
    const newsPanel = page.locator('[data-testid="instrument-detail-panel-core:news"]');
    await expect(newsPanel).toHaveAttribute('data-enter', 'forward');
    await expect(newsPanel.locator('[data-testid="stock-detail-news-item"]').first()).toBeVisible();
    await shot(page, testInfo, 'us20-news');
  });
});

test.describe('US 标的详情 · 减少动效', () => {
  // 1.59 起 reducedMotion 不再是一个顶层 test option，要经 contextOptions 传。
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('关掉动效后切 tab 没有位移', async ({ page }) => {
    test.setTimeout(240_000);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    await mockDetail(page, 'news', NEWS);
    await seedTencentSymbol(page, '600519');
    await openDetail(page);
    await clickTab(page, 'depth');
    const depthPanel = page.locator('[data-testid="instrument-detail-panel-core:depth"]');
    await expect(depthPanel).toHaveAttribute('data-enter', 'backward');
    expect(await depthPanel.evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
  });
});
