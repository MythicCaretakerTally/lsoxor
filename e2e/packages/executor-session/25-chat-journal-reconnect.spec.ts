// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from '@playwright/test';
import { appendJsonlSessionEvents, openSeededExecutorSession, openTrading, seedJsonlSession } from '../../support/trading.ts';

test('journal reconnect', async ({ page, context }) => {
  test.setTimeout(60_000);
  await openTrading(page);
  // 合成一条已完成的轮次：断网重连只需要验证订阅恢复后窗口不丢、不重。
  const seeded = await seedJsonlSession(page, 'Chat Journal Reconnect', 'e2e-chat-reconnect', { synthetic: true });
  const base = Date.now();
  await appendJsonlSessionEvents(seeded.executorSessionId, [
    { type: 'scheduler/tick', at: base, data: { at: base, scheduledAt: base, cause: 'schedule', evaluated: 1, fired: 0 } },
    { type: 'cycle/start', at: base + 1_000, data: { cycleId: 'cy_1', stimulus: { cause: 'schedule' } } },
    {
      type: 'action/call', at: base + 2_000,
      data: { actionId: 'e2e-reconnect-act', name: 'order.place', actor: 'human', admission: 'next-step', args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.01', price: '100' } },
    },
    { type: 'cycle/end', at: base + 3_000, data: { cycleId: 'cy_1', reason: 'completed' } },
  ]);
  await openSeededExecutorSession(page, seeded);
  const shell = page.locator(`[data-executor-session-page][data-executor-session-id="${seeded.executorSessionId}"]`);
  await expect(shell).toBeVisible({ timeout: 25_000 });
  const turn = shell.locator('[data-chat-turn-control]').first();
  await expect(turn).toBeVisible({ timeout: 20_000 });
  const before = await shell.locator('[data-chat-row]').count();
  // mux 的 journal 订阅断线后由连接层续读；断网再恢复就是这条重连路径。
  await context.setOffline(true);
  await page.waitForTimeout(800);
  await context.setOffline(false);
  await expect(turn).toBeVisible({ timeout: 20_000 });
  // 重连后同一份窗口只呈现一次：行数不增不减。
  await expect.poll(async () => shell.locator('[data-chat-row]').count(), { timeout: 20_000 }).toBe(before);
});
