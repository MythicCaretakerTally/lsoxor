// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 3：human-approval 下，下单先停下来等人。
 *
 * 行为轨迹：进交易 → 建 Strategy/Executor Session（human-approval，paper 执行器 + 起始资金）
 * → 在 dock 的下单票据里下单 → 看到「等待确认」→ 点「批准」→ 订单提交。
 */

import { expect, test } from '@playwright/test';
import {
  createStrategy, createExecutorSession, openManualOrder, openTrading,
  startExecutorSession, unique,
} from '../../support/trading.ts';

test.describe('US-3 人工审批', () => {
  test('下单暂停，批准后继续', async ({ page }, testInfo) => {
    await openTrading(page);
    const strategy = await createStrategy(page, unique('e2e-pf'), 'E2E Approval');
    await createExecutorSession(page, 'E2E Approval Executor Session', 'human-approval', { executorId: 'paper:binance:spot', cash: '10000' }, strategy);
    await startExecutorSession(page);

    await openManualOrder(page);
    await page.locator('[data-ticket-qty]').fill('0.001');
    await page.locator('[data-ticket-price]').fill('10000');
    await expect(page.locator('[data-ticket-submit]')).toBeEnabled({ timeout: 15_000 });
    await page.locator('[data-ticket-submit]').click();
    const panel = page.locator('[data-approval-panel]');
    await expect(panel).toContainText(/等待确认|Waiting for approval/i, { timeout: 15_000 });
    await page.locator('[data-approval-action="allow"]').click();

    await expect(page.locator('.dsh-invest-trade-root')).toContainText(/已批准|订单已提交|成交|Approved|Order submitted|fill/i, { timeout: 15_000 });
    await page.screenshot({ path: testInfo.outputPath('us3-approval.png'), fullPage: true });
  });
});
