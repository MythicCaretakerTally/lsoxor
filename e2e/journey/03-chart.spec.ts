// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 J3：看盘。
 *
 * 打开投资 tab 的默认图：K 线画出来、没有「数据源不可用」的死屏；把周期从 1h
 * 切到 4h，图上的周期标识真的跟着换（不是只改了按钮的选中态）。
 *
 * 文档落盘由 `e2e/packages/chart` 覆盖：那条需要等 4h 数据回来才触发 `onMarketChange`，
 * 放在新用户路径里会被上游行情拖成假失败。
 */
import { expect, test } from '@playwright/test';
import { openChart } from '../support/trading.ts';

test.describe('US-43 看盘', () => {
  test('K 线画出来，切周期后图上跟着换', async ({ page }, testInfo) => {
    const root = await openChart(page);
    await expect(root).toBeVisible({ timeout: 30_000 });
    await expect(root.locator('canvas').first()).toBeVisible({ timeout: 30_000 });

    // 没有把「图起不来」画成一块死屏。
    await expect(root).not.toContainText(/数据源不可用|图表无法启动|Data source unavailable|Chart could not start/);

    /*
     * 工具栏在 1h 与 4h 之间切；当前档的按钮没有 "Switch timeframe to" 前缀，
     * 图例里写的是 `BTC/USDT · 1h`。故事不假设当前停在 1h（上一个故事可能留在
     * 4h），切到另一档再验证图例。
     */
    const current = (await root.innerText()).includes('· 4h') ? '4h' : '1h';
    const next = current === '4h' ? '1h' : '4h';
    await page.getByRole('button', { name: new RegExp(`Switch timeframe to ${next}|切换到 ${next}`) }).first().click();
    await expect(root).toContainText(new RegExp(`· ${next}`), { timeout: 20_000 });

    await page.screenshot({ path: testInfo.outputPath('journey-chart.png'), fullPage: true });
  });
});
