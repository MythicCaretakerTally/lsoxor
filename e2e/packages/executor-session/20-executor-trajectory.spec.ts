// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * US-EXEC-TRAJECTORY：执行会话的「轨迹」tab。
 *
 * 行为轨迹：建 paper 执行会话 → 打开会话 → 切「轨迹」→ 看轮次分组、活动概览、
 * 搜索/筛选、展开一条动作的字段 → 截图。
 *
 * 快照替身只换 activity：executor / account / action 目录仍来自真实会话，
 * 事件形状按当前日志的 first-class payload 造，避免依赖交易所此刻的状态。
 */
import { expect, test, type Page } from '@playwright/test';
import { openTrading, persistWorkspaceView, seedJsonlSession, unique } from '../../support/trading.ts';

const EXECUTOR_ID = 'paper:binance:spot';
const ACCOUNT_ID = 'paper-e2e-trajectory';

interface SessionViewLike {
  readonly executorSessionId: string;
  readonly asOfSeq: number;
  readonly activity?: readonly unknown[];
  readonly [key: string]: unknown;
}

const BASE = Date.now();

/** 页面只读 view；会话目录用确定性的纸面账户，避免依赖工作区里是否真的登记了执行器。 */
function syntheticView(executorSessionId: string): SessionViewLike {
  return {
    executorSessionId,
    asOfSeq: 12,
    status: 'running',
    title: 'E2E trajectory',
    clock: {
      status: 'running', scheduleKind: 'every', nextAt: BASE + 60_000, lastTickAt: BASE,
      lastCause: 'schedule', coalescedCount: 0, barCount: 12,
    },
    executors: [{
      executorId: EXECUTOR_ID, pluginId: 'binance', kind: 'spot', mode: 'paper',
      accountId: ACCOUNT_ID, venue: 'binance', health: 'ok',
    }],
    accounts: [{
      accountId: ACCOUNT_ID, executorId: EXECUTOR_ID, label: 'Paper', mode: 'paper',
      venue: 'binance', equity: '10000', currency: 'USDT',
    }],
    actions: [],
    inbox: [],
    orders: [],
    fills: [],
    positions: [],
    portfolio: {
      asOfSeq: 12, currency: 'USDT', equity: '10000', unrealizedPnl: '0',
      exposure: '0', openOrders: 0, pendingApprovals: 0,
      byAccount: [{ executorId: EXECUTOR_ID, accountId: ACCOUNT_ID, currency: 'USDT', equity: '10000', unrealizedPnl: '0', exposure: '0' }],
    },
    approvals: [],
    reconcile: [],
    activity: trajectoryActivity(EXECUTOR_ID, ACCOUNT_ID),
  };
}

