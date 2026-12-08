// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 6：宿主切到中文，Vela 图表自己的界面也跟着换。
 *
 * 行为轨迹：打开图表（干净 profile 是英文）→ 看到 Vela 的英文图例/范围条
 * → 打开宿主设置切中文 → Vela 的图例、范围条与顶栏按钮原地变中文
 * → 切回英文。
 *
 * 为什么断言 Vela 根元素的 `lang` 而不是只截图：`lang` 只能由 Vela 的
 * `setLocale()` 写入，证明的是「本插件把宿主语言送进了 Vela」，而不是
 * 「我们自己的面板恰好也是中文」。
 */

import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';
import { openSettings, restorePreferences } from '../../support/watchlist.ts';

test.describe('US-6 Vela 图表跟随宿主语言', () => {
  test('英文 → 中文：图例、范围条与顶栏按钮都换语言', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const chart = page.locator('.dsh-invest-chart-canvas');
    await openChartTabs(page);
    await expect(chart.locator('[lang="en"]').first()).toBeAttached({ timeout: 30_000 });
    const visible = (locator: ReturnType<typeof chart.getByText>) => locator.filter({ visible: true });
    await expect(visible(chart.getByText('Volume', { exact: true })).first()).toBeVisible({ timeout: 30_000 });
    await expect(visible(chart.getByText('ALL', { exact: true })).first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('charts-language-en.png'), fullPage: true });

    try {
      await openSettings(page, test);
      await page.getByRole('dialog').getByRole('button', { name: /英语|English/ }).first().click();
      await page.getByText('中文', { exact: true }).first().click();
      await page.keyboard.press('Escape');

      await expect(chart.locator('[lang="zh-Hans"]').first()).toBeAttached({ timeout: 30_000 });
      await expect(visible(chart.getByText('成交量', { exact: true })).first()).toBeVisible();
      await expect(visible(chart.getByText('全部', { exact: true })).first()).toBeVisible();
      // 顶栏按钮的 aria-label 也来自 Vela 的文案包。
      await expect(chart.getByRole('button', { name: '指标' }).filter({ visible: true }).first()).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('charts-language-zh.png'), fullPage: true });
    } finally {
      await restorePreferences(page);
    }
  });
});
