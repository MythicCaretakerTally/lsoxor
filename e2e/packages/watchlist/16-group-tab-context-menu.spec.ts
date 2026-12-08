// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 16：自选分组页签的右键菜单。
 *
 * seed 两个分组，右键页签验证菜单内容、目标高亮与不切组，再走重命名、上移、删除、
 * 键盘（Shift+F10）与 390px 触屏长按。
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import {
  openSettings,
  openWatchlist,
  restorePreferences,
  seedWatchlist,
  surface,
} from '../../support/watchlist.ts';

const GROUP_MENU = '.dsh-invest-watchlist-groupmenu';

test.describe('US-24 自选分组页签右键菜单', () => {
  test.beforeEach(async ({ page }) => {
    await openChart(page);
    await seedWatchlist(page, {
      groups: [
        { id: 'g-core', name: '核心持仓', parentId: null, order: 0, color: 'accent' },
        { id: 'g-trend', name: '趋势', parentId: null, order: 1, color: 'blue' },
      ],
      items: [
        { id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 },
        { id: 'i-eth', venue: 'binance', ticker: 'ETHUSDT', family: 'spot', groupId: 'g-trend', order: 0, addedAt: 1 },
      ],
    });
    await openWatchlist(page);
  });

  test('右键页签：菜单内容、目标高亮、当前分组不变', async ({ page }, testInfo) => {
    const panel = surface(page);
    const tab = panel.getByTestId('group-tab-g-core');
    await tab.click({ button: 'right' });

    const menu = page.locator(GROUP_MENU);
    await expect(menu).toBeVisible();
    await expect(menu).toContainText(/核心持仓 · 1/);
    for (const name of [/重命名…|Rename…/, /颜色|Color/, /上移|Move up/, /下移|Move down/, /分享|Share/, /删除分组|Delete group/, /管理自选分组|Manage groups/]) {
      await expect(menu.getByRole('menuitem', { name })).toBeVisible();
    }
    // 右键不切组：当前仍是「全部」。
    await expect(panel.getByTestId('group-tab-all')).toHaveAttribute('aria-selected', 'true');
    await expect(tab).toHaveAttribute('data-tab-menu-target', 'true');
    await page.screenshot({ path: testInfo.outputPath('us24-context-menu.png'), fullPage: true });

    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(tab).toBeFocused();
  });

  test('菜单里重命名：弹窗预填并写回页签', async ({ page }, testInfo) => {
    const panel = surface(page);
    await panel.getByTestId('group-tab-g-core').click({ button: 'right' });
    await page.locator(GROUP_MENU).getByRole('menuitem', { name: /重命名…|Rename…/ }).click();

    const dialog = page.getByRole('dialog', { name: /重命名分组|Rename group/ });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS('opacity', '1');
    const input = dialog.getByTestId('group-dialog-input');
    await expect(input).toHaveValue('核心持仓');
    await expect(input).toBeFocused();
    await input.fill('我的核心');
    await page.screenshot({ path: testInfo.outputPath('us24-rename-dialog.png') });
    await dialog.getByTestId('group-dialog-create').click();
    await expect(dialog).toBeHidden();
    await expect(panel.getByTestId('group-tab-g-core')).toContainText('我的核心');
  });

  test('菜单里上移：分组顺序写回', async ({ page }) => {
    const panel = surface(page);
    await panel.getByTestId('group-tab-g-trend').click({ button: 'right' });
    await page.locator(GROUP_MENU).getByRole('menuitem', { name: /上移|Move up/ }).click();
    await expect
      .poll(async () => panel.getByTestId('group-tabs').locator('[role="tab"]').evaluateAll(
        (nodes) => nodes.map((node) => node.getAttribute('data-group-id'))
          .filter((id) => id?.startsWith('g-') === true),
      ))
      .toEqual(['g-trend', 'g-core']);
  });

  test('菜单里删除：确认后分组与成员一起消失', async ({ page }, testInfo) => {
    const panel = surface(page);
    await panel.getByTestId('group-tab-g-core').click({ button: 'right' });
    await page.locator(GROUP_MENU).getByRole('menuitem', { name: /删除分组|Delete group/ }).click();

    const dialog = page.getByRole('dialog', { name: /删除分组|Delete group/ });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS('opacity', '1');
    await expect(dialog).toContainText(/核心持仓/);
    await expect(dialog).toContainText(/1/);
    await page.screenshot({ path: testInfo.outputPath('us24-delete-confirm.png') });
    await dialog.getByTestId('group-delete-confirm').click();
    await expect(dialog).toBeHidden();
    await expect(panel.getByTestId('group-tab-g-core')).toHaveCount(0);
    await expect(panel.getByTestId('group-tab-g-trend')).toBeVisible();
  });

  test('键盘 Shift+F10 打开、Esc 关闭并回焦点', async ({ page }, testInfo) => {
    // 指针离开导航栏，免得导航悬停浮层跟着打开。
    await page.mouse.move(700, 500);
    const panel = surface(page);
    const tab = panel.getByTestId('group-tab-g-trend');
    await tab.focus();
    await page.keyboard.press('Shift+F10');
    const menu = page.locator(GROUP_MENU);
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /重命名…|Rename…/ })).toBeFocused();
    await page.waitForTimeout(150);
    await page.screenshot({ path: testInfo.outputPath('us24-keyboard-menu.png'), fullPage: true });
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(tab).toBeFocused();
  });

  test('深色下菜单与目标高亮仍可读', async ({ page }, testInfo) => {
    await openSettings(page, test);
    await page.getByRole('button', { name: /深色|Dark/ }).click();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    try {
      const panel = surface(page);
      await panel.getByTestId('group-tab-g-trend').click({ button: 'right' });
      const menu = page.locator(GROUP_MENU);
      await expect(menu).toBeVisible();
      const background = await menu.evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(background).not.toBe('rgb(255, 255, 255)');
      await page.screenshot({ path: testInfo.outputPath('us24-menu-dark.png'), fullPage: true });
      await page.keyboard.press('Escape');
    } finally {
      await restorePreferences(page);
    }
  });

  test('390px 触屏长按打开，页签不被选中', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const panel = surface(page);
    const tab = panel.getByTestId('group-tab-g-trend');
    const box = await tab.boundingBox();
    if (box === null) throw new Error('tab has no box');
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await tab.dispatchEvent('pointerdown', {
      pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, buttons: 1, ...point,
    });
    await page.waitForTimeout(700);
    await tab.dispatchEvent('pointerup', {
      pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, buttons: 0, ...point,
    });

    const menu = page.locator(GROUP_MENU);
    await expect(menu).toBeVisible();
    await expect(panel.getByTestId('group-tab-all')).toHaveAttribute('aria-selected', 'true');
    const card = await menu.boundingBox();
    expect(card).not.toBeNull();
    expect(card!.x).toBeGreaterThanOrEqual(0);
    expect(card!.x + card!.width).toBeLessThanOrEqual(390);
    await page.screenshot({ path: testInfo.outputPath('us24-touch-menu-390.png'), fullPage: true });
  });
});
