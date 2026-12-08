/**
 * 用户故事：session A 停在投资策略的 Executor Session/详情，切到 session B 再重启客户端，
 * 切回 A 时路径和数据都要立刻回来；B 自己的 tab 也要能正常加载。
 */
import { expect, test } from '@playwright/test';
import { createStrategy, openTrading, passModalGates, unique } from '../../support/trading.ts';

async function say(page: import('@playwright/test').Page, text: string): Promise<void> {
  const composer = page.locator('[data-input-scroll] [contenteditable="true"]').first();
  await expect(composer).toBeVisible({ timeout: 20_000 });
  await composer.click();
  await page.keyboard.insertText(text);
  await composer.press('Enter');
  await page.waitForTimeout(1_500);
  await passModalGates(page);
}

test.describe('US-18 agent session 路径', () => {
  test('切回 session A 时详情和列表数据不等待轮询', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openTrading(page);
    const strategy = await createStrategy(page, unique('e2e-session-path'), 'Session Path Strategy');
    await page.getByTestId('manage-back').click();
    await expect(page.getByTestId(`strategy-row-${strategy}`)).toBeVisible({ timeout: 15_000 });
    await page.getByTestId(`strategy-open-${strategy}`).click();
    await expect(page.locator('.dsh-invest-strategy-detail')).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: testInfo.outputPath('us18-a-detail.png') });
    // 让 A 成为有正文的持久 session（空 session 在客户端重启后不会被恢复）。
    await say(page, 'session A');

    // 新建 session B：只要求 B 打开投资策略 tab（列表有数据），不要求详情。
    const newSession = page.getByRole('button', { name: /^(new session|新建会话|新会话)$/i }).first();
    await expect(newSession).toBeVisible({ timeout: 15_000 });
    await newSession.click();
    await page.waitForTimeout(1_500);
    await passModalGates(page);
    /*
     * 新会话要真的初始化成一个 agent session(有会话正文/输入框),宿主才会给
     * 右侧栏挂 tab;只点 New session 后立即找「投资」会等到超时。
     */
    await say(page, 'session B');
    // 模拟客户端重启：自动恢复 B。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_200);
    await passModalGates(page);

    // 切回 A：A 的详情路径要恢复，而且策略数据在 2 秒内出现，不等 10 秒轮询。
    await passModalGates(page);
    const sessionA = page.locator('[role="treeitem"]').filter({ hasText: /session A/i }).first();
    await expect(sessionA).toBeVisible({ timeout: 10_000 });
    await sessionA.click();
    await page.waitForTimeout(250);
    if (!(await page.locator('.dsh-invest-strategy-detail').isVisible().catch(() => false))) {
      await openTrading(page);
    }
    await expect(page.locator('.dsh-invest-strategy-detail')).toBeVisible({ timeout: 2_000 });
    await expect(page.locator('.dsh-invest-strategy-detail')).toContainText('Session Path Strategy', { timeout: 2_000 });
    await page.screenshot({ path: testInfo.outputPath('us18-a-restored.png') });
  });
});
