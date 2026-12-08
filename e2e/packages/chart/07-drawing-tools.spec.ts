// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：图表页的画线工具默认收起，右上角的铅笔一起开关它和撤销/重做。
 *
 * 这里证明的是**两条 Vela 接口真的接通了**：左侧画线栏走
 * `chart.drawings.showToolbar()`（gutter 跟着保留/释放），顶栏撤销/重做走
 * `ctx.topbar.setVisible()`。两者都不靠 CSS 显隐，所以断言的是可见性而不是类名。
 *
 * @module e2e/packages/chart/drawing-tools
 */

import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

test.describe('US-7 图表页画线工具开关', () => {
  test('默认收起左侧画线栏与撤销重做,铅笔按钮一起切换', async ({ page }, testInfo) => {
    test.slow();
    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-chart-canvas .vela-workspace')).toBeVisible({ timeout: 20_000 });

    /*
     * 默认右侧栏约 600px 宽时 Vela 可能切进手机 chrome（顶栏退场、底栏接管），
     * 那一档根本没有这颗按钮。全屏把图表放宽到 1440，走的是桌面顶栏。
     */
    const fullscreen = page.getByRole('button', { name: /^(Fullscreen|全屏)$/ }).first();
    await expect(fullscreen).toBeVisible({ timeout: 10_000 });
    await fullscreen.click();
    await page.waitForTimeout(600);

    const canvas = page.locator('.dsh-invest-chart-canvas:visible').last();
    const workspace = canvas.locator('.vela-workspace');
    await expect(workspace).toBeVisible({ timeout: 20_000 });

    // 共享画线栏不再创建:它曾经常驻网格左边缘、所有 cell 共用一条。
    await expect(workspace.locator('.vela-ws-toolbar')).toHaveCount(0);

    // 默认收起:cell 自己的画线栏 + 顶栏撤销/重做都看不见。
    const toolbar = workspace.locator('.vela-dtb').first();
    await expect(toolbar).toBeHidden();
    await expect(workspace.locator('.vela-widget-undo')).toBeHidden();
    await expect(workspace.locator('.vela-widget-redo')).toBeHidden();

    const toggle = canvas.getByRole('button', { name: /画线工具|Drawing tools/ }).first();
    await expect(toggle).toBeVisible({ timeout: 10_000 });
    await toggle.click();
    await expect(toolbar).toBeVisible();
    await expect(workspace.locator('.vela-widget-undo')).toBeVisible();
    await expect(workspace.locator('.vela-widget-redo')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('chart-drawing-tools-shown.png') });

    // 再点一次:两条一起收起,gutter 释放。
    await toggle.click();
    await expect(toolbar).toBeHidden();
    await expect(workspace.locator('.vela-widget-undo')).toBeHidden();
    await expect(workspace.locator('.vela-widget-redo')).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('chart-drawing-tools-hidden.png') });
  });
});