function trajectoryActivity(executorId: string, accountId: string) {
  const at = (offset: number) => BASE + offset;
  return [
    { seq: 1, time: at(0), type: 'session/created', data: { by: 'human' } },
    { seq: 2, time: at(120), type: 'session/started', data: { by: 'human' } },
    { seq: 3, time: at(180), type: 'link/agent-opened', data: { agentSessionId: 'agent-e2e', by: 'human' } },
    { seq: 4, time: at(200), type: 'link/agent-closed', data: { agentSessionId: 'agent-e2e', reason: 'completed' } },
    { seq: 5, time: at(240), type: 'scheduler/tick', data: { at: at(240), scheduledAt: at(220), cause: 'schedule', evaluated: 12, fired: 0 } },
    { seq: 6, time: at(300), type: 'cycle/start', data: { cycleId: 'cy_1', stimulus: { cause: 'schedule' } } },
    {
      seq: 7, time: at(420), type: 'action/call',
      data: {
        actionId: 'e2e-traj-act', name: 'order.place', actor: 'agent', agentSessionId: 'agent-e2e', admission: 'next-step',
        target: { kind: 'executor', executorId, accountId },
        args: { instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68420' },
        rationale: '突破后补仓',
      },
    },
    { seq: 8, time: at(480), type: 'risk/assess', data: { actionId: 'e2e-traj-act', verdict: 'ask', scope: 'single-order', policyVersion: 1, reason: '超过单笔上限' } },
    { seq: 9, time: at(540), type: 'order/ack', data: { executorId, accountId, mode: 'paper', clientOrderId: 'e2e-traj-c1', status: 'ack', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.05, price: 68420 } },
    { seq: 10, time: at(600), type: 'fill/fill', data: { fillId: 'e2e-traj-f1', orderId: 'e2e-traj-c1', executorId, accountId, mode: 'paper', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.05, price: 68420, fee: 0.1, source: 'session' } },
    { seq: 11, time: at(720), type: 'cycle/end', data: { cycleId: 'cy_1', reason: 'completed' } },
    { seq: 12, time: at(780), type: 'error/raised', data: { code: 'venue_timeout', scope: 'venue', retryable: true } },
  ];
}

/** 用确定性的 view 替身覆盖只读快照；创建与启动仍走真实 trading 路由。 */
async function mockTrajectory(page: Page): Promise<void> {
  await page.route((url) => {
    const parts = url.pathname.split('/').filter((part) => part !== '');
    return parts.length === 3 && parts[0] === 'dsh-invest' && parts[1] === 'executor-sessions';
  }, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const parts = new URL(route.request().url()).pathname.split('/').filter((part) => part !== '');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(syntheticView(decodeURIComponent(parts[2] ?? 'es_e2e'))),
    });
  });
}

