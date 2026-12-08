// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * CCXT 账户走完「建策略 → 建 Executor Session → 启动 → 手工下单」的闭环。
 *
 * Executor Session 页的「开始交易」不再由界面发 start（它只复制 Agent 提示词），所以启动走
 * host 路由，和界面原来的请求同一条；后面的下单/撤单仍然是真实点击。
 *
 * 交易所用 mock ccxt(本地账户/订单簿),所以这条故事不依赖 API Key 与公网;
 * 它证明 ccxt 执行器真的被 Executor Session 选中并执行 place,而不是只出现在下拉里。
 */

import { expect, test } from '@playwright/test';
import {
  closeSettings, createExecutorSession, createStrategy, enterTrading,
  openExchangeTab, openManualOrder, selectRun, startExecutorSession,
} from '../../../support/trading.ts';

test.describe('CCXT 账户下单', () => {
  test('gate 账户在 Executor Session 里提交一笔限价单', async ({ page }, testInfo) => {
    test.setTimeout(180_000);

    // 上一条故事(交易所 Key)会把页面停在设置/图表;从干净页面开始,避免 SPA 恢复的
    // 工作区视图把策略列表换成别的页。
    await page.goto(process.env.DSH_E2E_URL ?? '', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_200);

    const panel = await openExchangeTab(page);
    await panel.getByTestId('exchange-id').selectOption('gate');
    await panel.getByTestId('exchange-label').fill(`E2E Trade ${Date.now().toString(36)}`);
    await panel.getByTestId('exchange-api-key').fill('mock-key');
    await panel.getByTestId('exchange-credential-secret').fill('mock-secret');
    await panel.getByTestId('exchange-probe').click();
    await expect(panel.locator('.dsh-invest-exchange-probe')).toHaveAttribute('data-kind', 'done', { timeout: 30_000 });

    await openExchangeTab(page);
    // 故事共享工作区:只认**这一次**连接派生出的两张卡,不数历史连接。
    const connections = await page.evaluate(async () => (await fetch('/dsh-invest/trading/exchanges')).json()) as {
      connections?: Array<{ id?: string; exchangeId?: string; createdAt?: number }>;
    };
    const latest = [...(connections.connections ?? [])]
      .filter((one) => one.exchangeId === 'gate')
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
    expect(latest?.id).toBeTruthy();
    const state = await page.evaluate(async () => (await fetch('/dsh-invest/trading/state')).json()) as {
      accounts?: { items?: Array<{ id?: string; executorId?: string; connectionId?: string }> };
    };
    const derived = (state.accounts?.items ?? []).filter((one) => one.connectionId === latest?.id);
    expect(derived).toHaveLength(2);
    const accountId = derived.find((one) => one.executorId?.endsWith(':ccxt:gate:spot'))?.id;
    expect(accountId).toBeTruthy();
    if (accountId === undefined) return;

    await closeSettings(page);
    await enterTrading(page);
    const strategy = await createStrategy(page, `e2e-ccxt-${Date.now().toString(36)}`, 'E2E CCXT Strategy');
    // 真实账户（CCXT gate 的两张派生卡）在 Executor Session 表单里选；paper 才有 session-paper-executor。
    await page.getByTestId('session-account').selectOption(accountId);
    await createExecutorSession(page, 'E2E CCXT Executor Session', 'full-access');
    // Executor Session 页的「开始交易」只复制连接提示词;启动走 host 路由,live 自动风控要 allowed-once。
    await startExecutorSession(page, { allowedOnce: true });
    await selectRun(page, 'E2E CCXT Executor Session');

    await openManualOrder(page);
    await page.getByTestId('order-qty').fill('0.0001');
    await page.getByTestId('order-price').fill('60000');
    await expect(page.getByTestId('order-place')).toBeEnabled({ timeout: 15_000 });
    await page.getByTestId('order-place').click();
    await expect(page.locator('.dsh-invest-trade-root'))
      .toContainText(/订单已提交|Order submitted|order-accepted|fill/i, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('ccxt-order-placed.png'), fullPage: true });

    // 订单号来自 mock 的 createOrder 返回值;它必须真的进了 Executor Session 的事实面。
    await page.getByTestId('session-tab-trades').click();
    await expect(page.locator('.dsh-invest-trade-root')).toContainText(/BTC\/USDT/, { timeout: 15_000 });

    // 未成交的限价单必须出现在挂单页,并且能从界面撤掉。
    await page.getByTestId('session-tab-orders').click();
    const orders = page.getByTestId('session-panel-orders');
    await expect(orders).toContainText(/manual_|Buy|Cancel/i, { timeout: 15_000 });
    const cancel = orders.getByRole('button', { name: /取消|Cancel/i }).first();
    await expect(cancel).toBeVisible({ timeout: 10_000 });
    await cancel.click();
    // 提示 toast 在 portal 里、转瞬即逝;挂单页归零是更稳的证据。
    await expect(orders).toContainText(/No open orders|暂无挂单/i, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('ccxt-order-cancelled.png'), fullPage: true });

    // 资金费没有独立的 host 路由；executor.funding 由单元测试覆盖。
    // 对账也不再常驻在 Executor Session 页 —— 它只在出现 state=unknown 的订单时由告警条给出入口，
    // 造那个状态比这条故事能证明的多，executor.reconcile 留给 host 侧单测。
  });
});
