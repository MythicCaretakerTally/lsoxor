/**
 * 用户故事：从导航条的图表按钮直接换图。
 *
 * 轨迹：打开图表 → 悬停「图表」导航按钮 → 浮层列出全部布局并标出当前图 →
 * 点另一张 → 标签条与画布跟着换 → 再点一次当前「图表」按钮展开浮层 →
 * 点画布空白处收起 → 全屏切到左侧竖栏后重开，浮层仍在按钮右侧。
 *
 * 这条故事回答单元测试回答不了的问题：浮层在真的 DSH 页面里有没有被裁掉、
 * 锚点有没有跟着导航换档跑偏、列表超长时是不是自己滚。
 *
 * @module e2e/packages/chart/nav-chart-switch
 */

import { expect, test } from '@playwright/test';
import { openChartTabs, revealRailNav, tabs } from '../../support/chart.ts';

test.describe('US 导航图表浮层', () => {
  test('悬停/再次点击展开，选一行切图，点空白收起，换档后锚点仍贴着按钮', async ({ page }, testInfo) => {
    await openChartTabs(page);

    // 至少两张图，才有「换到另一张」可点。
    if (await tabs(page).count() < 2) {
      await page.locator('.dsh-invest-chart-tabs-new').click();
      await expect(tabs(page)).toHaveCount(2, { timeout: 20_000 });
    }
    /*
     * 再建一张后关掉：磁盘上比打开的多一张。悬停列表只应列「打开着的」，
     * 个数要与顶部标签条一模一样 —— 这正是用户报的那处不一致。
     */
    await page.locator('.dsh-invest-chart-tabs-new').click();
    await expect(tabs(page)).toHaveCount(3, { timeout: 20_000 });
    await tabs(page).last().locator('.dsh-invest-chart-tab-close').click();
    await expect(tabs(page)).toHaveCount(2, { timeout: 15_000 });
    const openCount = await tabs(page).count();
    const firstActive = await page.locator('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]')
      .getAttribute('data-slug');
    expect(firstActive).not.toBeNull();

    const chartNav = page.locator('.dsh-invest-nav-item[data-nav-id="chart"]');
    const popover = page.locator('.dsh-invest-nav-popover');
    await expect(chartNav).toBeVisible({ timeout: 20_000 });

    // 悬停 150ms 后展开；列表异步读取后再画行。
    await chartNav.hover();
    await expect(popover).toBeVisible({ timeout: 10_000 });
    await expect(popover.locator('.dsh-invest-nav-popover-item').first()).toBeVisible({ timeout: 15_000 });
    await expect(popover.locator('.dsh-invest-nav-popover-item[data-active="true"]'))
      .toHaveAttribute('data-slug', firstActive!);
    await expect(popover.locator('.dsh-invest-nav-popover-item')).toHaveCount(openCount);
    await expect(popover.locator('.dsh-invest-nav-popover-count')).toHaveText(String(openCount));
    // 高度上限由 JS 按容器算，列表自己可滚 —— 条目多时不能把浮层撑出视口。
    const scrollable = await popover.locator('.dsh-invest-nav-popover-list').evaluate(
      (element) => getComputedStyle(element).overflowY,
    );
    expect(scrollable).toBe('auto');
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath('nav-chart-quick-open.png'), fullPage: true });

    // 点另一张：浮层收起，标签条的 aria-selected 与画布都换过去。
    const other = popover.locator('.dsh-invest-nav-popover-item[data-active="false"]').first();
    const targetSlug = await other.getAttribute('data-slug');
    expect(targetSlug).not.toBeNull();
    expect(targetSlug).not.toBe(firstActive);
    await other.click();
    await expect(popover).toBeHidden({ timeout: 10_000 });
    await expect(page.locator(`.dsh-invest-chart-tabs [role="tab"][data-slug="${targetSlug}"]`))
      .toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });

    // 当前页再点一次「图表」也展开（移动端没有悬停时靠这条）。
    await chartNav.click();
    await expect(popover).toBeVisible({ timeout: 10_000 });

    // 点画布空白处收起。
    const canvas = page.locator('.dsh-invest-chart-canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + 40, box!.y + 40);
    await expect(popover).toBeHidden({ timeout: 10_000 });

    // 切全屏 → 导航从底部横栏翻到左侧竖栏；浮层要跟着贴到按钮右侧。
    const fullscreen = page.getByRole('button', { name: /^(Fullscreen|全屏)$/ }).first();
    await expect(fullscreen).toBeVisible({ timeout: 10_000 });
    await fullscreen.click();
    await expect(page.locator('.dsh-invest-app')).toHaveAttribute('data-layout', 'rail', { timeout: 15_000 });
    await page.waitForTimeout(300);
    // 竖栏自动收起：先移到左缘把它滑出来，再点图表按钮。
    await revealRailNav(page);

    await chartNav.click();
    await expect(popover).toBeVisible({ timeout: 10_000 });
    const geometry = await page.evaluate(() => {
      const pop = document.querySelector<HTMLElement>('.dsh-invest-nav-popover')!.getBoundingClientRect();
      const nav = document.querySelector<HTMLElement>('.dsh-invest-nav')!.getBoundingClientRect();
      const app = document.querySelector<HTMLElement>('.dsh-invest-app')!.getBoundingClientRect();
      return {
        popLeft: pop.left,
        popRight: pop.right,
        popTop: pop.top,
        popBottom: pop.bottom,
        navRight: nav.right,
        appTop: app.top,
        appRight: app.right,
        appBottom: app.bottom,
      };
    });
    expect(geometry.popLeft).toBeGreaterThan(geometry.navRight);
    expect(geometry.popTop).toBeGreaterThanOrEqual(geometry.appTop - 1);
    expect(geometry.popBottom).toBeLessThanOrEqual(geometry.appBottom + 1);
    expect(geometry.popRight).toBeLessThanOrEqual(geometry.appRight + 1);
    await page.screenshot({ path: testInfo.outputPath('nav-chart-quick-rail.png'), fullPage: true });
  });
});
