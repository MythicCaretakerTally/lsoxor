// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：用真实 Gamma / CLOB 数据走一遍预测市场。
 *
 * 不 mock 目录/历史/结算：搜索 Presidential 事件 → 选候选 → 图表切到
 * POLYMARKET，面板/legend/叠加都读原始价格，结算倒计时来自 provider 的
 * profile。公共端点慢，所以这条故事给足超时。
 */
import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

test.describe('US-16 预测市场真实数据', () => {
  test('搜索 Presidential 事件并选候选，看到真实价格与叠加', async ({ page }, testInfo) => {
    test.setTimeout(600_000);
    await page.setViewportSize({ width: 1920, height: 1080 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));

    await openChartTabs(page);
    await page.waitForTimeout(5_000);

    const symbolButton = page.locator('.vela-widget-symbol').first();
    await expect(symbolButton).toBeVisible({ timeout: 20_000 });
    await symbolButton.click();

    const dialog = page.getByTestId('batch-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    const predictionTab = dialog.getByRole('button', { name: /Predict/i }).first();
    if (await predictionTab.count()) await predictionTab.click();
    const input = dialog.getByTestId('batch-input');
    await input.fill('Presidential');
    await page.waitForTimeout(8_000);

    const eventRow = dialog.locator('.dsh-invest-watchlist-add-row').filter({ hasText: /Presidential/i }).first();
    await expect(eventRow).toBeVisible({ timeout: 60_000 });
    await eventRow.click();
    await page.waitForTimeout(1_500);
    const candidate = dialog.locator('.dsh-invest-watchlist-add-venue').first();
    await expect(candidate).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('01-live-event.png'), fullPage: true });
    await candidate.click();

    await expect(page.locator('.dsh-invest-chart-root[data-chart-state="ready"]')).toHaveCount(1, { timeout: 90_000 });
    const panel = page.getByTestId('prediction-panel');
    await expect(panel).toBeVisible({ timeout: 60_000 });
    await expect(panel.getByTestId('prediction-picker')).toHaveCount(0);
    await expect(page.getByText('Prediction Market', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    expect(await panel.evaluate((element) => getComputedStyle(element).userSelect)).toBe('text');
    await expect(panel.getByTestId('prediction-question')).not.toBeEmpty({ timeout: 60_000 });
    await expect(panel.getByTestId('prediction-price')).not.toHaveText('—', { timeout: 90_000 });
    await expect(panel.getByTestId('prediction-resolution')).not.toHaveText(/resolution date unknown|结算时间未知/, { timeout: 60_000 });
    await expect(page.getByTestId('prediction-legend')).toBeVisible({ timeout: 90_000 });
    await expect(panel.getByTestId('prediction-outcome').first()).toBeVisible({ timeout: 30_000 });

    // 7 条 sibling 历史要逐条过 CLOB 的 2.2s 节流，叠加比面板晚一截。
    await page.waitForTimeout(45_000);
    await page.mouse.move(20, 20);
    await page.screenshot({ path: testInfo.outputPath('02-live-polymarket.png'), fullPage: true });
    expect(errors).toEqual([]);
  });
});
