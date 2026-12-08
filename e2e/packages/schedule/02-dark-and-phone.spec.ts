// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 事件提醒:深色主题、面板全屏与 390px。
 *
 * 详情与编辑器都是页面栈里的一页,所以窄屏下不该再有「检查器接在列表下面」的堆叠。
 *
 * @module e2e/packages/schedule/02-dark-and-phone
 */

import { expect, test } from '@playwright/test';
import {
  back,
  eventAlertSurface,
  openEventAlerts,
  openEventEditor,
  openTask,
  resetOwnTasks,
  saveTask,
  taskSurface,
  unique,
} from './helpers.ts';

test.describe('US-93 事件提醒:深色与窄屏', () => {
  test('深色详情页有执行历史;全屏不拉宽;390px 里详情与编辑都是独立一页', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ colorScheme: 'dark' });
    await openEventAlerts(page);
    await resetOwnTasks(page);

    const title = unique('Nightly review');
    await openEventEditor(page);
    await saveTask(page, { title, query: '收盘异动', sources: ['e2e:fake'], keywords: '收盘' });
    await expect(page.locator('.dsh-invest-schedule-row[data-own="true"]', { hasText: title }))
      .toBeVisible({ timeout: 20_000 });

    const task = await openTask(page, title);
    await task.getByRole('button', { name: /^Run now$|^立即执行$/ }).click();
    await expect(task.locator('.dsh-invest-schedule-run')).toHaveCount(1, { timeout: 30_000 });
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('event-alert-dark-detail.png'), fullPage: true });

    // 面板全屏:详情页内容有上限,不跟着铺到 1440。
    await page.locator('[data-sidebar-right-mode="fullscreen"]').click();
    await page.waitForTimeout(500);
    await expect(taskSurface(page)).toBeVisible();
    const width = await taskSurface(page).locator('.dsh-invest-schedule-detail').evaluate((node) => node.getBoundingClientRect().width);
    expect(width).toBeLessThan(820);
    await page.mouse.move(10, 10);
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('event-alert-wide.png'), fullPage: true });
    await page.locator('[data-sidebar-right-mode="push"]').click();
    await page.waitForTimeout(350);

    await page.setViewportSize({ width: 390, height: 900 });
    await page.waitForTimeout(350);
    await expect(taskSurface(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('event-alert-phone-detail.png'), fullPage: true });

    await back(page);
    await expect(eventAlertSurface(page)).toBeVisible();
    await page.waitForTimeout(350);
    await page.screenshot({ path: testInfo.outputPath('schedule-phone-board.png'), fullPage: true });

    await openTask(page, title);
    await taskSurface(page).getByTestId('schedule-task-edit').click();
    await expect(page.getByTestId('schedule-editor-page')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath('schedule-phone-form.png'), fullPage: true });
  });
});
