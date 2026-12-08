// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 9：设置对话框的两个数据/交易分区。
 *
 * 行为轨迹：打开图表 → 设置 → 确认不再有「金融数据」→ 交易账户页是交易所连接
 * → 提供商配置页打开选择器搜索 binance → 选中后出现字段与「插件详情」入口。
 *
 * 断言的是分区与交互的**结果**（分区数、表单、选中项），不是内部状态。
 */

import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

test.describe('US-9 设置里的数据与交易分区', () => {
  test('六个分区、交易所连接在交易账户、提供商选择器可搜索', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await openChartTabs(page);
    await page.locator('.dsh-invest-chart-settings').click();
    const dialog = page.locator('.dsh-invest-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    // 等入场动画结束再截图，否则半透明的一帧会被当成「对话框玻璃面」。
    await page.waitForTimeout(400);

    // 金融数据分区已经移除；剩下的六个分区顺序稳定。
    await expect(dialog.getByRole('tab')).toHaveCount(6);
    await expect(dialog.getByRole('tab', { name: /金融数据|Market data/i })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('prefs-tabs.png'), fullPage: true });

    // 交易账户页：交易所连接表单 + 已连接列表；没有「保存」footer。
    await dialog.getByRole('tab', { name: /交易账户|Trading accounts/i }).first().click();
    await expect(dialog.getByTestId('exchange-id')).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByTestId('exchange-id').locator('option').first()).toBeAttached({ timeout: 30_000 });
    await expect(dialog.getByText(/正在读取交易状态|Loading trading state/)).toHaveCount(0);
    await expect(dialog.locator('.dsh-invest-exchange-list-head')).toBeVisible();
    await expect(dialog.locator('.dsh-invest-dialog-footer')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('prefs-trading-tab.png'), fullPage: true });

    // 提供商配置页：选择器默认有值；打开后搜索 binance 并选中。
    await dialog.getByRole('tab', { name: /提供商配置|Provider settings/i }).first().click();
    const trigger = dialog.getByTestId('provider-config-picker-trigger');
    /*
     * ccxt 的发现 + 一百多个 provider 配置的首次读取可能与启动期抢时间；客户端
     * 10s 超时后界面会给出重试。这里点掉重试，别让一次慢启动变成故事失败。
     */
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (await trigger.isVisible().catch(() => false)) break;
      const retry = dialog.getByRole('button', { name: /重试|Retry/i }).first();
      if (await retry.count()) await retry.click().catch(() => {});
      await page.waitForTimeout(1_000);
    }
    await expect(trigger).toBeVisible({ timeout: 30_000 });
    await trigger.click();
    const search = page.getByTestId('provider-config-search');
    await expect(search).toBeVisible();
    await search.fill('binance');
    const option = page.getByTestId('provider-config-picker-option-binance');
    await expect(option).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('prefs-provider-picker.png'), fullPage: true });

    await option.click();
    await expect(dialog.getByTestId('provider-config-form-apiKey')).toBeVisible();
    await expect(dialog.getByTestId('provider-config-open-plugin')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('prefs-provider-selected.png'), fullPage: true });

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});
