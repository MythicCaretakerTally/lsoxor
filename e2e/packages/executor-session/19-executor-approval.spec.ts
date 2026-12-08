/** US-EXEC-APPROVAL：真实执行会话上注入 pending approval，验证审批卡与 allow 请求。 */
import { expect, test } from '@playwright/test';
import { openTrading, seedJsonlSession, unique } from '../../support/trading.ts';

test('审批卡出现，批准请求打到 host，随后 composer 折叠', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openTrading(page);
  const seeded = await seedJsonlSession(page, unique('e2e-approval'), 'e2e-approval');
  expect(seeded.executorSessionId).not.toBe('');

  let approved = false;
  let approvalPosts = 0;
  await page.route('**/dsh-invest/executor-sessions/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'POST' && /\/approvals\/[^/]+$/.test(url.pathname)) {
      approvalPosts += 1;
      approved = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
      return;
    }
    if (request.method() !== 'GET') { await route.fallback(); return; }
    const parts = url.pathname.split('/').filter((part) => part !== '');
    if (parts.length !== 3) { await route.fallback(); return; }
    const response = await route.fetch();
    const body = await response.json() as { approvals?: unknown[]; executors?: { executorId: string; accountId: string }[] };
    const executor = body.executors?.[0];
    if (executor !== undefined) {
      body.approvals = approved ? [] : [{
        actionId: 'act-approval-e2e',
        target: { kind: 'executor', executorId: executor.executorId, accountId: executor.accountId },
        order: 'BUY 0.001 ETH/BTC · limit 0.0282', notional: 'USDT 0.0000282',
        reason: '超过本会话单笔上限', remainingMs: 300_000, policy: 'human', deadline: Date.now() + 300_000,
      }];
    }
    await route.fulfill({ response, json: body });
  });

  await page.reload();
  await openTrading(page);
  const shell = page.locator('[data-executor-session-page]');
  if (!(await shell.isVisible().catch(() => false))) {
    await page.locator(`[data-testid="strategy-row-${seeded.strategyId}"] .dsh-invest-strategy-expand`).click();
    await page.getByTestId(`session-open-${seeded.executorSessionId}`).click({ timeout: 20_000 });
  }
  await expect(shell).toBeVisible({ timeout: 25_000 });
  await expect(shell.locator('[data-approval-composer]')).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: testInfo.outputPath('approval-pending.png'), fullPage: true });
  await shell.locator('[data-approval-action="allow"]').click();
  await expect(shell.locator('[data-approval-composer]')).toHaveCount(0, { timeout: 15_000 });
  expect(approvalPosts).toBe(1);
  await expect(shell.locator('[data-dock]')).toHaveAttribute('data-collapsed', 'true');
  await page.screenshot({ path: testInfo.outputPath('approval-collapsed.png'), fullPage: true });
});