test.describe('US-EXEC-TRAJECTORY 轨迹 tab 的诊断内容', () => {
  test('按轮次分组、搜索筛选并展开一条动作的字段', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openTrading(page);
    const seeded = await seedJsonlSession(page, unique('e2e-trajectory'), 'e2e-trajectory');
    expect(seeded.executorSessionId).not.toBe('');
    await persistWorkspaceView(page, seeded);

    await mockTrajectory(page);
    await page.reload();
    await openTrading(page);

    const shell = page.locator('[data-session-shell]');
    await expect(shell).toBeVisible({ timeout: 25_000 });
    await expect(shell.locator('[data-chat]')).toBeVisible({ timeout: 20_000 });

    // tablist 与右侧暂停/停止共用 26px 行高；tab 间距收到 20px。
    const tablist = shell.locator('[role="tablist"]').first();
    const chatTab = shell.locator('[data-chat-trigger]');
    const pauseButton = shell.locator('.dsh-invest-executor-session-action-button').first();
    const [tabText, pauseText] = await Promise.all([
      chatTab.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().toJSON();
      }),
      pauseButton.locator('span').evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().toJSON();
      }),
    ]);
    expect(Math.abs(tabText.top - pauseText.top)).toBeLessThan(1);
    expect(await tablist.evaluate((element) => getComputedStyle(element).columnGap)).toBe('20px');
    // More 紧跟最后一个 tab，而不是被推到 tablist 最右。
    const [lastTabBox, moreBox] = await Promise.all([
      shell.locator('[data-view-tab="fills"]').evaluate((element) => element.getBoundingClientRect().toJSON()),
      shell.locator('[data-more-trigger]').evaluate((element) => element.getBoundingClientRect().toJSON()),
    ]);
    expect(moreBox.left - lastTabBox.right).toBeLessThan(20);
    expect(await shell.locator('.dsh-invest-executor-session-tabs-scroll').evaluate((element) => getComputedStyle(element).columnGap)).toBe('16px');

    // 折叠的 composer 在切换视图页签时保持用户状态，不自动展开。
    await expect(shell.locator('[data-dock]')).toHaveAttribute('data-collapsed', 'true');
    await shell.locator('[data-view-tab="trajectory"]').click();
    await expect(shell.locator('[data-dock]')).toHaveAttribute('data-collapsed', 'true');
    expect(await shell.locator('.dsh-invest-executor-session-dock-inner').evaluate((element) => getComputedStyle(element).transitionProperty)).toContain('transform');
    const trajectory = shell.locator('[data-trajectory]');
    await expect(trajectory).toBeVisible({ timeout: 20_000 });
    await expect(trajectory.locator('[data-trajectory-count]')).toContainText(/10 (条事件|events)/);
    await expect(trajectory.locator('[data-trajectory-error-count]')).toContainText(/1 (异常|error)/);
    await expect(trajectory.locator('[data-trajectory-group][data-kind="turn"]')).toContainText(/第 1 轮|Turn 1/);
    await expect(trajectory.locator('[data-trajectory-group][data-kind="turn"]')).toContainText(/正常完成|Completed/);
    await expect(trajectory.locator('[data-trajectory-row]')).toHaveCount(10);
    await expect(trajectory.locator('[data-trajectory-segment]')).toHaveCount(10);
    await expect(trajectory.locator('[data-trajectory-timeline]')).toBeVisible();

    // 动作行：标题、方向、数量、价格都在摘要里；展开后才看字段和原始 JSON。
    const actionRow = trajectory.locator('[data-trajectory-row]').filter({ hasText: /提交订单|Place order/ });
    await expect(actionRow).toContainText('BTC/USDT');
    await expect(actionRow).toContainText(/买入|Buy/);
    await expect(actionRow).toContainText('68420');
    await actionRow.locator('button').click();
    const detail = actionRow.locator('[data-trajectory-detail-panel]');
    await expect(detail).toBeVisible();
    await expect(detail.locator('[data-trajectory-fact]').filter({ hasText: /标的|Symbol/ })).toContainText('BTC/USDT');
    await expect(detail).toContainText('突破后补仓');
    await expect(detail).toContainText(/原始 JSON|Raw JSON/);

    // 搜索价格命中动作、订单、成交三条；再按交易族收窄到订单与成交。
    const search = trajectory.locator('[data-trajectory-search]');
    await search.fill('68420');
    await expect(trajectory.locator('[data-trajectory-count]')).toContainText(/匹配 3 \/ 10 条|3 of 10 matched/);
    await expect(trajectory.locator('[data-trajectory-row]')).toHaveCount(3);
    await search.fill('');
    await trajectory.locator('[data-trajectory-filter="trade"]').click();
    await expect(trajectory.locator('[data-trajectory-row]')).toHaveCount(2);
    await trajectory.locator('[data-trajectory-clear]').click();
    await expect(trajectory.locator('[data-trajectory-row]')).toHaveCount(10);

    // 只看异常：错误行保留，轮次头消失。
    await trajectory.locator('[data-trajectory-only-issues]').click();
    await expect(trajectory.locator('[data-trajectory-row]')).toHaveCount(1);
    await expect(trajectory.locator('[data-trajectory-row]')).toContainText(/执行错误|Execution error/);
    await trajectory.locator('[data-trajectory-clear]').click();

    // 全部折叠后只剩三个分组头。
    await trajectory.locator('[data-trajectory-collapse-all]').click();
    await expect(trajectory.locator('[data-trajectory-row]')).toHaveCount(0);
    await expect(trajectory.locator('[data-trajectory-group-head]')).toHaveCount(3);
    await trajectory.locator('[data-trajectory-collapse-all]').click();
    await expect(trajectory.locator('[data-trajectory-row]')).toHaveCount(10);

    await page.screenshot({ path: testInfo.outputPath('us-exec-trajectory.png'), fullPage: true });

    // More 菜单的固定两行：浏览更多插件 / 创建你的插件。
    await shell.locator('[data-more-trigger]').click();
    const moreMenu = page.locator('[data-more-menu]');
    await expect(moreMenu).toBeVisible();
    await expect(moreMenu).toContainText(/浏览更多插件|Browse more plugins/);
    await expect(moreMenu).toContainText(/创建你的插件|Create your plugin/);
    await page.screenshot({ path: testInfo.outputPath('us-exec-trajectory-more.png'), fullPage: true });
    await page.keyboard.press('Escape');

    // 深色主题只验证 token 对（轨迹的分类色全部走 --ex-*，没有写死颜色）。
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('us-exec-trajectory-dark.png'), fullPage: true });
  });
});
