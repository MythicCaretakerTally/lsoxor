// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 1：账户管理搬进设置后，第一次从投资进入交易。
 *
 * 行为轨迹：打开 DSH → 新会话 → 右侧栏「投资」→ 图表右上角设置 → 交易账户
 * → 看到交易所连接表单与已连接列表 → 关闭设置 → 图表右上角钱包
 * → 交易页，确认交易页只剩只读账户入口。
 */

import { expect, test } from '@playwright/test';
import { closeSettings, enterTrading, openTrading } from '../../support/trading.ts';

test.describe('US-1 从投资进入交易并选择执行器', () => {
  test('设置里选择执行器，交易页只剩只读入口', async ({ page }, testInfo) => {
    const accounts = await openTrading(page, { accounts: true });

    // 用户点开的是「设置 → 交易账户」，不是交易页上的旧账户表单。
    const dialog = page.locator('.dsh-invest-dialog');
    await expect(dialog).toContainText(/交易账户|Trading accounts/);
    await expect(dialog).toContainText(/连接到交易所后|After connecting an exchange/i);
    const tab = dialog.getByRole('tab', { name: /交易账户|Trading accounts/i }).first();
    await expect(tab).toHaveAttribute('aria-selected', 'true');

    // 交易所连接就在「交易账户」页：选交易所、填 Key、探针。
    const exchange = accounts;
    await expect(exchange.getByTestId('exchange-id')).toBeVisible({ timeout: 20_000 });
    await exchange.getByTestId('exchange-id').selectOption('binance');
    await expect(exchange.getByTestId('exchange-mode')).toHaveValue('live');
    await expect(exchange.getByTestId('exchange-api-key')).toBeVisible();
    await expect(exchange.getByTestId('exchange-api-secret')).toBeVisible();
    // 字段带 env 默认值：留空也能探针（会去读 BINANCE_API_KEY / SECRET），所以按钮不是灰的。
    await expect(exchange.getByTestId('exchange-api-key')).toHaveAttribute('placeholder', /BINANCE_API_KEY/);
    await expect(exchange.getByTestId('exchange-probe')).toBeEnabled();
    await exchange.getByTestId('exchange-label').fill('US-1 Binance');
    await exchange.getByTestId('exchange-api-key').fill('e2e-key');
    await exchange.getByTestId('exchange-api-secret').fill('e2e-secret');
    await expect(exchange.getByTestId('exchange-probe')).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('us1-exchange-key.png'), fullPage: true });

    // 关设置、进交易：交易页只保留只读账户选择，不再有创建账户表单。
    await closeSettings(page);
    const root = await enterTrading(page);
    await expect(root).toContainText(/Strategies|策略/i);
    await expect(root.getByTestId('account-create')).toHaveCount(0);
    await expect(root.getByTestId('account-id')).toHaveCount(0);
    await expect(root).toContainText(/创建 Strategy|Create strategy|New strategy/i);

    await page.screenshot({ path: testInfo.outputPath('us1-trading.png'), fullPage: true });
  });
});
