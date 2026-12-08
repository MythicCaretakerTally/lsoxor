// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：在左上角布局菜单里改当前布局的名字。
 *
 * 轨迹：打开布局菜单 → 重命名 → 菜单收起、弹出宿主改名弹窗 → 输入框带着旧名字
 * 并全选 → 输入新名字 → 点保存 → 标签页与磁盘上的名字一起变；再进一次 → 清空
 * 名字仍可保存，标签回到标的默认名；再进一次 → Esc 取消，不改任何东西。
 *
 * 这条故事盯的是「点了重命名却开始改搜索词」「鼠标找不到保存」「改到一半切走
 * 却把名字写错布局」这三类只在真实页面里才看得出来的问题。
 *
 * @module e2e/packages/chart/layout-rename
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openChartTabs, openMenu } from '../../support/chart.ts';

/** 这次运行的工作区（由 scripts/e2e.mjs 注入）。 */
function workspace(): string {
  const dir = process.env.DSH_E2E_WORKSPACE;
  if (dir === undefined || dir === '') throw new Error('DSH_E2E_WORKSPACE is not set');
  return dir;
}

/** 改名弹窗（宿主 Modal，portal 到 body）。 */
function renameDialog(page: Page) {
  return page.getByRole('dialog').filter({ has: page.getByTestId('chart-tab-rename-input') });
}

test.describe('US 布局菜单改名', () => {
  test('重命名：菜单收起点开弹窗、留空跟随标的、保存与清空', async ({ page }, testInfo) => {
    await openChartTabs(page);
    const active = page.locator('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]');
    const slug = await active.getAttribute('data-slug');
    expect(slug).not.toBeNull();
    const oldName = (await active.locator('.dsh-invest-chart-tab-label').textContent())?.trim() ?? '';
    expect(oldName).not.toBe('');

    const menu = await openMenu(page);
    await menu.locator('[data-role="rename"]').click();

    // 菜单收起，改名交给宿主弹窗；输入框聚焦且旧名字整段选中。
    await expect(page.locator('.dsh-invest-workspace-popover')).toHaveCount(0, { timeout: 10_000 });
    const dialog = renameDialog(page);
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    const input = page.getByTestId('chart-tab-rename-input');
    await expect(input).toBeFocused();
    // 这张图跟着标的走：输入框留空，留空状态由占位提示表达。
    expect(await input.inputValue()).toBe('');
    await expect(input).toHaveAttribute('placeholder', /留空|Leave blank/);
    // 弹窗有淡入动画；等它稳定再截，否则截到半透明的一层。
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('charts-menu-rename-dialog.png'), fullPage: true });

    const renamed = `E2E 布局改名 ${Date.now()}`;
    await input.fill(renamed);
    await page.getByTestId('chart-tab-rename-save').click();

    // 保存即关闭弹窗；标签页换成新名字。
    await expect(dialog).toHaveCount(0, { timeout: 10_000 });
    await expect(active).toContainText(renamed, { timeout: 15_000 });
    await page.screenshot({ path: testInfo.outputPath('charts-menu-rename-saved.png'), fullPage: true });

    // 磁盘上的 chart.json 也改了名字，不只是界面上的一层。
    const raw = await readFile(join(workspace(), '.dsh', 'invest', 'charts', slug!, 'chart.json'), 'utf8');
    expect(JSON.parse(raw).name).toBe(renamed);

    // 再进一次：显式名字被预填并整段选中；清空仍可保存，标签回到标的默认名。
    const menu2 = await openMenu(page);
    await menu2.locator('[data-role="rename"]').click();
    const input2 = page.getByTestId('chart-tab-rename-input');
    await expect(input2).toHaveValue(renamed);
    const selection = await input2.evaluate((element) => {
      const field = element as HTMLInputElement;
      return { start: field.selectionStart, end: field.selectionEnd, length: field.value.length };
    });
    expect(selection.start).toBe(0);
    expect(selection.end).toBe(selection.length);
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('charts-menu-rename-prefilled.png'), fullPage: true });
    await input2.fill('');
    await expect(input2).toHaveAttribute('placeholder', /留空|Leave blank/);
    const save2 = page.getByTestId('chart-tab-rename-save');
    await expect(save2).toBeEnabled();
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('charts-menu-rename-empty.png'), fullPage: true });
    await save2.click();
    await expect(dialog).toHaveCount(0, { timeout: 10_000 });
    await expect(active.locator('.dsh-invest-chart-tab-label')).toHaveText(oldName, { timeout: 15_000 });
    const cleared = await readFile(join(workspace(), '.dsh', 'invest', 'charts', slug!, 'chart.json'), 'utf8');
    expect(JSON.parse(cleared).name).toBe('');

    // 再进一次：自动跟随的图输入框为空；Esc 取消不落盘，菜单不会自己冒回来。
    const menu3 = await openMenu(page);
    await menu3.locator('[data-role="rename"]').click();
    const input3 = page.getByTestId('chart-tab-rename-input');
    await expect(input3).toHaveValue('');
    await input3.fill('不要保存的名字');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10_000 });
    await expect(active.locator('.dsh-invest-chart-tab-label')).toHaveText(oldName);
    await expect(page.locator('.dsh-invest-workspace-popover')).toHaveCount(0);
  });
});

test.describe('US 布局菜单改名 · 深色', () => {
  test.use({ colorScheme: 'dark' });

  test('深色下改名弹窗、留空提示与保存按钮仍可读', async ({ page }, testInfo) => {
    await openChartTabs(page);
    await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(true);
    const menu = await openMenu(page);
    await menu.locator('[data-role="rename"]').click();

    const dialog = renameDialog(page);
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    const input = page.getByTestId('chart-tab-rename-input');
    await expect(input).toBeFocused();
    await input.fill('');
    await expect(input).toHaveAttribute('placeholder', /留空|Leave blank/);

    const contrast = await input.evaluate((element) => {
      const field = element as HTMLInputElement;
      const save = document.querySelector<HTMLElement>('[data-testid="chart-tab-rename-save"]')!;
      const card = field.closest<HTMLElement>('[role="dialog"]')!;
      const style = getComputedStyle(field);
      return {
        borderWidth: style.borderTopWidth,
        borderColor: style.borderTopColor,
        cardBackground: getComputedStyle(card).backgroundColor,
        saveBackground: getComputedStyle(save).backgroundColor,
        saveColor: getComputedStyle(save).color,
      };
    });
    expect(contrast.borderWidth).toBe('1px');
    expect(contrast.borderColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(contrast.cardBackground).not.toBe('rgb(255, 255, 255)');
    expect(contrast.saveBackground).not.toBe(contrast.saveColor);
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('charts-menu-rename-dark.png'), fullPage: true });
  });
});
