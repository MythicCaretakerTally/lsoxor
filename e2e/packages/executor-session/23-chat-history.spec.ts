/**
 * US-36：对话历史分页、预加载、自动折叠与切页签恢复。
 * 用 JSONL 会话直接补事件，不依赖下单/时钟推进。
 */
import { expect, test } from '@playwright/test';
import { appendJsonlSessionEvents, openSeededExecutorSession, openTrading, readJsonlSessionHeader, seedJsonlSession } from '../../support/trading.ts';

test.describe.configure({ retries: 0 });

test.describe('US-36 对话历史分页与折叠', () => {
  test('预加载历史、整轮自动折叠、切页签恢复', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await openTrading(page);
    const seeded = await seedJsonlSession(page, 'Chat History Strategy', 'e2e-chat-history', { synthetic: true });
    const account = await readJsonlSessionHeader(seeded.executorSessionId);
    const action = (turn: number) => ({
      type: 'action/call',
      data: {
        actionId: `e2e-history-act-${turn}`, name: 'order.place', actor: 'human', admission: 'next-step',
        target: { kind: 'executor', executorId: account.executorId, accountId: account.accountId },
        args: { instrument: account.instrument, side: 'buy', type: 'limit', qty: '0.01', price: '100' },
      },
    });
    const base = Date.now();
    const tick = (offset: number) => ({
      type: 'scheduler/tick',
      at: base + offset,
      data: { at: base + offset, scheduledAt: base + offset, cause: 'schedule', evaluated: 1, fired: 0 },
    });
    const events: { type: string; at: number; data: Record<string, unknown> }[] = [];
    let offset = 0;
    for (let turn = 1; turn <= 6; turn += 1) {
      events.push(tick(offset * 1_000));
      offset += 1;
      events.push({ type: 'cycle/start', at: base + offset * 1_000, data: { cycleId: `cy_${turn}`, stimulus: { cause: 'schedule' } } });
      offset += 1;
      if (turn === 1) {
        events.push({ ...action(turn), at: base + offset * 1_000 });
        offset += 1;
        events.push({
          type: 'approval/request',
          at: base + offset * 1_000,
          data: { approvalId: 'e2e-history-ap-1', actionId: 'e2e-history-act-1', policyId: 'human-approval', dueAt: base + 300_000 },
        });
        offset += 1;
      }
      for (let index = 0; index < 15; index += 1) {
        events.push(tick(offset * 1_000));
        offset += 1;
      }
      events.push({ type: 'cycle/end', at: base + offset * 1_000, data: { cycleId: `cy_${turn}`, reason: 'completed' } });
      offset += 1;
    }
    await appendJsonlSessionEvents(seeded.executorSessionId, events);

    await openSeededExecutorSession(page, seeded);
    const shell = page.locator('[data-session-shell]');
    await expect(shell).toBeVisible({ timeout: 25_000 });
    const history = shell.locator('[data-chat-history]');
    await expect(history).toBeVisible({ timeout: 20_000 });
    await expect(history).toContainText(/events|条事件/);
    const initial = await history.innerText();
    await page.screenshot({ path: testInfo.outputPath('chat-history-more.png'), fullPage: true });

    const turnNav = shell.locator('[data-chat-turn-nav]');
    await expect(turnNav).toBeVisible();
    await expect(turnNav.locator('[data-chat-turn-nav-item]')).toHaveCount(6);
    await turnNav.locator('[data-chat-turn-nav-item]').first().click();
    await expect(shell.locator('[data-chat-turn-key="1"]').first()).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('chat-turn-nav-loaded.png'), fullPage: true });

    // Turn controls are auto-folded after cycle/end.
    await expect(shell.locator('[data-chat-turn-control]').first()).toBeVisible({ timeout: 20_000 });
    await expect(shell.locator('[data-chat-turn-control]').first()).toHaveAttribute('aria-expanded', 'false');
    await expect(shell.locator('[data-approval-thread]').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('chat-turn-folded.png'), fullPage: true });

    // Expanding the whole turn reveals its category group; expanding the group
    // reveals the process rows that auto-fold hid.
    const firstTurn = shell.locator('[data-chat-turn-control]').first();
    await firstTurn.click();
    await expect(firstTurn).toHaveAttribute('aria-expanded', 'true');
    const firstGroup = shell.locator('[data-chat-fold-header]').first();
    await expect(firstGroup).toBeVisible();
    await firstGroup.click();
    await expect(shell.locator('[data-chat-fold-open="true"]').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('chat-turn-expanded.png'), fullPage: true });
    await firstGroup.click();
    await firstTurn.click();

    // Scroll to top; the 500ms sample should fetch the remaining page.
    await page.waitForTimeout(100);
    await shell.locator('[data-chat]').evaluate((element) => {
      element.scrollTop = 0;
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    await expect(history).toContainText(/Start of history|已到最早/, { timeout: 10_000 });
    const after = await history.innerText();
    expect(after).not.toBe(initial);
    await page.screenshot({ path: testInfo.outputPath('chat-history-loaded.png'), fullPage: true });

    // Switching tabs must remount ChatView but keep the page-level loaded window
    // and the reader's scroll position.
    await shell.locator('[data-chat]').evaluate((element) => { element.scrollTop = 300; });
    await page.waitForTimeout(100);
    await page.waitForTimeout(100);
    await shell.locator('[data-view-tab="trajectory"]').click();
    await expect(shell.locator('[data-view-tab="trajectory"]')).toHaveAttribute('aria-selected', 'true');
    await shell.locator('[data-chat-trigger]').click();
    await expect(shell.locator('[data-chat-history]')).toHaveText(after);
    await page.waitForTimeout(250);
    const restoredScroll = await shell.locator('[data-chat]').evaluate((element) => element.scrollTop);
    expect(restoredScroll).toBeGreaterThan(0);
    await page.screenshot({ path: testInfo.outputPath('chat-history-restored.png'), fullPage: true });
  });
});
