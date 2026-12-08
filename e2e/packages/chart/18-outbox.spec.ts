// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：图表页顶栏的「提醒」按钮打开 outbox 消息中心。
 *
 * 主图页不再使用 Vela 自带的 alerts 铃铛，换成核心的 `dsh-invest.outbox`
 * 动作；这里同时证明「只剩一个铃铛」与「点开的是消息列表」。
 *
 * @module e2e/packages/chart/outbox
 */

import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

test.describe('US-94 图表页提醒入口', () => {
  test('顶栏铃铛把消息页压进宿主页面栈,返回键关掉', async ({ page }, testInfo) => {
    test.slow();
    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-chart-canvas .vela-workspace')).toBeVisible({ timeout: 20_000 });

    // 默认侧栏宽度下 Vela 会切手机 chrome；全屏走桌面顶栏，按钮才是稳定的。
    const fullscreen = page.getByRole('button', { name: /^(Fullscreen|全屏)$/ }).first();
    await expect(fullscreen).toBeVisible({ timeout: 10_000 });
    await fullscreen.click();
    await page.waitForTimeout(600);

    const canvas = page.locator('.dsh-invest-chart-canvas:visible').last();
    await expect(canvas.locator('.vela-workspace')).toBeVisible({ timeout: 20_000 });
    const alerts = canvas.getByRole('button', { name: /^(Alerts|提醒)$/ });
    // Vela 内置铃铛已被替换：整张图只剩一个「提醒」。
    await expect(alerts).toHaveCount(1, { timeout: 10_000 });
    await alerts.click();

    const pageStack = page.locator('.dsh-invest-page-stack');
    const panel = page.getByTestId('outbox-page');
    await expect(panel).toBeVisible({ timeout: 10_000 });
    await expect(pageStack).toContainText(/^(Messages|消息)/);
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('chart-outbox.png') });

    await page.locator('.dsh-invest-page-back').click();
    await expect(panel).toBeHidden();
  });
});
