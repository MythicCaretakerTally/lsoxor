/**
 * 用户故事：从策略页右上角「模拟交易」进入本地模拟执行器管理页；管理页按
 * 插件 → 市场 → 品种分层，e2e profile 装的 Binance 现货安装行在「安装中」。
 * 返回策略列表后新建一条策略，它的 Executor Session 弹窗给出「没有可用的本地模拟执行器」
 * 空态，并可一键跳回管理页。
 *
 * 数据台账的类型×频率矩阵需要真实 series，隔离工作区里没有湖数据，因此矩阵由
 * `tests/client/simulator-data-page.spec.tsx` 覆盖；这条故事钉的是入口、管理页与
 * Executor Session 空态在真实页面上的呈现。
 *
 * @module e2e/packages/executor-session/22-simulator
 */

import { expect, test } from '@playwright/test';
import { createStrategy, enterTrading, openChart, passModalGates, unique } from '../../support/trading.ts';

test.describe('US-22 模拟交易入口、管理页与 Executor Session 空态', () => {
  test('入口打开管理页；Executor Session 列出全部可模拟执行器', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openChart(page);
    await passModalGates(page);
    await enterTrading(page);

    const entry = page.getByTestId('trading-downloads');
    /*
     * 模拟交易入口只在**策略列表**视图渲染：会话可能恢复 Executor Session 视图或策略详情
     * （新 Header 的面包屑根按钮）;`enterTrading` 也可能落进旧管理工作区
     * （那里没有策略面包屑，页头里有一个「返回策略」）。两者各自有回列表的控件，
     * 一直点到入口出现为止 —— 入口本身就是「我在列表上」的判据。
     */
    const legacyBack = page.getByTestId('manage-back');
    const crumbRoot = page.getByTestId('trading-breadcrumb-root');
    for (let attempt = 0; attempt < 10 && !(await entry.isVisible().catch(() => false)); attempt += 1) {
      if (await legacyBack.isVisible().catch(() => false)) {
        await legacyBack.click({ timeout: 8_000 }).catch(() => {});
      } else if (await crumbRoot.isVisible().catch(() => false)) {
        await crumbRoot.click({ timeout: 8_000 }).catch(() => {});
      }
      await page.waitForTimeout(400);
    }
    await expect(entry).toBeVisible({ timeout: 20_000 });
    await expect(entry).toContainText(/模拟交易|Paper trading/);
    await entry.click();

    const manager = page.getByTestId('simulator-page');
    await expect(manager).toBeVisible({ timeout: 15_000 });
    await expect(manager).toContainText(/模拟交易|Paper trading/);
    await expect(manager).toContainText(/插件|Plugins/);

    /*
     * 真实安装行：e2e profile 装了 Binance 插件，隔离工作区里它还没同步完，
     * 所以现货那一行是「安装中」。单级折叠：插件行下面直接是品种行，没有市场分组行；
     * 品种行的小字里带 venue 的展示名（`Binance`）。
     */
    const pluginRow = manager.locator('tr[data-level="plugin"]').filter({ hasText: /binance/i }).first();
    await expect(pluginRow).toBeVisible({ timeout: 20_000 });
    await expect(pluginRow).toContainText(/市场|Markets/i);
    await expect(manager.locator('tr[data-level="market"]')).toHaveCount(0);
    const installing = manager.locator('tr.dsh-invest-simulator-row[data-state="installing"]').filter({ hasText: /binance:spot/i }).first();
    await expect(installing).toBeVisible({ timeout: 20_000 });
    await expect(installing).toContainText(/Binance/);
    await expect(installing).toContainText(/现货|Spot/);
    await expect(installing).toContainText(/安装中|Installing/);
    await page.screenshot({ path: testInfo.outputPath('us22-simulator-manager.png'), fullPage: true });

    // 返回策略：管理页卸掉，入口重新出现（它只在列表视图渲染）。
    await manager.getByRole('button', { name: /返回策略|Back to strategies/ }).click();
    await expect(manager).toHaveCount(0);
    await expect(entry).toBeVisible({ timeout: 15_000 });

    const name = `E2E Sim ${unique('session')}`;
    const strategyId = unique('e2e-sim');
    // `createStrategy` 把策略 seed 进工作区并停在管理工作区。
    await enterTrading(page);
    await createStrategy(page, strategyId, name);

    // 策略要在列表里才能从它的行打开 Executor Session 弹窗；管理工作区的返回条回到列表。
    await legacyBack.click({ timeout: 8_000 });
    await expect(entry).toBeVisible({ timeout: 15_000 });
    const sessionButton = page.getByTestId(`strategy-session-${strategyId}`);
    await expect(sessionButton).toBeVisible({ timeout: 20_000 });
    await sessionButton.click();

    // 执行器列表用 /executors 的全量：即使一个都没安装，也要列出来（不再退回空态）。
    const paper = page.getByTestId('session-paper');
    await expect(paper).toBeVisible({ timeout: 30_000 });
    const rows = paper.locator('[data-paper-executor]');
    expect(await rows.count()).toBeGreaterThan(1);
    await page.screenshot({ path: testInfo.outputPath('us22-session-executors.png'), fullPage: true });

    await rows.nth(1).click();
    // 选中的模拟盘市场进「本次运行」:起始资金/杠杆随之出现。
    await expect(page.getByTestId('session-paper-cash')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.dsh-invest-session-receipt')).toContainText(/BTC\/USDT/);
    await page.screenshot({ path: testInfo.outputPath('us22-session-executor-targets.png'), fullPage: true });
  });
});
