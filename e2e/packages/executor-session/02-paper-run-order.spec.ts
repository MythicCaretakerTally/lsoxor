// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 2：paper 账户走完整个交易闭环。
 *
 * 行为轨迹：设置 → 交易账户建 paper 账户 → 关设置 → 图表钱包进交易
 * → 建 Strategy → 加账户 → 挂当前会话 → 建 Executor Session → 启动 → 下一笔 paper 多单
 * → 看 Executor Session 事实/持仓 → 切右栏「日志」页签看时间线。
 */

import { expect, test } from '@playwright/test';
import {
  createStrategy, createExecutorSession, enterTrading, openExecutorSessionLogTab, openTrading,
  placePaperOrder, startExecutorSession, unique,
} from '../../support/trading.ts';

test.describe('US-2 paper Executor Session 下单闭环', () => {
  test('创建、启动、成交，并在日志时间线留下证据', async ({ page }, testInfo) => {
    // paper 账户是 **per-Executor Session** 的执行目标，不再有交易账户页的 paper 提供商。
    await openTrading(page);
    const strategy = await createStrategy(page, unique('e2e-pf'), 'E2E Strategy');
    await createExecutorSession(page, 'E2E Paper Executor Session', 'full-access', { executorId: 'paper:binance:spot', cash: '10000' }, strategy);
    await startExecutorSession(page);
    await placePaperOrder(page);

    const root = page.locator('.dsh-invest-trade-root');
    // 成交数指标在 Task 6 的六宫格 KPI 里已经不存在;这里钉的是「订单真的落到了 Executor Session
    // 的事实里」:提交提示或 journal 里的 fill 记录。
    await expect(root).toContainText(/订单已提交|Order submitted|fill/i);
    // 决策流只显示 host 给的 digest(`fill <clientOrderId>`),不含标的与数量;
    // fill 明细在 Trades 页签的 transactions journal 里。
    await page.getByTestId('session-tab-trades').click();
    await expect(root).toContainText(/BTC\/USDT/);
    await expect(root).toContainText('0.001');

    // 时间线在 Executor Session 右侧 panel 的「日志」页签里(交易 + 事件 + Executor Session 审计,按时间倒序)。
    const timeline = await openExecutorSessionLogTab(page);
    await expect(timeline.locator('.dsh-invest-trade-log-row').first()).toBeVisible({ timeout: 15_000 });
    await expect(timeline).toContainText(/executorSession\.created|order|fill|risk/i);
    // 右栏只有决策/日志两档,没有第三个「活动」页签。
    await expect(page.getByTestId('feed-tab-activity')).toHaveCount(0);

    await page.screenshot({ path: testInfo.outputPath('us2-paper-order.png'), fullPage: true });
  });
});
