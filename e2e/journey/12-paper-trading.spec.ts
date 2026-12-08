// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 J12：一个人把 paper 交易完整地走一遍。
 *
 * 轨迹：策略页新建策略 → 策略行的「执行会话」→ 核对 Binance 现货模拟盘、起始资金
 * 10000、BTC/USDT、完全权限 → 启动 → 等图表页加载完 → 底部「下单」看盘口、切市价、
 * 买 0.001 BTC/USDT → 时间线确认受理与余额更新 → 看持仓、挂单空态、权益与敞口 →
 * 从持仓「平仓」市价卖出 → 复盘订单与成交 → 停止会话 → 核对会话目录的 `session.sqlite`。
 *
 * 断言只钉形状与数量，不钉某一刻的 BTC 价格；成交价由 paper 撮合给。
 */
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from '@playwright/test';
import { workspaceDir } from '../support/env.ts';
import { openChart, openDockTicket, openTrading } from '../support/trading.ts';
import { bestBookPrice, createStrategyViaWizard, openDockTab, pickTicketSymbol, startPaperRun, submitTicket, unique } from './helpers.ts';

/** 会话日志里的一行；只读用到的字段。 */
interface SessionEvent {
  readonly type?: string;
  readonly data?: Record<string, unknown>;
}

test.describe('US-52 真实用户 paper 交易过程', () => {
  test('从建策略到平仓复盘，纸面盘每一步都留下证据', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const name = `Journey Paper Trade ${unique('j12')}`;

    await test.step('进入策略页并新建策略', async () => {
      // 图表页还在后台读图表列表；等它落定再切页，否则迟到的完成会把 tab 切回图表。
      await openChart(page);
      await expect(page.locator('.dsh-invest-chart-tabs-loading')).toHaveCount(0, { timeout: 90_000 });
      await openTrading(page);
      const legacyBack = page.getByTestId('manage-back');
      if (await legacyBack.isVisible().catch(() => false)) await legacyBack.click();
      await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 30_000 });

      await createStrategyViaWizard(page, name);
      const row = page.locator('tr.dsh-invest-strategy-row').filter({ hasText: name }).first();
      await expect(row).toBeVisible({ timeout: 20_000 });
      await expect(row.getByRole('button', { name: /Executor Session|执行会话/ })).toBeVisible();
    });

    const shell = await test.step('起 paper 会话并核对启动参数', async () => {
      const surface = await startPaperRun(page, name, {
        riskRuleId: 'full-access',
        beforeStart: async (launcher) => {
          await expect(launcher.locator('[data-paper-executor="paper:binance:spot"]'))
            .toHaveAttribute('data-active', 'true');
          await expect(page.getByTestId('session-paper-cash')).toHaveValue('10000');
          await expect(page.getByTestId('session-symbol-chips')).toContainText('BTC/USDT');
          await expect(launcher.locator('.dsh-invest-session-receipt')).toContainText(/完全权限|Full access/);
          await expect(launcher.locator('.dsh-invest-session-receipt')).toContainText(/BTC\/USDT/);
          await expect(launcher.locator('.dsh-invest-session-start')).toBeEnabled();
        },
      });
      await expect(page.locator('[data-executor-session-page]')).toBeVisible({ timeout: 30_000 });
      // Chat 改版后，会话启动是一条 session intro 卡，不再是居中的「开始运行」通知。
      await expect(surface.locator('[data-chat-session-intro]')).toBeVisible({ timeout: 20_000 });
      await expect(surface.locator('[data-chat-session-intro]')).toContainText(/Executor session started|执行会话已启动/);
      await expect(surface).toContainText(/Paper|模拟盘/);
      return surface;
    });

    const executorSessionId = await page.locator('[data-executor-session-page]')
      .getAttribute('data-executor-session-id');
    expect(executorSessionId, '执行会话页要带 id').toBeTruthy();

    await test.step('开出来就先回报持仓快照，不必等第一笔成交', async () => {
      await openDockTab(page, 'positions');
      // 账户卡先出现：权益来自执行器接入时公布的那份快照，而不是「还没有持仓快照」。
      await expect(page.locator('[data-pos-group]')).toHaveCount(1, { timeout: 20_000 });
      await expect(page.locator('[data-pos-group-empty]')).toContainText(/没有持仓|no positions/i);
      await expect(page.locator('[data-pos-empty]')).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath('us52-fresh-snapshot.png'), fullPage: true });
    });

    await test.step('看盘口、核对票据并市价买入', async () => {
      const ticket = await openDockTicket(page);
      await pickTicketSymbol(page, 'BTC/USDT');
      await expect(ticket).toHaveAttribute('data-ticket-kind', 'spot');
      await expect(ticket).toHaveAttribute('data-book', 'ready', { timeout: 25_000 });
      await expect(ticket).toContainText('BTC/USDT');
      await expect(ticket).toContainText(/Paper|模拟盘/);
      await expect(ticket.locator('[data-ticket-position]')).toHaveText('—');
      expect(await bestBookPrice(ticket, 'ask')).toBeGreaterThan(0);

      await ticket.locator('[data-ticket-type-option="market"]').click();
      await expect(ticket.locator('[data-ticket-price]')).toHaveCount(0);
      await expect(ticket.locator('[data-ticket-submit]')).toContainText(/Buy|买入/);
      await expect(ticket.locator('[data-ticket-submit]')).toContainText('BTC/USDT');
      await page.locator('[data-ticket-qty]').fill('0.001');
      await submitTicket(page);

      // 时间线是用户能看到的受理回执，比只断言「元素消失」更接近真实确认。
      await expect(shell).toContainText(/Place order|下单/);
      await expect(shell).toContainText(/Filled|已成交/);
      await expect(shell).toContainText(/Account balance updated|账户余额已更新/);
    });

    const position = await test.step('看持仓、挂单空态与账户权益', async () => {
      await openDockTab(page, 'positions');
      const holding = page.locator('[data-pos-row]').filter({ hasText: 'BTC/USDT' });
      await expect(holding).toBeVisible({ timeout: 20_000 });
      await expect(holding).toContainText('0.001');
      await expect(holding).toContainText(/Entry price|开仓价格/);
      await expect(holding).toContainText(/Mark|标记/);
      await expect(holding).toContainText(/Value|市值/);
      await expect(holding).toContainText(/PnL|盈亏/);
      await expect(holding.locator('[data-pos-action="close"]')).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('us52-holding.png'), fullPage: true });

      // 市价单立即成交，所以「挂单」页应当是空的。
      await openDockTab(page, 'orders');
      await expect(page.locator('[data-orders-empty]')).toContainText(/No open orders|暂无挂单/);

      await page.locator('[data-view-tab="trade"]').click();
      const equity = page.locator('[data-kpi="equity"]');
      await expect(equity).not.toContainText(/unread|尚未读取|—/);
      const equityValue = Number((await equity.locator('.dsh-invest-executor-session-trade-kpi-value').innerText())
        .replaceAll(/[^0-9.]/gu, ''));
      expect(equityValue).toBeGreaterThan(9_000);
      expect(equityValue).toBeLessThan(11_000);
      await expect(page.locator('[data-kpi="exposure"]')).toContainText(/%/u);
      await page.screenshot({ path: testInfo.outputPath('us52-equity.png'), fullPage: true });
      return holding;
    });

    await test.step('从持仓平仓', async () => {
      await openDockTab(page, 'positions');
      await position.locator('[data-pos-action="close"]').click();
      const closeTicket = page.locator('[data-ticket]');
      await expect(closeTicket).toHaveAttribute('data-side', 'sell', { timeout: 15_000 });
      await expect(closeTicket.locator('[data-ticket-type="market"]')).toBeVisible();
      // 票据的标的池是目录前 80 行，不含 BTC/USDT；平仓 seed 必须按持仓的标的落票。
      await expect(closeTicket.locator('[data-ticket-instrument-picker]')).toContainText('BTC/USDT');
      await expect(page.locator('[data-ticket-qty]')).toHaveValue('0.001');
      await expect(closeTicket.locator('[data-ticket-submit]')).toContainText(/Sell|卖出/);
      await expect(closeTicket).toHaveAttribute('data-book', 'ready', { timeout: 25_000 });
      await submitTicket(page);
      await openDockTab(page, 'positions');
      await expect(page.locator('[data-pos-row]').filter({ hasText: 'BTC/USDT' })).toHaveCount(0, { timeout: 20_000 });
      await expect(page.locator('[data-pos-group-empty]')).toContainText(/没有持仓|no positions/i);
    });

    await test.step('复盘订单与成交', async () => {
      await page.locator('[data-view-tab="history"]').click();
      const orders = page.locator('[data-records="orders"] [data-record-row]');
      await expect(orders).toHaveCount(2, { timeout: 20_000 });
      await expect(orders.filter({ hasText: /Buy|买入/ })).toHaveCount(1);
      await expect(orders.filter({ hasText: /Sell|卖出/ })).toHaveCount(1);
      await expect(orders.filter({ hasText: /Filled|已成交/ })).toHaveCount(2);
      await expect(orders.first()).toContainText('BTC/USDT');
      await page.screenshot({ path: testInfo.outputPath('us52-orders.png'), fullPage: true });

      await page.locator('[data-view-tab="fills"]').click();
      const fills = page.locator('[data-records="fills"] [data-record-row]');
      await expect(fills).toHaveCount(2, { timeout: 20_000 });
      await expect(fills.filter({ hasText: /Buy|买入/ })).toHaveCount(1);
      await expect(fills.filter({ hasText: /Sell|卖出/ })).toHaveCount(1);
      // 成交的手续费在行展开后的明细里；明细是手风琴，一次只展开一行。
      for (let index = 0; index < 2; index += 1) {
        await fills.nth(index).locator('[data-record-toggle]').click();
        const detail = page.locator('[data-records="fills"] [data-record-detail]');
        await expect(detail).toHaveCount(1);
        await expect(detail).toContainText(/Fee|手续费/);
      }
      await page.screenshot({ path: testInfo.outputPath('us52-fills.png'), fullPage: true });

      await page.locator('[data-view-tab="trade"]').click();
      await expect(page.locator('[data-kpi="exposure"]')).toContainText('0.00%');
      const pnl = page.locator('[data-kpi="pnl"]');
      await expect(pnl).not.toContainText(/unread|尚未读取|—/);
      await expect(pnl.locator('.dsh-invest-executor-session-trade-kpi-value')).toContainText(/\d/u);
    });

    await test.step('停止会话', async () => {
      await page.locator('[data-session-stop]').click();
      await expect(page.locator('[data-session-stop]')).toHaveCount(0, { timeout: 20_000 });
      await expect(page.locator('[data-executor-session-page]')).toBeVisible();
    });

    await test.step('核对会话落盘', async () => {
      const database = join(workspaceDir(), '.dsh', 'invest', 'executor-sessions', executorSessionId!, 'session.sqlite');
      const db = new DatabaseSync(database, { readOnly: true });
      const sessionRow = db.prepare('SELECT header, state FROM session WHERE session_id = ?')
        .get(executorSessionId!) as { readonly header?: string; readonly state?: string } | undefined;
      expect(sessionRow?.state, '停会话后状态应落成 stopped').toBe('stopped');
      const header = JSON.parse(sessionRow?.header ?? '{}') as {
        readonly accounts?: readonly Record<string, unknown>[];
      };
      expect(header.accounts?.[0]?.['mode']).toBe('paper');
      expect(header.accounts?.[0]?.['executorId']).toBe('paper:binance:spot');
      expect(header.accounts?.[0]?.['initialCash']).toBe(10_000);

      const rows = db.prepare('SELECT body FROM event WHERE session_id = ? ORDER BY seq')
        .all(executorSessionId!) as readonly { readonly body?: string }[];
      const events = rows.flatMap((row) => {
        const parsed = row.body === undefined ? undefined : JSON.parse(row.body) as SessionEvent;
        return parsed === undefined ? [] : [parsed];
      });
      const filled = events.filter((event) => event.type === 'order/filled');
      const fills = events.filter((event) => event.type === 'fill/fill');
      expect(filled).toHaveLength(2);
      expect(fills).toHaveLength(2);
      expect(filled.map((event) => event.data?.['side']).sort()).toEqual(['buy', 'sell']);
      for (const fill of fills) {
        // 成交标的是结构化身份（venue/ticker/market），不是拼好的字符串。
        const instrument = fill.data?.['instrument'] as { readonly ticker?: unknown } | undefined;
        expect(String(instrument?.ticker)).toBe('BTC/USDT');
        expect(fill.data?.['qty']).toBeCloseTo(0.001, 8);
        expect(Number(fill.data?.['price'])).toBeGreaterThan(0);
      }
      db.close();
    });

    await page.screenshot({ path: testInfo.outputPath('us52-stopped.png'), fullPage: true });
  });
});
