// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * US-42：chat 列表里的待审批只能从底部 composer 处理。
 *
 * 真实轨迹：打开交易 → 建 strategy 并挂到会话 → 建 human-approval 的 paper
 * 执行会话 → 在 dock 票据里选标的、下单 → 审批被 composer 席位接管（dock 整块
 * hidden）→ 点 chat 审批行里的「去底部审批」把焦点送进 composer → 批准后
 * composer 撤走、dock 页签恢复可点。
 *
 * 审批、视图、决定都来自宿主真实投影：这里唯一的替身是标的目录的搜索接口
 * （票据选标的那一步），不碰 `/executor-sessions/*` 的任何响应。
 */
import { expect, test, type Page } from '@playwright/test';
import { openManualOrder, openTrading, unique } from '../../support/trading.ts';
import { createStrategyViaWizard, startPaperRun } from '../../journey/helpers.ts';

test.describe.configure({ retries: 0 });

/** 焦点是否已经落在 composer 里；点链接之前它在 chat 列表那侧。 */
function focusInsideComposer(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement?.closest('[data-approval-composer]') !== null);
}

test.describe('US-42 待审批接管 composer 与 dock', () => {
  test('chat 的「去底部审批」把焦点送进 composer，批准后 dock 恢复可点', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    // 票据只认目录里的标的；把目录搜索固定成一只，故事不依赖交易所此刻的币种清单。
    await page.route('**/dsh-invest/catalog/search**', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, rows: [{ ticker: 'BTC/USDT', description: 'BTC / USDT' }] }),
    }));

    await openTrading(page);
    const name = `E2E Approval Dock ${unique('e2e-approval-dock')}`;
    await createStrategyViaWizard(page, name);
    await startPaperRun(page, name, { riskRuleId: 'human-approval' });
    const shell = page.locator('[data-session-shell]');
    await expect(shell).toBeVisible({ timeout: 25_000 });

    // 从 dock 票据下真单：risk gate 是 human-approval，审批由宿主发起。
    await openManualOrder(page);
    const ticket = shell.locator('[data-ticket]');
    await ticket.locator('[data-ticket-instrument-picker]').click();
    const picker = page.getByRole('dialog', { name: /搜索标的|Search symbol/i });
    await expect(picker).toBeVisible({ timeout: 15_000 });
    await picker.locator('.dsh-invest-watchlist-add-venue.is-pick').filter({ hasText: 'BTC/USDT' }).click();
    await expect(picker).toBeHidden({ timeout: 10_000 });
    await expect(ticket.locator('[data-ticket-instrument-picker]')).toContainText('BTC/USDT', { timeout: 10_000 });
    await page.locator('[data-ticket-qty]').fill('0.001');
    await page.locator('[data-ticket-price]').fill('10000');
    const submit = page.locator('[data-ticket-submit]');
    await expect(submit).toBeEnabled({ timeout: 15_000 });
    await submit.click();

    // (c) 审批接管 composer：dock 整块带 hidden 收起来。
    const composer = shell.locator('[data-approval-composer]');
    await expect(composer).toBeVisible({ timeout: 20_000 });
    // 宿主自己也有一层 `[data-composer-dock]`；页面这一个带 hidden 才是「dock 被收起」。
    await expect(shell.locator('.dsh-invest-executor-session-composer-dock')).toHaveAttribute('hidden', '');
    await expect(shell.locator('[data-dock]')).toBeHidden();
    await expect(shell.locator('[data-dock-tab="order"]')).toBeHidden();

    // (a) 待审批在 chat 列表里有一行，带「去底部审批」入口。
    const link = shell.locator('[data-chat-dock-link="approval"]');
    await expect(link).toBeVisible({ timeout: 20_000 });
    await expect(link).toHaveText(/去底部审批|Open in dock/i);
    await page.screenshot({ path: testInfo.outputPath('approval-pending.png'), fullPage: true });

    // (b) 点链接后焦点在 composer 里。composer 的 autoFocus 只在挂载时生效，
    // 所以这一步证明的是「点链接」把焦点搬了回来，而不是页面本来就有焦点。
    // composer 是贴在 stage 底部的覆盖层：把 chat 滚到底再点，
    // 否则链接的中心点会落在覆盖层下面（真实用户也是先滚动再点）。
    await page.evaluate(() => {
      const pane = document.querySelector('[data-chat]');
      if (pane !== null) pane.scrollTop = pane.scrollHeight;
    });
    await page.waitForTimeout(300);
    await link.click();
    await expect.poll(
      () => focusInsideComposer(page),
      { message: '点「去底部审批」后，document.activeElement 应该在 [data-approval-composer] 里' },
    ).toBe(true);

    // (d) 批准：composer 消失、dock 重新可点。
    await shell.locator('[data-approval-action="allow"]').click();
    await expect(composer).toHaveCount(0, { timeout: 20_000 });
    await expect(shell.locator('.dsh-invest-executor-session-composer-dock')).not.toHaveAttribute('hidden', '');
    await expect(shell.locator('[data-dock]')).toBeVisible();
    const orderTab = shell.locator('[data-dock-tab="order"]');
    await expect(orderTab).toBeVisible();
    await orderTab.click();
    await expect(orderTab).toHaveAttribute('aria-selected', 'true');
    await page.screenshot({ path: testInfo.outputPath('approval-allowed.png'), fullPage: true });
  });
});
