// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Alpaca 官方 Paper 账户（testnet）在真实页面里的完整交易闭环。
 *
 * mock 由 `e2e/fixtures/mock-trading-http.mjs` 起在本地；`scripts/e2e.mjs` 把
 * `DSH_INVEST_ALPACA_PAPER_BASE` 指过去。这里证明：设置页探针 → 派生账户卡 →
 * 建策略/执行会话 → 票据下单 → 挂单 → 原生改单（PATCH replace 换单号）→ 撤单，
 * 每一步都是真实点击，订单事实来自执行会话日志。
 */

import { expect, test } from '@playwright/test';
import {
  closeSettings, enterTrading, openExchangeTab, openManageWorkspace, openManualOrder,
  readCliToken, unique,
} from '../../../support/trading.ts';
import type { Page } from '@playwright/test';

async function derivedAccountId(page: Page, exchangeId: string, executorId: string): Promise<string> {
  const id = await page.evaluate(async ({ exchangeId, executorId }) => {
    const connections = await (await fetch('/dsh-invest/trading/exchanges')).json() as {
      connections?: Array<{ id?: string; exchangeId?: string; createdAt?: number }>;
    };
    const latest = [...(connections.connections ?? [])]
      .filter((one) => one.exchangeId === exchangeId)
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0];
    const state = await (await fetch('/dsh-invest/trading/state')).json() as {
      accounts?: { items?: Array<{ id?: string; executorId?: string; connectionId?: string }> };
    };
    const account = (state.accounts?.items ?? []).find((one) => one.connectionId === latest?.id && one.executorId === executorId);
    return account?.id ?? null;
  }, { exchangeId, executorId });
  if (id === null) throw new Error('derived Alpaca account not found');
  return id;
}

type OrderLite = { readonly status?: string; readonly price?: string; readonly previousPrice?: string; readonly previousQty?: string; readonly venueOrderId?: string };

/** 直接从会话视图读订单事实；不依赖页面那一帧的渲染。 */
async function readOrders(page: Page, sessionId: string): Promise<OrderLite[]> {
  return await page.evaluate(async (id) => {
    const response = await fetch(`/dsh-invest/executor-sessions/${id}`);
    const view = await response.json() as { orders?: OrderLite[] };
    return view.orders ?? [];
  }, sessionId);
}

