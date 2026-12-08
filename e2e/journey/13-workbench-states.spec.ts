// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 J13：下单工作台的状态覆盖。
 *
 * 两条轨迹：
 *  · 两执行器会话：dock 折叠/页签、执行器多选与单选、账户筛选、五个视图、聊天模式；
 *  · 单执行器 perp 票据：七种订单类型、买卖、只减仓、止盈止损、校验、待审批→批准/拒绝。
 *
 * 断言读的是 data-* 锚点与页面文本，不绑定某一刻的行情价格。
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openChart, openDockTicket, openTrading } from '../support/trading.ts';
import { createStrategyViaWizard, openDockTab, pickTicketSymbol, startPaperRun, submitTicket, unique } from './helpers.ts';

/** 关闭 host Menu；Escape 是 Menu 自己的关闭键，避免用坐标点击误触页面控件。 */
async function closeMenu(page: Page, menu: Locator): Promise<void> {
  if (await menu.isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await expect(menu).toBeHidden({ timeout: 5_000 });
}

/** 进入策略列表。 */
async function openStrategyList(page: Page): Promise<void> {
  await openChart(page);
  await expect(page.locator('.dsh-invest-chart-tabs-loading')).toHaveCount(0, { timeout: 90_000 });
  await openTrading(page);
  const legacyBack = page.getByTestId('manage-back');
  if (await legacyBack.isVisible().catch(() => false)) await legacyBack.click();
  await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 30_000 });
}

/** 打开 executor picker 并返回菜单根。 */
async function openExecutorPicker(page: Page) {
  const trigger = page.locator('[data-executor-trigger]');
  await trigger.click();
  const menu = page.locator('[data-executor-menu]');
  await expect(menu).toBeVisible({ timeout: 10_000 });
  return { trigger, menu };
}

const TICKET_TYPES = ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop'] as const;

