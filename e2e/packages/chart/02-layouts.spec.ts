// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：「我的布局」管理弹窗。
 *
 * 行为轨迹：图表标签条 → 菜单「我的布局」→ 列表（活跃徽标 / 排序 / 行尾菜单）→
 * 打开一份布局的详情（窗格 / 指标 / 收藏）→ 返回 → 从详情打开布局 → 弹窗里新建一份
 * 再删掉它 → 窄视口下再看一次列表。
 *
 * 这条故事回答单元测试回答不了的问题：**在真的 DSH 页面里点，弹窗真的挂到 body 上、
 * 菜单真的能点、详情真的读到磁盘上的 chart.json 吗。**
 *
 * @module e2e/packages/chart/layouts
 */

import { expect, test } from '@playwright/test';
import { layoutRowAction, openAllLayouts, openChartTabs, tabs } from '../../support/chart.ts';

test.describe('US 我的布局管理弹窗', () => {
  test('列表 / 行尾菜单 / 详情 / 打开 / 新建与删除', async ({ page }, testInfo) => {
    test.slow();
    await openChartTabs(page);

    // 至少两张，列表才有得看。
    if (await tabs(page).count() < 2) {
      await page.locator('.dsh-invest-chart-tabs-new').click();
      await expect(tabs(page)).toHaveCount(2, { timeout: 20_000 });
    }

    const dialog = await openAllLayouts(page);
    await expect(dialog.locator('.dsh-invest-layouts-tab')).toHaveCount(1);
    await expect(dialog.locator('.dsh-invest-layouts-note')).toContainText(/只有你能看到这些|Only you can see/);
    const rows = dialog.locator('.dsh-invest-all-charts-row');
    expect(await rows.count()).toBeGreaterThanOrEqual(2);
    const activeRow = dialog.locator('.dsh-invest-all-charts-row[data-active="true"]');
    await expect(activeRow).toHaveCount(1);
    await expect(activeRow).toContainText(/活跃|Active/);
    const activeSlug = await activeRow.getAttribute('data-slug');
    expect(activeSlug).not.toBeNull();
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath('my-layouts-list.png') });

    // 行尾 `…`：参考图里的五个动作都在；删除是红的。
    await activeRow.hover();
    await activeRow.locator('.dsh-invest-layouts-more').click();
    for (const name of [/打开|Open/, /重命名|Rename/, /复制|Duplicate/, /导出|Export/, /删除|Delete/]) {
      await expect(page.getByRole('menuitem', { name })).toBeVisible({ timeout: 10_000 });
    }
    await page.screenshot({ path: testInfo.outputPath('my-layouts-menu.png') });
    // 点菜单外（弹窗自己的说明行）收起菜单；Esc 会同时关掉弹窗，这里不用它。
    await dialog.locator('.dsh-invest-layouts-note').click();
    await expect(page.getByRole('menuitem')).toHaveCount(0, { timeout: 10_000 });

    // 点行 → 详情：标题、私密徽标、元信息、布局与指标两栏。
    await activeRow.locator('.dsh-invest-layouts-row-main').click();
    const detail = page.locator('.dsh-invest-layouts-detail');
    await expect(detail).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.dsh-invest-layouts-detail-title h2')).not.toBeEmpty();
    await expect(detail).toContainText(/私密|Private/);
    await expect(detail.locator('.dsh-invest-layouts-detail-meta')).toContainText(/窗格|pane/);
    await expect(detail.locator('.dsh-invest-layouts-section')).toHaveCount(2);
    await expect(detail.locator('.dsh-invest-layouts-section').nth(1)).toContainText(/指标|Indicators/);
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath('my-layouts-detail.png') });

    // 收藏：星标亮起，aria-pressed 跟随（标签会在收藏/取消收藏之间切换，所以定位按钮本身）。
    const star = page.locator('.dsh-invest-layouts-detail-actions .dsh-invest-layouts-icon-button').first();
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');

    // 返回列表；改名只改显示名。
    await page.locator('.dsh-invest-layouts-back').click();
    await expect(dialog.locator('.dsh-invest-layouts-list')).toBeVisible();
    const renamed = `E2E 管理布局 ${Date.now()}`;
    await layoutRowAction(page, dialog, activeSlug!, /重命名|Rename/);
    const renameInput = dialog.locator('.dsh-invest-all-charts-rename-input');
    await renameInput.fill(renamed);
    await renameInput.press('Enter');
    await expect(dialog.locator(`.dsh-invest-all-charts-row[data-slug="${activeSlug}"]`)).toContainText(renamed, { timeout: 15_000 });

    // 排序：自定义菜单（不是原生 select），当前项高亮。截图对照参考图。
    const sort = dialog.locator('.dsh-invest-layouts-sort');
    await sort.click();
    await expect(page.getByRole('menuitem', { name: /最近修改|Last modified/ })).toBeVisible();
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath('my-layouts-sort.png') });
    await page.getByRole('menuitem', { name: /最近修改|Last modified/ }).click();
    await expect(sort).toContainText(/最近修改|Last modified/);
    await expect(dialog.locator(`.dsh-invest-all-charts-row[data-slug="${activeSlug}"]`)).toBeVisible();

    // 详情底部「打开布局」：弹窗关掉，标签条上这张成为当前。
    await dialog.locator(`.dsh-invest-all-charts-row[data-slug="${activeSlug}"] .dsh-invest-layouts-row-main`).click();
    await expect(page.locator('.dsh-invest-layouts-detail')).toBeVisible({ timeout: 10_000 });
    await page.locator('.dsh-invest-layouts-open').click();
    await expect(page.locator('.dsh-invest-layouts')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator(`.dsh-invest-chart-tabs [role="tab"][data-slug="${activeSlug}"]`))
      .toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });

    // 弹窗里「新建布局」：关掉弹窗、多一个 tab；再打开弹窗删掉它。
    const before = await tabs(page).count();
    await (await openAllLayouts(page)).locator('.dsh-invest-layouts-new').click();
    await expect(tabs(page)).toHaveCount(before + 1, { timeout: 20_000 });
    const afterCreate = await openAllLayouts(page);
    const newSlug = await afterCreate.locator('.dsh-invest-all-charts-row[data-active="true"]').getAttribute('data-slug');
    expect(newSlug).not.toBeNull();
    await layoutRowAction(page, afterCreate, newSlug!, /删除|Delete/);
    await expect(afterCreate.locator('.dsh-invest-all-charts-confirm')).toContainText(/\.trash/);
    await afterCreate.locator('.dsh-invest-all-charts-confirmed').click();
    await expect(afterCreate.locator(`.dsh-invest-all-charts-row[data-slug="${newSlug}"]`)).toHaveCount(0, { timeout: 20_000 });
    await afterCreate.locator('.dsh-invest-all-charts-close').click();
    await expect(page.locator('.dsh-invest-layouts')).toHaveCount(0, { timeout: 10_000 });
    await expect(tabs(page)).toHaveCount(before, { timeout: 20_000 });

    // 窄视口：弹窗不出视口，两栏退回单栏。截图留证。
    await page.setViewportSize({ width: 560, height: 820 });
    const narrow = await openAllLayouts(page);
    const box = await narrow.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(560);
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath('my-layouts-narrow.png') });
  });
});
