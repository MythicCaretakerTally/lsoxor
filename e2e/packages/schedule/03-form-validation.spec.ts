// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 事件提醒:编辑器里的校验与事件字段。
 *
 * 校验失败留在表单里(错误行贴着保存键),不把页面顶部的提示条当表单错误。
 *
 * @module e2e/packages/schedule/03-form-validation
 */

import { expect, test } from '@playwright/test';
import { editorSurface, eventAlertSurface, openEventAlerts, openEventEditor } from './helpers.ts';

test.describe('US-94 事件提醒:表单校验', () => {
  test('空表单保存给出表单内错误;事件字段与坏节奏都被指出', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await openEventAlerts(page);
    const editor = await openEventEditor(page);

    await editor.getByRole('button', { name: /^Save$|^保存$/ }).click();
    const error = editor.locator('.dsh-invest-schedule-form-error');
    await expect(error).toBeVisible();
    await expect(error).toContainText(/required|必填/);
    await page.screenshot({ path: testInfo.outputPath('schedule-form-error.png'), fullPage: true });

    // 事件字段是默认表单：查询、节奏、来源、判定与投递都在。
    await expect(editor.locator('[data-field="query"]')).toBeVisible();
    await expect(editor.locator('[data-field="event-every"]')).toBeVisible();
    await expect(editor.locator('[data-field="event-lookback"]')).toBeVisible();
    await expect(editor.locator('[data-source="e2e:fake"]')).toBeVisible();
    await expect(editor.locator('[data-field="keywords"]')).toBeVisible();
    await expect(editor.locator('[data-field="judge-prompt"]')).toBeVisible();
    await expect(editor.getByTestId('session-targets')).toBeVisible();

    // 节奏填 0：客户端 schema 直接指出字段。
    await editor.locator('[data-field="title"]').fill('Bad cadence');
    await editor.locator('[data-field="query"]').fill('测试');
    await editor.locator('[data-field="event-every"]').fill('0');
    await editor.getByRole('button', { name: /^Save$|^保存$/ }).click();
    await expect(error).toContainText(/every|spec/i);
    await page.screenshot({ path: testInfo.outputPath('schedule-form-bad-cadence.png'), fullPage: true });

    await editor.getByRole('button', { name: /^Cancel$|^取消$/ }).click();
    await expect(editorSurface(page)).toHaveCount(0);
    await expect(eventAlertSurface(page)).toBeVisible();
  });
});