/** 离开会话页再经管理列表打开它，拿一份重新读取的视图。 */
async function reopenToOrders(page: Page, sessionId: string): Promise<void> {
  const back = page.getByRole('button', { name: /^Back$/ }).first();
  if (await back.isVisible().catch(() => false)) {
    await back.click({ timeout: 8_000 });
    await page.waitForTimeout(600);
  }
  await openManageWorkspace(page);
  const row = page.locator('li').filter({ hasText: sessionId }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.getByRole('button', { name: /^(Open|打开)$/i }).first().click();
  await expect(page.locator(`[data-executor-session-page][data-executor-session-id="${sessionId}"]`))
    .toBeVisible({ timeout: 20_000 });
  const dock = page.locator('[data-dock]');
  await expect(dock).toBeVisible({ timeout: 15_000 });
  if (await dock.getAttribute('data-collapsed') === 'true') await page.locator('[data-dock-fold]').click();
  await page.locator('[data-dock-tab="orders"]').click();
}

/** 建一条带结构化标的 allowlist 的股票策略（venue + market + ticker 一并带上）。 */
async function createStockStrategy(page: Page, id: string, name: string, ticker: string, venue: string): Promise<string> {
  await openManageWorkspace(page);
  const token = await readCliToken();
  if (token === undefined) throw new Error('missing CLI token');
  await page.evaluate(async ({ id, name, token, ticker, venue }) => {
    const prefix = 'dsh-invest:session-workspace:';
    const key = Object.keys(localStorage).find((entry) => entry.startsWith(prefix));
    const agentSessionId = key === undefined ? '' : key.slice(prefix.length);
    const headers = {
      'content-type': 'application/json',
      ...(agentSessionId === '' ? {} : { 'x-dsh-invest-session': agentSessionId }),
      'x-dsh-invest-token': token,
    };
    const state = await (await fetch('/dsh-invest/trading/state', { headers })).json() as { strategies: { revision: number } };
    const created = await fetch('/dsh-invest/trading/strategies', {
      method: 'POST', headers,
      body: JSON.stringify({
        id, slug: id, name, createdAt: Date.now(), updatedAt: Date.now(),
        riskRuleId: 'full-access',
        riskRuleConfig: {
          limits: {
            maxOrderNotional: 1_000_000,
            symbolAllowlist: [{ venue, ticker, market: 'stock' }],
          },
        },
        baseRevision: state.strategies.revision,
      }),
    });
    if (!created.ok) throw new Error(`strategy ${created.status}: ${await created.text()}`);
  }, { id, name, token, ticker, venue });
  await page.getByTestId('manage-refresh').click();
  await expect(page.getByTestId('session-strategy').locator(`option[value="${id}"]`)).toHaveCount(1, { timeout: 20_000 });
  await page.getByTestId('session-strategy').selectOption(id);
  return id;
}

/**
 * 建一条绑定账户的 Executor Session。创建后页面通常自动打开；列表没刷新时
 * 点一次 Refresh 再从列表的 Open 进去，避免把慢一步的跳转当失败。
 */
async function createLiveSession(page: Page, accountId: string): Promise<string> {
  await page.getByTestId('session-account').selectOption(accountId);
  await page.getByTestId('session-risk').selectOption('full-access');
  const created = page.waitForResponse((response) => response.request().method() === 'POST'
    && response.url().includes('/dsh-invest/executor-sessions'));
  await page.getByTestId('session-create').click();
  const body = await (await created).json() as { executorSessionId?: string };
  if (body.executorSessionId === undefined) throw new Error('executor session create returned no id');
  const shell = page.locator('.dsh-invest-session-page');
  const opened = await shell.waitFor({ state: 'visible', timeout: 12_000 }).then(() => true).catch(() => false);
  if (opened) return body.executorSessionId;
  const refresh = page.getByRole('button', { name: /^(Refresh|刷新)$/i }).first();
  if (await refresh.isVisible().catch(() => false)) await refresh.click();
  const row = page.locator('li').filter({ hasText: body.executorSessionId }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.getByRole('button', { name: /^(Open|打开)$/i }).first().click();
  await expect(shell).toBeVisible({ timeout: 20_000 });
  return body.executorSessionId;
}

test.describe('Alpaca Paper 原生交易与改单', () => {
  test('探针派生账户 → 下单 → 原生改单 → 撤单', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const base = process.env.DSH_INVEST_ALPACA_PAPER_BASE;
    if (base !== undefined && base !== '') await page.request.post(`${base}/__reset`);
    await page.goto(process.env.DSH_E2E_URL ?? '', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_000);

    const panel = await openExchangeTab(page);
    await panel.getByTestId('exchange-id').selectOption('alpaca');
    await panel.getByTestId('exchange-mode').selectOption('testnet');
    await panel.getByTestId('exchange-label').fill(`E2E Alpaca ${Date.now().toString(36)}`);
    await panel.getByTestId('exchange-api-key').fill('e2e-alpaca-key');
    await panel.getByTestId('exchange-api-secret').fill('e2e-alpaca-secret');
    await panel.getByTestId('exchange-probe').click();
    const probe = panel.locator('.dsh-invest-exchange-probe');
    await expect(probe).toHaveAttribute('data-kind', 'done', { timeout: 30_000 });
    await expect(panel.locator('.dsh-invest-exchange-derived[data-kind="account"]').first())
      .toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('alpaca-probe.png'), fullPage: true });

    const accountId = await derivedAccountId(page, 'alpaca', 'testnet:alpaca:stock');
    await closeSettings(page);
    await enterTrading(page);
    await createStockStrategy(page, unique('e2e-alpaca'), 'E2E Alpaca Strategy', 'AAPL', 'alpaca');
    const sessionId = await createLiveSession(page, accountId);

    await openManualOrder(page);
    await expect(page.locator('[data-ticket-qty]')).toBeVisible({ timeout: 20_000 });
    await page.locator('[data-ticket-qty]').fill('2');
    await page.locator('[data-ticket-price]').fill('100');
    const submit = page.locator('[data-ticket-submit]');
    await expect(submit).toBeEnabled({ timeout: 15_000 });
    await submit.click();

    await page.locator('[data-dock-tab="orders"]').click();
    const rows = page.locator('[data-dock-order-row]');
    await expect(rows.first()).toBeVisible({ timeout: 20_000 });
    await expect(rows.first()).toContainText('AAPL');
    await expect(rows.first()).toContainText('100');
    await page.screenshot({ path: testInfo.outputPath('alpaca-order-placed.png'), fullPage: true });

    // 原生改单：点改价 → 票据预填 → 改价 101 → 提交 order.modify（不是撤单重下）。
    await rows.first().locator('[data-order-action="amend"]').click();
    const price = page.locator('[data-ticket-price]');
    const amendTicket = page.locator('[data-ticket-amend="true"]');
    await expect(amendTicket).toBeVisible({ timeout: 20_000 });
    await expect(amendTicket).toContainText(/Amend order|改单/);
    const unit = amendTicket.locator('[data-ticket-unit]');
    await expect(unit).toBeVisible();
    expect(await unit.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expect(amendTicket.locator('[data-ticket-type-option]')).toHaveCount(0);
    await expect(amendTicket.locator('[data-ticket-side-buy]')).toHaveCount(0);
    await expect(amendTicket.locator('[data-ticket-instrument]')).toHaveCount(0);
    await expect(price).toHaveValue('100');
    await expect(amendTicket.locator('[data-ticket-amend-price-was]')).toContainText(/Was 100|原价 100/);
    await price.fill('101');
    await expect(amendTicket.locator('[data-ticket-amend-summary]')).toContainText(/Price 100 → 101|价格 100 → 101/);
    const amendSubmit = page.locator('[data-ticket-submit]');
    await expect(amendSubmit).toBeEnabled({ timeout: 15_000 });
    await expect(amendSubmit).toContainText(/Save amendment|保存改单/);
    await page.screenshot({ path: testInfo.outputPath('alpaca-order-amend-ticket.png'), fullPage: true });
    await amendSubmit.click();
    await expect.poll(async () => (await readOrders(page, sessionId))[0]?.price, { timeout: 20_000 }).toBe('101');
    await expect.poll(async () => (await readOrders(page, sessionId))[0]?.previousPrice, { timeout: 20_000 }).toBe('100');
    await reopenToOrders(page, sessionId);
    await expect(rows.first()).toContainText('101', { timeout: 20_000 });
    await expect(rows.first().locator('[data-order-amended]')).toContainText(/Amended|已改单/);
    await expect(rows.first().locator('[data-order-previous-price]')).toContainText('100 → 101');
    await page.locator('[data-view-tab="trajectory"]').click();
    const trajectoryTypes = page.locator('[data-trajectory-event-type]');
    await expect(trajectoryTypes.first()).toBeVisible({ timeout: 15_000 });
    const typeLabels = await trajectoryTypes.allTextContents();
    expect(typeLabels.length).toBeGreaterThan(0);
    expect(typeLabels.every((label) => !label.includes('/'))).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('alpaca-trajectory-event-names.png'), fullPage: true });
    await page.locator('[data-view-tab="chat"]').click();
    await page.screenshot({ path: testInfo.outputPath('alpaca-order-amended.png'), fullPage: true });

    await rows.first().locator('[data-order-action="cancel"]').click();
    await expect.poll(async () => (await readOrders(page, sessionId))[0]?.status, { timeout: 20_000 }).toBe('canceled');
    await reopenToOrders(page, sessionId);
    await expect(rows).toHaveCount(0, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('alpaca-order-cancelled.png'), fullPage: true });
  });
});
