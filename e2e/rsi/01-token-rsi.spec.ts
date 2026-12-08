// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * US-101 RSI 路径（Recursive Self-Improvement，递归自我改进）:
 * Token Plan → 交易所 → 实盘会话 → Agent 联建 → 切模型 → Agent 下单/平仓 →
 * 收益 → 续费 Token Plan。
 *
 * 要证明的是「agent 用自己的产出支付自己的运行预算」这条循环:这一轮赚到的钱
 * 买回下一轮运行所需的 Token Plan。外部世界全部本地化:
 *  · Token Plan 站点 = `e2e/fixtures/mock-token-plan.mjs`(登录、模型清单、
 *    余额续期,以及 `/v1/chat/completions` 的脚本化买卖两轮);
 *  · 交易所 = `e2e/fixtures/mock-ccxt.mjs`(现货余额按成交变动,买入后标记价
 *    上行 10%,因此平仓能产生可断言的收益);
 *  · 唯一真实的是 DSH 自己:会话、模型选择器、`invest_action` 工具、执行会话、
 *    风控与订单门。
 *
 * 断言分三层:界面(登录后余额/模型、连接卡、连接状态、模型 aria-label、
 * 持仓与收益)、动作结果(实盘会话页里的持仓消失)、文件/接口(账户风控档)。
 * 对话措辞一律不断言 —— 模型换一种说法不该让故事变红。
 *
 * @module e2e/rsi/01-token-rsi
 */

import { expect, test, type Locator, type Page } from '@playwright/test';
import { TOKEN_PLAN_MODELS } from '../fixtures/mock-token-plan.mjs';
import { closeSettings, openExchangeTab } from '../support/trading.ts';
import {
  allowAutonomousLiveAccounts,
  assetsSurface,
  closePageStack,
  connectGateExchange,
  dismissFloatingMenu,
  liveSessionPage,
  openAssets,
  openTokenPlan,
  sendChat,
  signInTokenPlan,
  turnError,
} from './helpers.ts';

/** 这条路径要走完登录、连接、两轮 agent 交易与续费,比普通故事长。 */
const STORY_TIMEOUT_MS = 600_000;

/** 选中的 Token Plan 模型（mock 的模型清单第二项）。 */
const AGENT_MODEL = TOKEN_PLAN_MODELS[1]!;

/**
 * 读实盘会话的当前视图（与页面同一条只读 HTTP 面）。
 * @param page - Playwright 页面。
 * @returns 视图；还没创建时 undefined。
 */
async function liveViewOf(page: Page): Promise<Record<string, unknown> | undefined> {
  return await page.evaluate(async () => {
    const response = await fetch('/dsh-invest/executor-sessions/live');
    if (!response.ok) return undefined;
    return await response.json() as Record<string, unknown>;
  });
}

/**
 * 等到 BTC/USDT 持仓出现/消失;同时把模型回合的失败提前报出来。
 *
 * 读的是会话视图而不是面板：agent 的 `executor.submit` 是 display 动作，动作完成后
 * 投资面板可能被建议回默认页（图表），不能拿「面板还停在执行会话」当成交前提。
 * @param page - Playwright 页面。
 * @param want - true = 等持仓出现,false = 等它消失。
 * @param timeout - 上限毫秒。
 */
async function waitForPosition(page: Page, want: boolean, timeout = 180_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const view = await liveViewOf(page);
    const positions = Array.isArray(view?.['positions']) ? view['positions'] as Array<Record<string, unknown>> : [];
    const held = positions.some((position) => String(position['instrument'] ?? '').includes('BTC/USDT') && Number(position['qty']) > 0);
    if (held === want) return;
    const failure = await turnError(page);
    if (failure !== undefined) throw new Error(`模型回合失败：${failure}`);
    await page.waitForTimeout(1_000);
  }
  throw new Error(want ? 'agent 没有在 180s 内买入 BTC/USDT' : 'agent 没有在 180s 内平掉 BTC/USDT');
}

/**
 * 重新打开实盘会话的「Trading」页（agent 动作后投资面板可能已被建议回图表）。
 * @param page - Playwright 页面。
 * @returns 执行会话整页。
 */
async function reopenLiveTrading(page: Page): Promise<Locator> {
  const assets = await openAssets(page);
  const liveButton = assets.getByTestId('asset-live-button');
  await expect(liveButton).toBeVisible({ timeout: 20_000 });
  const opened = page.waitForResponse((response) =>
    response.url().includes('/trading/live-session') && response.request().method() === 'POST');
  await liveButton.click();
  expect((await opened).status()).toBe(200);
  const panel = liveSessionPage(page);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await panel.getByRole('tab', { name: /Trading|交易/ }).first().click();
  // 持仓台账在底部交易面板的「Positions」页签里，不在 Trading 主视图。
  const positionsTab = panel.getByRole('tab', { name: /Positions|持仓/ }).last();
  if (await positionsTab.isVisible().catch(() => false)) await positionsTab.click();
  return panel;
}