test.describe('US-53 下单工作台状态覆盖', () => {
  test('两执行器：dock、执行器/账户筛选、五个视图、聊天模式', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await openStrategyList(page);
    const name = `Workbench States ${unique('j13a')}`;
    await createStrategyViaWizard(page, name);
    await startPaperRun(page, name, {
      paperExecutorIds: ['paper:binance:spot', 'paper:binance:linear-usdt'],
      riskRuleId: 'full-access',
    });

    const dock = page.locator('[data-dock]');
    await expect(dock).toHaveAttribute('data-collapsed', 'true');
    await expect(page.locator('[data-view-tab="chat"]')).toHaveAttribute('aria-selected', 'true');

    await page.locator('[data-dock-fold]').click();
    await expect(dock).toHaveAttribute('data-collapsed', 'false');
    await expect(page.locator('[data-dock-tab="order"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-dock-accounts]')).toHaveAttribute('data-dock-accounts', 'single');
    await expect(page.locator('[data-ticket]')).toBeVisible();

    await test.step('执行器多选：indeterminate → 全选提示 → 清空回单选', async () => {
      const { menu } = await openExecutorPicker(page);
      const all = page.locator('[data-executor-all]');
      expect(await all.isChecked()).toBe(false);
      expect(await all.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(true);
      await closeMenu(page, menu);

      const second = await openExecutorPicker(page);
      await page.locator('[data-executor-toggle="paper:binance:linear-usdt"]').click();
      await closeMenu(page, second.menu);
      const prompt = page.locator('[data-dock-prompt]');
      await expect(prompt).toBeVisible();
      await expect(prompt).toContainText(/One executor per order|一次只为一个执行器下单/);
      await expect(page.locator('[data-ticket]')).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath('us53-multi-executor.png'), fullPage: true });

      const third = await openExecutorPicker(page);
      expect(await page.locator('[data-executor-all]').isChecked()).toBe(true);
      await page.locator('[data-executor-all]').click();
      await closeMenu(page, third.menu);
      await expect(page.locator('[data-dock-prompt]')).toHaveCount(0);
      await expect(page.locator('[data-ticket]')).toBeVisible();

      const fourth = await openExecutorPicker(page);
      expect(await page.locator('[data-executor-all]').isChecked()).toBe(false);
      expect(await page.locator('[data-executor-all]').evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(false);
      await closeMenu(page, fourth.menu);
    });

    await test.step('账户条把票据切到 perp，再切回 spot', async () => {
      await page.locator('[data-dock-account*="paper-binance-linear-usdt"]').click();
      const perp = page.locator('[data-ticket]');
      await expect(perp).toHaveAttribute('data-ticket-kind', 'perp');
      await expect(perp.locator('[data-ticket-reduce-only]')).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('us53-perp-ticket.png'), fullPage: true });

      await page.locator('[data-dock-account*="paper-binance-spot"]').click();
      await expect(page.locator('[data-ticket]')).toHaveAttribute('data-ticket-kind', 'spot');
      await expect(page.locator('[data-ticket] [data-ticket-reduce-only]')).toHaveCount(0);
    });

    await test.step('持仓/挂单页的账户筛选', async () => {
      await openDockTab(page, 'positions');
      await expect(page.locator('[data-dock-accounts]')).toHaveAttribute('data-dock-accounts', 'multiple');
      // paper 账户接入时就报了快照：空持仓画账本，不再是「还没有持仓快照」。
      await expect(page.locator('[data-pos-group]').first()).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('[data-pos-group-empty]').first()).toContainText(/没有持仓|no positions/i);
      const accountIds = await page.locator('[data-dock-account]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-dock-account') ?? ''));
      for (const id of accountIds) await page.locator(`[data-dock-account="${id}"]`).click();
      await expect(page.locator('[data-pos-empty]')).toContainText(/No account selected|没有选中的账户/);
      await expect(page.locator('[data-dock-accounts-all]')).toHaveAttribute('aria-pressed', 'false');
      await page.locator('[data-dock-accounts-all]').click();
      await expect(page.locator('[data-dock-accounts-all]')).toHaveAttribute('aria-pressed', 'true');

      await openDockTab(page, 'orders');
      await expect(page.locator('[data-orders-empty]')).toContainText(/No open orders|暂无挂单/);
      for (const id of accountIds) await page.locator(`[data-dock-account="${id}"]`).click();
      await expect(page.locator('[data-orders-empty]')).toContainText(/No account selected|没有选中的账户/);
      await page.locator('[data-dock-accounts-all]').click();
      await expect(page.locator('[data-orders-empty]')).toContainText(/No open orders|暂无挂单/);
    });

    await test.step('五个内建视图', async () => {
      const views = [
        ['trajectory', '[data-trajectory]'],
        ['trade', '[data-trade]'],
        ['history', '[data-records="orders"]'],
        ['fills', '[data-records="fills"]'],
        ['chat', '[data-chat]'],
      ] as const;
      for (const [id, marker] of views) {
        await page.locator(`[data-view-tab="${id}"]`).click();
        await expect(page.locator(`[data-view-tab="${id}"]`)).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator(marker)).toBeVisible({ timeout: 15_000 });
      }
    });

    await test.step('聊天显示模式与折叠时机', async () => {
      const trigger = page.locator('[data-chat-mode-trigger]');
      const menu = page.locator('[data-chat-mode-menu]');
      const prefs = async (): Promise<{ mode?: string; collapseTiming?: string }> =>
        JSON.parse(await page.evaluate(() => localStorage.getItem('dsh-invest:chat-prefs:v1') ?? '{}')) as {
          mode?: string;
          collapseTiming?: string;
        };
      for (const mode of ['detailed', 'balanced', 'compact']) {
        await trigger.click();
        await expect(menu).toBeVisible();
        await page.locator(`[data-chat-mode-option="${mode}"]`).click();
        await expect(menu).toBeHidden();
        expect((await prefs()).mode).toBe(mode);
      }
      await trigger.click();
      await expect(menu).toBeVisible();
      await page.locator('[data-chat-collapse-option="next-input"]').click();
      await expect(menu).toBeHidden();
      expect((await prefs()).collapseTiming).toBe('next-input');
      await trigger.click();
      await page.locator('[data-chat-collapse-option="completion"]').click();
      await expect(menu).toBeHidden();
    });

    await page.locator('[data-session-stop]').click();
    await expect(page.locator('[data-session-stop]')).toHaveCount(0, { timeout: 20_000 });
  });

  test('perp 票据：七种订单类型、买卖/只减仓/校验、待审批→批准/拒绝', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await openStrategyList(page);
    const name = `Workbench Ticket ${unique('j13b')}`;
    await createStrategyViaWizard(page, name);
    await startPaperRun(page, name, {
      paperExecutorIds: ['paper:binance:linear-usdt'],
      riskRuleId: 'human-approval',
    });

    const ticket = await openDockTicket(page);
    await pickTicketSymbol(page, 'BTC/USDT');
    await expect(ticket).toHaveAttribute('data-ticket-kind', 'perp');
    // 合约票据的盘口必须真的订上：spot 的故事由 J12 覆盖，perp 走的是
    // `family=perp` + `contract` 这条身份，缺了它宿主只会在能力检查处回 not-covered。
    await expect(ticket).toHaveAttribute('data-book', 'ready', { timeout: 25_000 });
    await expect(ticket.locator('[data-ticket-reduce-only]')).toBeVisible();
    await expect(ticket.locator('[data-ticket-tpsl-toggle]')).toBeVisible();
    // 合约票据默认按 USDT 报数量；这条故事要下 0.001 BTC 的纸面单，先切到币种。
    const unitSelect = ticket.locator('[data-ticket-unit]');
    if (await unitSelect.count() > 0) await unitSelect.selectOption('coin');
    const typeSelect = ticket.locator('[data-ticket-type-select]');
    expect(await typeSelect.locator('option').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('value'))))
      .toEqual([...TICKET_TYPES]);

    await test.step('七种订单类型的字段与校验', async () => {
      for (const type of TICKET_TYPES) {
        await typeSelect.selectOption(type);
        await expect(ticket.locator('[data-ticket-type]')).toHaveAttribute('data-ticket-type', type);
        const hasPrice = type !== 'market';
        const hasTrigger = type === 'stop-limit' || type === 'stop-market' || type === 'take-profit-limit' || type === 'take-profit-market';
        const hasTrailing = type === 'trailing-stop';
        await expect(ticket.locator('[data-ticket-price]')).toHaveCount(hasPrice ? 1 : 0);
        await expect(ticket.locator('[data-ticket-trigger]')).toHaveCount(hasTrigger ? 1 : 0);
        await expect(ticket.locator('[data-ticket-trailing]')).toHaveCount(hasTrailing ? 1 : 0);
        await ticket.locator('[data-ticket-qty]').fill('0.001');
        if (hasPrice) await ticket.locator('[data-ticket-price]').fill('50000');
        if (hasTrigger) await ticket.locator('[data-ticket-trigger]').fill('49000');
        if (hasTrailing) await ticket.locator('[data-ticket-trailing]').fill('1');
        await expect(ticket.locator('[data-ticket-submit]')).toBeEnabled();
      }
      await typeSelect.selectOption('limit');
      await ticket.locator('[data-ticket-price]').fill('50000');
      await ticket.locator('[data-ticket-price]').fill('');
      await expect(ticket.locator('[data-ticket-error]')).toContainText(/Enter a price|请输入价格|价格/);
      await expect(ticket.locator('[data-ticket-submit]')).toBeDisabled();
      await page.screenshot({ path: testInfo.outputPath('us53-ticket-types.png'), fullPage: true });
    });

    await test.step('开多/开空、开仓/平仓与止盈止损开关', async () => {
      await typeSelect.selectOption('limit');
      await ticket.locator('[data-ticket-price]').fill('50000');
      await expect(ticket.locator('[data-ticket-submit-long]')).toContainText(/Long|开多/);
      await expect(ticket.locator('[data-ticket-submit-short]')).toContainText(/Short|开空/);

      const closeTab = ticket.locator('[data-ticket-mode="close"]');
      const reduce = ticket.locator('[data-ticket-reduce-only]');
      await closeTab.click();
      await expect(reduce).toHaveAttribute('aria-checked', 'true');
      await expect(ticket.locator('[data-ticket-submit-long]')).toContainText(/Close short|平空/);
      await expect(ticket.locator('[data-ticket-submit-short]')).toContainText(/Close long|平多/);
      await ticket.locator('[data-ticket-mode="open"]').click();
      await expect(reduce).toHaveAttribute('aria-checked', 'false');

      const tpsl = ticket.locator('[data-ticket-tpsl-toggle]');
      await tpsl.click();
      await expect(ticket.locator('[data-ticket-tp]')).toBeVisible();
      await expect(ticket.locator('[data-ticket-sl]')).toBeVisible();
      await tpsl.click();
      await expect(ticket.locator('[data-ticket-tp]')).toHaveCount(0);
    });

    await test.step('待审批：批准后成交', async () => {
      await typeSelect.selectOption('limit');
      await ticket.locator('[data-ticket-qty]').fill('0.001');
      await ticket.locator('[data-ticket-price]').fill('50000');
      await submitTicket(page);

      const approval = page.locator('[data-approval-panel]');
      await expect(approval).toBeVisible({ timeout: 20_000 });
      await expect(approval).toHaveAttribute('data-outcome', 'pending');
      await expect(approval.locator('[data-approval-status]')).toContainText(/Pending|待/);
      await expect(approval).toContainText('BTC/USDT');
      await expect(approval).toContainText('0.001');
      await expect(approval.locator('[data-approval-policy]')).toHaveCount(3);
      await expect(approval.locator('[data-approval-policy="reject"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(approval.locator('[data-approval-policy-line]')).toContainText(/Auto-?reject|自动拒绝/);
      await page.screenshot({ path: testInfo.outputPath('us53-approval.png'), fullPage: true });

      await approval.locator('[data-approval-action="allow"]').click();
      await expect(page.locator('[data-approval-panel]')).toHaveCount(0, { timeout: 20_000 });
      await openDockTab(page, 'positions');
      const position = page.locator('[data-pos-row]').filter({ hasText: 'BTC/USDT' });
      await expect(position).toBeVisible({ timeout: 20_000 });
      await expect(position).toContainText('0.001');

      await page.locator('[data-view-tab="history"]').click();
      const orders = page.locator('[data-records="orders"] [data-record-row]');
      await expect(orders).toHaveCount(1, { timeout: 20_000 });
      await expect(orders.first()).toContainText('BTC/USDT');
      await expect(orders.first()).toContainText(/Filled|已成交/);
      await page.screenshot({ path: testInfo.outputPath('us53-approved.png'), fullPage: true });
    });

    await test.step('拒绝第二笔：不产生新成交', async () => {
      await openDockTab(page, 'order');
      const second = page.locator('[data-ticket]');
      // 第一次审批后票据会回到目录第一行；真实用户会重新选回白名单里的标的。
      await pickTicketSymbol(page, 'BTC/USDT');
      // 审批后票据会按新的视图重挂，单位回到默认的 USDT；再切回币种。
      const secondUnit = second.locator('[data-ticket-unit]');
      if (await secondUnit.count() > 0) await secondUnit.selectOption('coin');
      await second.locator('[data-ticket-type-select]').selectOption('limit');
      await second.locator('[data-ticket-qty]').fill('0.001');
      await second.locator('[data-ticket-price]').fill('50000');
      await submitTicket(page);
      const approval = page.locator('[data-approval-panel]');
      await expect(approval).toBeVisible({ timeout: 20_000 });
      await approval.locator('[data-approval-action="reject"]').click();
      await expect(page.locator('[data-approval-panel]')).toHaveCount(0, { timeout: 20_000 });

      await page.locator('[data-view-tab="history"]').click();
      const filled = page.locator('[data-records="orders"] [data-record-row]').filter({ hasText: /Filled|已成交/ });
      await expect(filled).toHaveCount(1, { timeout: 20_000 });
      await openDockTab(page, 'positions');
      await expect(page.locator('[data-pos-row]').filter({ hasText: 'BTC/USDT' })).toContainText('0.001');
    });

    await page.locator('[data-session-stop]').click();
    await expect(page.locator('[data-session-stop]')).toHaveCount(0, { timeout: 20_000 });
  });
});
