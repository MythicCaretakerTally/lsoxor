// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 1：从交易页回到投资导航组，打开「资产」。
 *
 * 行为轨迹：进交易页 → 建 Strategy → 建一条 paper Executor Session（不启动，不需要行情）
 * → 点一级导航「资产」→ **直接落在策略切片**（账户切片只收非 paper 账户，这里没有）
 * → 切到账户看空态与「看策略」出口。
 *
 * 断言只看「出现/消失/计数」,不绑定某一刻的权益数字:paper 账户是 Executor Session 的内部账,
 * 不出现在账户切片里;策略切片仍然存在,这正是资产页要展示的东西。
 */

import { expect, test } from '@playwright/test';
import {
  createExecutorSession,
  createStrategy,
  openTrading,
  unique,
} from '../../support/trading.ts';
import { assetsSurface, openAssets } from './helpers.ts';

test.describe('US-1 打开资产页', () => {
  test('默认落在有数据的策略切片,账户空态可读', async ({ page }, testInfo) => {
    const strategyName = 'E2E Assets';
    await openTrading(page);
    await createStrategy(page, unique('e2e-asset'), strategyName);
    await createExecutorSession(page, 'E2E Assets Executor Session', 'full-access', {
      executorId: 'paper:binance:spot',
      cash: '10000',
    });

    const root = await openAssets(page);
    const surface = assetsSurface(page);

    // 页面标题;默认切片跟随数据,并说明为什么。
    await expect(surface).toContainText(/Assets|资产/);
    await expect(surface).toContainText(/No accounts yet\. Showing strategies\.|账户还没数据，已切到策略/);

    // 两个切片入口带着计数,策略是选中的那个。
    const accountTab = surface.getByRole('tab', { name: /Accounts|账户/ });
    const strategyTab = surface.getByRole('tab', { name: /Strategies|策略/ });
    await expect(strategyTab).toHaveAttribute('aria-selected', 'true');
    await expect(accountTab).toContainText('0');
    await expect(strategyTab).toContainText('1');

    // 策略切片:策略名、毛敞口、空持仓;没有持仓时不画空的构成带。
    await expect(surface).toContainText(strategyName);
    await expect(surface).toContainText(/Gross exposure|毛敞口/);
    await expect(surface).toContainText(/No open positions|没有持仓/);
    await expect(surface.locator('.dsh-invest-asset-hero .dsh-invest-asset-stat')).toHaveCount(3);
    await expect(surface.locator('.dsh-invest-asset-band-track')).toHaveCount(0);

    await page.screenshot({ path: testInfo.outputPath('asset-strategy.png'), fullPage: true });

    // 切到账户:空态给一句判断和「看策略」。
    await accountTab.click();
    await expect(surface).toContainText(/No accounts to show|没有可展示的账户/);
    await expect(surface).toContainText(/View strategies|看策略/);
    await expect(surface.getByRole('tab', { name: /Accounts|账户/ })).toHaveAttribute('aria-selected', 'true');

    await page.screenshot({ path: testInfo.outputPath('asset-accounts-empty.png'), fullPage: true });
    await expect(root).toBeVisible();
  });
});