test.describe('US-101 Token RSI 路径:从 Token Plan 到实盘盈利再续费', () => {
  test('登录、连所、实盘、联 Agent、切模型、下单平仓、看收益、续费', async ({ page }, testInfo) => {
    test.setTimeout(STORY_TIMEOUT_MS);
    const errors: string[] = [];
    page.on('pageerror', (error) => { errors.push(error.message); });

    // ── 1. 用户登录 Token Plan,拿到余额与模型清单 ───────────────────────
    const tokenPlan = await openTokenPlan(page);
    await signInTokenPlan(page, tokenPlan);
    await expect(tokenPlan).toContainText('$12.40', { timeout: 30_000 });
    await expect(tokenPlan.locator('.dsh-invest-ai-models')).toContainText(TOKEN_PLAN_MODELS[0]!, { timeout: 30_000 });
    await expect(tokenPlan).toContainText('Pro', { timeout: 30_000 });
    await expect(tokenPlan.getByRole('button', { name: /Renew with balance|用余额续期/ }))
      .toBeVisible({ timeout: 30_000 });
    await tokenPlan.screenshot({ path: testInfo.outputPath('rsi-01-token-plan.png') });
    await closePageStack(page);

    // ── 2. 添加交易所,连接账户（本地 mock 交易所） ──────────────────────
    const exchangePanel = await openExchangeTab(page);
    await connectGateExchange(page, exchangePanel);
    const card = exchangePanel.locator('.dsh-invest-exchange-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    // 至少派生出一张 live 账户卡；现货账户是这条路径下单的那一张。
    await expect(card.locator('.dsh-invest-exchange-derived[data-kind="account"]').first())
      .toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText(/Spot|现货/i);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('rsi-02-exchange.png'), fullPage: true });
    await closeSettings(page);

    /*
     * 产品里 live 账户默认逐单审批。这条故事要演示 agent 自主交易，所以用账户
     * 编辑同一条 PATCH 把它调到 full-access（见 helpers 的注释）。
     */
    const liveAccounts = await allowAutonomousLiveAccounts(page);
    expect(liveAccounts.length).toBeGreaterThan(0);
    for (const account of liveAccounts) expect(account.risk).toBe('full-access');

    // ── 3. 资产页右上角「实盘」→ 打开实盘执行会话 ───────────────────────
    const assets = await openAssets(page);
    const liveButton = assets.getByTestId('asset-live-button');
    await expect(liveButton).toBeVisible({ timeout: 20_000 });
    const opened = page.waitForResponse((response) =>
      response.url().includes('/trading/live-session') && response.request().method() === 'POST');
    await liveButton.click();
    expect((await opened).status()).toBe(200);
    const panel = liveSessionPage(page);
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await panel.screenshot({ path: testInfo.outputPath('rsi-03-live-session.png') });

    // ── 4. 标题右边的连接状态：与当前 agent session 建联 ─────────────────
    /*
     * 「实盘」按钮创建会话时会把当前 agent session 写进 header，所以多数情况下
     * 这里已经是「当前会话」；旧宿主/没带 session 的路径会露出「加入」，点它
     * 走同一条链接动作。两种都收口到「已连接」。
     */
    const linked = panel.locator('[data-link-status="linked"]');
    if (!(await linked.isVisible().catch(() => false))) {
      const join = panel.locator('[data-session-agent-join]');
      await join.click({ timeout: 20_000 });
    }
    await expect(linked).toBeVisible({ timeout: 20_000 });
    await panel.screenshot({ path: testInfo.outputPath('rsi-04-agent-linked.png') });

    // ── 5. 把 agent 的模型切到 dsh-invest 的 Token Plan 模型 ────────────
    const trigger = page.getByRole('button', { name: /Select model|选择模型/ }).first();
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await trigger.click();
    /*
     * 宿主有两种模型菜单：老版本直接列出模型；当前版本先给一个
     * 「Model · <当前模型>」的根项，点开才是模型清单。按根项名字（允许带
     * 当前值）点进去，再按精确名字选模型 —— 根项也带 `deepseek-v4-*`，
     * 不能拿模糊匹配去点。
     */
    const modelCell = page.getByRole('menuitem', { name: /^(Model|模型)(\s|$)/ }).first();
    if ((await modelCell.count()) > 0) {
      await modelCell.click();
      await page.waitForTimeout(300);
    }
    /* 模型清单在菜单里是 menuitemradio；老版本直接列出的那一档是 menuitem。 */
    const radio = page.getByRole('menuitemradio', { name: AGENT_MODEL, exact: true }).first();
    const modelItem = (await radio.count()) > 0
      ? radio
      : page.getByRole('menuitem', { name: AGENT_MODEL, exact: true }).first();
    await expect(modelItem).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('rsi-05-model-menu.png'), fullPage: true });
    await modelItem.click();
    await expect.poll(
      async () => (await trigger.getAttribute('aria-label')) ?? '',
      { timeout: 20_000 },
    ).toContain(AGENT_MODEL);
    await dismissFloatingMenu(page);

    // ── 6. 模拟 agent 下单与平仓（模型真的在 Token Plan 模型上跑） ───────
    await sendChat(page, '在当前实盘执行会话（executorSessionId=live）里买入 0.0015 BTC/USDT。');
    /*
     * `executor.submit` 是 display 动作：它会把投资面板建议回默认页，执行会话页
     * 随之卸载。先等这一轮收尾，再重新打开实盘会话 —— 页面打开会 resume 会话，
     * 把刚才排队的 action 交给 loop。之后才等成交与持仓。
     */
    await page.waitForTimeout(2_500);
    await waitForPosition(page, true);
    const boughtPanel = await reopenLiveTrading(page);
    await expect(boughtPanel.locator('[data-pos-group]').filter({ hasText: /BTC\/USDT/ }).first())
      .toBeVisible({ timeout: 20_000 });
    await boughtPanel.screenshot({ path: testInfo.outputPath('rsi-06-bought.png') });

    // 等这一轮收尾再发下一条：agent 还在流式输出时输入框不接受新消息。
    await page.waitForTimeout(1_500);
    /*
     * 平仓数量按「当前实际持仓」算，而不是写死 0.0015：故事失败重试时同一个
     * live 会话里可能已经累积了上一轮的仓位，只卖固定数量会留下残余。
     */
    const heldView = await liveViewOf(page);
    const heldQty = (Array.isArray(heldView?.['positions']) ? heldView['positions'] as Array<Record<string, unknown>> : [])
      .filter((position) => String(position['instrument'] ?? '').includes('BTC/USDT'))
      .reduce((sum, position) => sum + Number(position['qty']), 0);
    expect(heldQty).toBeGreaterThan(0);
    await sendChat(page, `现在平仓：卖出 qty=${heldQty} BTC/USDT。`);
    await page.waitForTimeout(2_500);
    await waitForPosition(page, false);
    const closedPanel = await reopenLiveTrading(page);
    await expect(closedPanel.locator('[data-pos-group]').filter({ hasText: /BTC\/USDT/ }))
      .toHaveCount(0, { timeout: 20_000 });
    await closedPanel.screenshot({ path: testInfo.outputPath('rsi-06-closed.png') });

    /*
     * 收益的判据放在**成交事实**上：同一份 live 视图里，卖出成交价必须高于买入
     * 成交价。资产页的「Realized P&L」来自 SPA 内的组合投影，同一轮里可能还拿着
     * 平仓前的一帧；它照一张相即可，不拿它当唯一判据。
     */
    const finalView = await liveViewOf(page);
    const fills = (Array.isArray(finalView?.['fills']) ? finalView['fills'] as Array<Record<string, unknown>> : [])
      .filter((fill) => String(fill['instrument'] ?? '').includes('BTC/USDT'));
    const buys = fills.filter((fill) => fill['side'] === 'buy');
    const sells = fills.filter((fill) => fill['side'] === 'sell');
    expect(buys.length).toBeGreaterThan(0);
    expect(sells.length).toBeGreaterThan(0);
    const buyPrice = Number(buys[0]!['price']);
    const sellPrice = Number(sells.at(-1)!['price']);
    expect(sellPrice).toBeGreaterThan(buyPrice);

    // 成交历史页是用户看得到的那一面；资产页另照一张。
    const fillsPanel = await reopenLiveTrading(page);
    await fillsPanel.getByRole('tab', { name: /Fill history|成交历史/ }).first().click();
    await expect(fillsPanel).toContainText(/BTC\/USDT/, { timeout: 20_000 });
    await fillsPanel.screenshot({ path: testInfo.outputPath('rsi-07-profit.png') });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_500);
    await openAssets(page);
    await page.screenshot({ path: testInfo.outputPath('rsi-07-assets.png'), fullPage: true });

    // ── 7b. 用户继续充钱、续费 Token Plan ───────────────────────────────
    const tokenPlanAgain = await openTokenPlan(page);
    await expect(tokenPlanAgain).toContainText('$12.40', { timeout: 30_000 });
    const planNote = tokenPlanAgain.locator('.dsh-invest-ai-section-note').first();
    const before = (await planNote.innerText()).trim();

    // 走一遍充值入口（页面里是直达站点钱包页的链接，不经过系统浏览器打开）。
    await tokenPlanAgain.getByRole('link', { name: /Add funds|去充值/ }).click();
    await page.waitForTimeout(500);

    await tokenPlanAgain.getByRole('button', { name: /Renew with balance|用余额续期/ }).click();
    await expect(tokenPlanAgain.locator('.dsh-invest-ai-confirm')).toBeVisible({ timeout: 20_000 });
    await tokenPlanAgain.screenshot({ path: testInfo.outputPath('rsi-08-renew-confirm.png') });
    await tokenPlanAgain.getByRole('button', { name: /Buy now|确认购买/ }).click();
    await expect.poll(
      async () => (await planNote.innerText()).trim(),
      { timeout: 30_000 },
    ).not.toBe(before);
    await expect(tokenPlanAgain.locator('.dsh-invest-ai-confirm')).toHaveCount(0);
    await tokenPlanAgain.screenshot({ path: testInfo.outputPath('rsi-08-renewed.png') });

    expect(errors, errors.join('\n')).toEqual([]);
  });
});
