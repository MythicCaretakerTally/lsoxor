/**
 * US-35：真实 rich 对话流。
 *
 * 用 paper 会话下一笔可成交限价单，等一个 clock tick 让订单/成交事件落库：
 * 验证 venue 卡、成交卡、分页「加载更早」和三种密度在真实页面上的行为。
 */
import { expect, test } from '@playwright/test';
import { openTrading, seedJsonlSession } from '../../support/trading.ts';

test.describe('US-35 真实 rich 对话流', () => {
  test('订单/成交卡、加载更早与三种密度', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await openTrading(page);
    const seeded = await seedJsonlSession(page, 'Rich Chat Strategy', 'e2e-rich');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await openTrading(page);
    const legacyBack = page.getByTestId('manage-back');
    if (await legacyBack.isVisible().catch(() => false)) await legacyBack.click();
    await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 20_000 });
    await page.locator(`[data-testid="strategy-row-${seeded.strategyId}"] .dsh-invest-strategy-expand`).click();
    await page.getByTestId(`session-open-${seeded.executorSessionId}`).click({ timeout: 20_000 });
    const shell = page.locator('[data-session-shell]');
    await expect(shell).toBeVisible({ timeout: 25_000 });

    // 下一笔可成交的限价买单；paper 执行器在下一个 clock tick 处理。
    const dock = page.locator('[data-dock]');
    if ((await dock.getAttribute('data-collapsed')) === 'true') await page.locator('[data-dock-fold]').click();
    await page.locator('[data-dock-tab="order"]').click();
    await expect(page.locator('[data-ticket]')).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-ticket-qty]').fill('0.001');
    await page.locator('[data-ticket-price]').fill('200000');
    const submit = page.locator('[data-ticket-submit]');
    await expect(submit).toBeEnabled({ timeout: 15_000 });
    await submit.click();

    // clock 默认 5min 一次；bar 到达也会 requestTick，等订单/成交事件真实到达。
    await expect(shell.locator('[data-kind="venue"]:visible').first()).toBeVisible({ timeout: 120_000 });
    await expect(shell.locator('[data-chat-fill]:visible').first()).toBeVisible({ timeout: 30_000 });

    // 事件已超过一页：加载更早，行数增加。
    const earlier = shell.locator('[data-load-earlier]');
    await expect(earlier).toBeVisible({ timeout: 15_000 });
    const before = await shell.locator('[data-chat-row]').count();
    await earlier.click();
    await expect.poll(async () => shell.locator('[data-chat-row]').count()).toBeGreaterThan(before);
    await page.screenshot({ path: testInfo.outputPath('rich-balanced.png'), fullPage: true });

    // detailed 展开全部过程；compact 折叠过程，只留 high。
    await shell.locator('[data-chat-mode-trigger]').click();
    await page.locator('[data-chat-mode-option="detailed"]').click();
    await expect(shell.locator('[data-chat-fold]')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('rich-detailed.png'), fullPage: true });

    await shell.locator('[data-chat-mode-trigger]').click();
    await page.locator('[data-chat-mode-option="compact"]').click();
    expect(await shell.locator('[data-chat-fold]').count()).toBeGreaterThan(0);
    await page.screenshot({ path: testInfo.outputPath('rich-compact.png'), fullPage: true });
  });
});
