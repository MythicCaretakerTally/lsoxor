// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 US-EXEC-MISSING：被删掉的执行会话不能把人困在整页里。
 *
 * 轨迹：种一条 Strategy/Executor Session → 让这条会话的 GET 回 404（模拟列表还
 * 留着、会话已经被删掉）→ 从策略列表点开它 → 整页说「不存在」并给「返回」，
 * 不给一个永远读不回来的「重试」→ 点返回，整页退栈，回到策略列表。
 *
 * 为什么拦 GET 而不是删会话文件：要证明的是**客户端在 404 时给不给退路**。
 * 文件被删时宿主往往同时把列表更新掉，页面根本打不开，反而测不到这段兜底。
 */
import { expect, test } from '@playwright/test';
import { openStrategyList, openTrading, persistWorkspaceView, seedJsonlSession } from '../../support/trading.ts';

test.describe('US-EXEC-MISSING 不存在的执行会话给出退路', () => {
  test('读 404 时整页给出返回而不是重试，点返回回到策略列表', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openTrading(page);
    const seeded = await seedJsonlSession(page, 'Missing Session Strategy', 'e2e-missing');

    // 重新载入，让策略列表读到刚种下的策略/执行会话。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openStrategyList(page);
    const list = page.locator('.dsh-invest-strategy-list');
    const row = page.locator(`[data-testid="strategy-row-${seeded.strategyId}"]`);
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.locator('.dsh-invest-strategy-expand').click();

    // 列表里还留着这条会话，但读取时它已经不在了 —— 就是用户点开一条刚被删掉的会话。
    await page.route('**/dsh-invest/executor-sessions/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname === `/dsh-invest/executor-sessions/${seeded.executorSessionId}`) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'not-found', message: 'executor session not found' }),
        });
        return;
      }
      await route.fallback();
    });

    await page.getByTestId(`session-open-${seeded.executorSessionId}`).click({ timeout: 20_000 });

    const stack = page.locator('[data-dsh-invest-page-stack]');
    const error = page.locator('[data-executor-session-error]');
    await expect(stack).toBeVisible({ timeout: 20_000 });
    await expect(error).toBeVisible({ timeout: 20_000 });

    // 弹窗说清原因，主按钮是返回；这条会话已经没了，重试没有任何意义。
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(/这条执行会话不存在|does not exist/);
    await expect(dialog.locator('[data-executor-session-error-leave]')).toBeVisible();
    await expect(dialog.locator('[data-executor-session-error-retry]')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('exec-missing-dialog.png'), fullPage: true });

    // 关掉弹窗，整页仍在。页内同样留着退出口和原因。
    await dialog.getByRole('button', { name: /^(关闭|Close)$/i }).last().click();
    await expect(dialog).toBeHidden();
    await expect(stack).toBeVisible();
    await expect(error).toContainText(/这条执行会话不存在|does not exist/);
    await expect(error.locator('[data-executor-session-error-back]')).toBeVisible();
    await expect(error.getByRole('button', { name: /重试|Retry/i })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('exec-missing-page.png'), fullPage: true });

    // 返回：整页退栈，回到策略列表（不是又一层会话页）。
    await error.locator('[data-executor-session-error-back]').click();
    await expect(stack).toHaveCount(0, { timeout: 15_000 });
    await expect(list).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('exec-missing-back-to-list.png'), fullPage: true });
  });

  test('只在同一个工作区里恢复路径：别的会话/工作区记住的会话页不能带过来', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openTrading(page);
    const seeded = await seedJsonlSession(page, 'Scoped Path Strategy', 'e2e-scoped-path');
    expect(seeded.executorSessionId).not.toBe('');

    // 正控：同一工作区记下的路径会恢复成整页。
    await persistWorkspaceView(page, seeded);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openTrading(page);
    await expect(page.locator('[data-executor-session-page]')).toBeVisible({ timeout: 25_000 });

    /*
     * 换会话/工作区之后，浏览器里可能还留着别的身份记下的路径：旧版本只按 agent
     * session 存（没有工作区），或者带的是另一个工作区的键。两种都不该把这条执行
     * 会话恢复进当前工作区 —— 那正是「读不到执行会话」的来源。
     */
    await page.evaluate(({ agentSessionId, strategyId, executorSessionId }) => {
      const workspace = localStorage.getItem(`dsh-invest:session-workspace:${agentSessionId}`) ?? '';
      const view = JSON.stringify({ kind: 'session', strategyId, executorSessionId });
      localStorage.removeItem(`dsh-invest:workspace-view:${workspace}\u0000${agentSessionId}`);
      // 没有工作区的旧键。
      localStorage.setItem(`dsh-invest:workspace-view:${agentSessionId}`, view);
      // 另一个工作区记住的同一条会话。
      localStorage.setItem(`dsh-invest:workspace-view:/tmp/another-workspace\u0000${agentSessionId}`, view);
    }, seeded);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await openTrading(page);
    // 不能恢复成执行会话，也不能弹出「这条执行会话不存在」。
    await expect(page.locator('[data-executor-session-page]')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await openStrategyList(page);
    await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('exec-scoped-path.png'), fullPage: true });
  });
});
