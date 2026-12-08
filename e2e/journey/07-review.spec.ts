// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 J7：复盘。
 *
 * 从策略列表打开一条 paper 执行会话，在「交易详情 / 订单历史 / 成交历史」里看
 * 权益、订单与成交：空数据时每一页都给得出「现在是什么、下一步做什么」，不是
 * 一块空白。
 *
 * 执行会话由 host 路由种下（创建轨迹由 05/06 覆盖），这条只证复盘页。
 */
import { expect, test } from '@playwright/test';
import { ensureRailNav, openTrading } from '../support/trading.ts';
import { seedPaperSession, unique } from './helpers.ts';

test.describe('US-47 复盘', () => {
  test('打开 paper 会话，看权益、订单历史与成交历史', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openTrading(page);
    const name = `Journey Review ${unique('j7')}`;
    const seeded = await seedPaperSession(page, name);

    // 让底页读到刚种下的策略/执行会话。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openTrading(page);
    const legacyBack = page.getByTestId('manage-back');
    if (await legacyBack.isVisible().catch(() => false)) await legacyBack.click();
    const list = page.locator('.dsh-invest-strategy-list');
    if (!(await list.isVisible().catch(() => false))) {
      await ensureRailNav(page);
      await page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]').click();
    }
    // 种完会话再 reload，宿主要重读策略投影；给足时间，别把慢读当失败。
    await expect(list).toBeVisible({ timeout: 60_000 });

    const row = page.locator('tr.dsh-invest-strategy-row').filter({ hasText: name }).first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.locator('.dsh-invest-strategy-expand').click();
    await page.getByTestId(`session-open-${seeded.executorSessionId}`).click();

    const shell = page.locator('[data-session-shell]');
    await expect(shell).toBeVisible({ timeout: 40_000 });
    await expect(page.locator('[data-view-tab]')).toHaveCount(5);

    // 交易详情：权益数字 + 权益卡要么画曲线、要么说明为什么画不出来。
    await page.locator('[data-view-tab="trade"]').click();
    await expect(shell).toContainText(/组合权益|Portfolio equity/);
    await expect(page.locator('[data-kpi="equity"]')).toContainText(/\d/);
    const curve = page.locator('[data-testid="session-equity-canvas"]');
    const emptyCurve = shell.getByText(/至少需要两个采样点|At least two samples/);
    await expect.poll(
      async () => (await curve.isVisible().catch(() => false)) || (await emptyCurve.count()) > 0,
      { timeout: 20_000 },
    ).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('journey-review-trade.png'), fullPage: true });

    // 订单历史：没有订单时给下一步，而不是空白表。
    await page.locator('[data-view-tab="history"]').click();
    await expect(shell).toContainText(/还没有订单|No orders yet/);
    await page.screenshot({ path: testInfo.outputPath('journey-review-orders.png'), fullPage: true });

    // 成交历史：同样的空态。
    await page.locator('[data-view-tab="fills"]').click();
    await expect(shell).toContainText(/还没有成交|No fills yet/);
    await page.screenshot({ path: testInfo.outputPath('journey-review-fills.png'), fullPage: true });
  });
});
