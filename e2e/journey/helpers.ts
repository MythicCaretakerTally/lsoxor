// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 新用户路径共用的点击动作。
 *
 * 这里只放「人真的会做的那几步」：打开投资、落自选、走完建策略向导、起一个 paper
 * 执行会话。断言留在各故事里，读故事时应能直接看到用户看到了什么。
 *
 * @module e2e/journey/helpers
 */

import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { openChart } from '../support/trading.ts';
import { appUrl } from '../support/env.ts';
import { dismissHostGates } from '../support/gates.ts';
import { forgetOnboarding, onboardingPage } from '../support/onboarding.ts';

export { appUrl, unique } from '../support/env.ts';
export { closeOnboarding, forgetOnboarding, onboardingPage } from '../support/onboarding.ts';
export { dismissHostGates } from '../support/gates.ts';

/**
 * 首跑问卷答完后进入第三屏模板卡。
 *
 * 第三屏是营销漏斗的模板卡，合同是 `onboarding-templates` 根 +
 * `onboarding-template-{watch,paper,chart}` 三张卡；落地前 09–11 三条故事是 fixme。
 * @param page - Playwright 页面。
 * @param market - 问卷里的市场 id（cn / us / crypto / hk / prediction）。
 * @param goal - 问卷里的目标 id（watch / research / paper-trade / browse）。
 * @returns 第三屏根节点。
 */
export async function openOnboardingTemplates(page: Page, market: string, goal: string): Promise<Locator> {
  await forgetOnboarding();
  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await dismissHostGates(page);
  await openChart(page, { suppressOnboarding: false });

  const onboarding = onboardingPage(page);
  await expect(onboarding).toBeVisible({ timeout: 20_000 });
  await onboarding.locator(`[data-market="${market}"]`).click();
  await onboarding.locator(`[data-goal="${goal}"]`).click();
  await onboarding.getByTestId('onboarding-start').click();

  const templates = page.getByTestId('onboarding-templates');
  await expect(templates).toBeVisible({ timeout: 20_000 });
  return templates;
}

/**
 * 把输入框里已经预填的消息发出去（模板卡只预填，发送是用户的下一步）。
 * @param page - Playwright 页面。
 */
export async function sendComposer(page: Page): Promise<void> {
  const composer = page.locator('[data-input-scroll] [contenteditable="true"]').first();
  await expect(composer).toBeVisible({ timeout: 30_000 });
  await composer.click();
  await composer.press('Enter');
}

/** 投资面板里的七个一级页面（顺序与注册表一致）。 */
export const NAV_IDS = ['home', 'chart', 'market', 'watchlist', 'assets', 'strategy', 'me'] as const;

/**
 * 打开投资面板，停在首页（安装后第一眼）。
 * @param page - Playwright 页面。
 * @returns 首页根节点。
 */
export async function openInvest(page: Page): Promise<Locator> {
  await openChart(page);
  const nav = page.locator('.dsh-invest-nav-item[data-nav-id="home"]');
  await expect(nav).toBeVisible({ timeout: 20_000 });
  await nav.click();
  const root = page.locator('.dsh-invest-home-root');
  await expect(root).toBeVisible({ timeout: 20_000 });
  return root;
}

/**
 * 走完「新建策略」向导：免责门 → 提示词与名字（同一屏）→ 数据源 → 风控 → 确认。
 *
 * 用提示词入口是因为新用户第一次没有可复制的模板；风险规则保持默认的
 * human-approval（新建策略最安全的一档）。
 * @param page - Playwright 页面。
 * @param name - 策略名（同一次运行里必须唯一）。
 * @returns 策略名。
 */
export async function createStrategyViaWizard(page: Page, name: string): Promise<string> {
  await page.getByRole('button', { name: /New strategy|新建策略/ }).first().click();
  const disclaimer = page.locator('.dsh-invest-disclaimer');
  if (await disclaimer.isVisible().catch(() => false)) {
    await page.getByTestId('disclaimer-ack').check();
    await page.getByTestId('disclaimer-confirm').click();
  }
  const wizard = page.getByTestId('strategy-wizard');
  await expect(wizard).toBeVisible({ timeout: 20_000 });

  await page.getByTestId('wizard-choice-prompt').click();
  await page.getByTestId('wizard-prompt').fill('只做 BTC/USDT；跌破 5 日线平仓。');
  // 名称和提示词同一步；提示词为纯中文时不会自动给出可用目录名。
  await page.getByTestId('wizard-name').fill(name);
  await page.getByTestId('wizard-next').click();

  // 第 2 步只有数据源，可以空着：策略不绑账户，执行时再定。
  await page.getByTestId('wizard-next').click();

  // 白名单是结构化标的：venue / ticker 分开填，再加一条 chip。
  await page.getByTestId('wizard-allowlist-venue').fill('binance');
  await page.getByTestId('wizard-allowlist-ticker').fill('BTC/USDT');
  await page.getByTestId('wizard-allowlist-add').click();
  await page.getByTestId('wizard-next').click();

  await expect(page.getByTestId('wizard-confirm-path')).toContainText('strategies/');
  await page.getByTestId('wizard-create').click();
  await expect(wizard).toBeHidden({ timeout: 30_000 });

  // 创建后列表会重读一次；reload/HMR 把页面弹回图表时补一次导航。
  const list = page.locator('.dsh-invest-strategy-list');
  if (!(await list.isVisible().catch(() => false))) {
    const nav = page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]');
    if (await nav.isVisible().catch(() => false)) await nav.click();
  }
  await expect(list).toBeVisible({ timeout: 30_000 });
  await expect(list).toContainText(name, { timeout: 30_000 });
  return name;
}

/** `startPaperRun` 的选项。 */
export interface StartPaperRunOptions {
  /**
   * 显式选择风控规则。缺省不点，沿用策略里存的那一档（新策略是 human-approval）。
   * 无人值守的下单故事传 `full-access`，订单才会直接执行而不是停在审批卡上。
   */
  readonly riskRuleId?: 'full-access' | 'human-approval';
  /**
   * 显式选择 paper 执行器（可多选）。缺省选 Binance 现货；
   * 多选会为每条执行器生成一个纸面账户，用来覆盖工作台的多执行器状态。
   */
  readonly paperExecutorIds?: readonly string[];
  /**
   * 点「启动」之前的观察点。接收已经选好执行器、资金与风控的启动器，
   * 让故事自己断言收据/标的白名单，而不把这些文案断言塞进公共 helper。
   */
  readonly beforeStart?: (launcher: Locator) => Promise<void>;
}

/**
 * 从策略行起一个 paper 执行会话，停在执行会话页。
 *
 * paper 的账户属于执行会话，所以这里选的是执行后端与起始资金，不是全局账户。
 * @param page - Playwright 页面。
 * @param strategyName - 策略行上的名字。
 * @param options - 见 {@link StartPaperRunOptions}。
 * @returns 执行会话页的根节点。
 */
export async function startPaperRun(page: Page, strategyName: string, options: StartPaperRunOptions = {}): Promise<Locator> {
  const row = page.locator('tr.dsh-invest-strategy-row').filter({ hasText: strategyName }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.getByRole('button', { name: /Executor Session|执行会话/ }).click();

  const launcher = page.locator('.dsh-invest-session-dialog');
  await expect(launcher).toBeVisible({ timeout: 20_000 });
  const paper = page.getByTestId('session-paper');
  await expect(paper).toBeVisible({ timeout: 30_000 });
  const executors = await paper.locator('[data-paper-executor]').evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-paper-executor') ?? '').filter((value) => value !== ''));
  // binance 是 e2e profile 里必装的源；没有时退回第一个可用的 paper 执行器。
  const wanted = options.paperExecutorIds ?? ['paper:binance:spot'];
  const targets = wanted.filter((id) => executors.includes(id));
  const targetIds = targets.length > 0 ? targets : [executors[0]];
  expect(targetIds[0], '至少有一个 paper 执行器').toBeTruthy();
  for (const id of targetIds) await paper.locator(`[data-paper-executor="${id}"]`).click();
  await page.getByTestId('session-paper-cash').fill('10000');
  if (options.riskRuleId !== undefined) {
    const rule = launcher.locator(`[data-rule="${options.riskRuleId}"]`);
    await expect(rule).toBeVisible({ timeout: 20_000 });
    await rule.click();
    await expect(rule).toHaveAttribute('aria-checked', 'true');
  }
  if (options.beforeStart !== undefined) await options.beforeStart(launcher);
  await launcher.locator('.dsh-invest-session-start').click();

  const shell = page.locator('[data-session-shell]');
  await expect(shell).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('button', { name: /Stop executor session|停止执行会话/ }).first()).toBeVisible({ timeout: 20_000 });
  return shell;
}

/** 盘口行里的价格文本（可能带千分位）→ 数字。 */
function priceOf(text: string): number {
  return Number(text.replaceAll(',', '').trim());
}

/** 展开 dock 并切到某一页。 */
export async function openDockTab(page: Page, tab: 'order' | 'positions' | 'orders'): Promise<void> {
  const dock = page.locator('[data-dock]');
  if ((await dock.getAttribute('data-collapsed')) === 'true') {
    await page.locator('[data-dock-fold]').click();
  }
  await page.locator(`[data-dock-tab="${tab}"]`).click();
}

/**
 * 读票据盘口的最优档。卖盘按价格降序画，买一/卖一都在行尾。
 * @param ticket - 票据根节点。
 * @param side - 取卖一（ask）还是买一（bid）。
 * @returns 这一档的价格。
 */
export async function bestBookPrice(ticket: Locator, side: 'ask' | 'bid'): Promise<number> {
  const rows = ticket.locator(side === 'ask' ? '[data-ob-asks] [data-ob-row]' : '[data-ob-bids] [data-ob-row]');
  await expect(rows.first()).toBeVisible({ timeout: 25_000 });
  const price = priceOf(await rows.last().locator('.dsh-invest-ticket-ob-price').innerText());
  expect(Number.isFinite(price) && price > 0, `${side} 应该是正数，实际是 ${String(price)}`).toBe(true);
  return price;
}

/** 在票据的标的按钮里换成某个 ticker（会话首屏默认是目录第一行，不一定是白名单里的标的）。 */
export async function pickTicketSymbol(page: Page, ticker: string): Promise<void> {
  const ticket = page.locator('[data-ticket]');
  const picker = ticket.locator('[data-ticket-instrument-picker]');
  if (await picker.count() === 0) {
    await ticket.locator('[data-ticket-instrument]').selectOption(ticker);
    return;
  }
  await picker.click();
  const dialog = page.getByRole('dialog', { name: /Search symbol|搜索标的/i });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByTestId('batch-input').fill(ticker);
  /*
   * 面板左列是按 base 分组的市场行（点它只聚焦），右列才是具体场馆的候选行
   * （`data-instrument-id`）；单选模式下点右列直接交回调用方。
   */
  const venueRow = dialog.locator(`[data-instrument-id*="${ticker}"]`).first();
  await expect(venueRow).toBeVisible({ timeout: 40_000 });
  await venueRow.click();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  // 只看标的按钮，避免盘口标题还停留在旧标的时被整张票的文本误判。
  await expect(ticket.locator('[data-ticket-instrument-picker]')).toContainText(ticker, { timeout: 15_000 });
}

/** 等一次下单请求并断言它被宿主接受（human-approval 时返回的是 queued，仍是 200）。 */
export async function submitTicket(page: Page): Promise<void> {
  const submit = page.locator('[data-ticket-submit]');
  await expect(submit).toBeEnabled({ timeout: 15_000 });
  const accepted = page.waitForResponse((response) => response.request().method() === 'POST'
    && /\/dsh-invest\/executor-sessions\/[^/]+\/actions$/u.test(new URL(response.url()).pathname));
  await submit.click();
  const response = await accepted;
  expect(response.ok(), `下单被拒绝：HTTP ${String(response.status())}`).toBe(true);
}

/**
 * 用 host 路由种一条 paper 执行会话，供「复盘」故事直接从列表打开。
 *
 * 这条故事要证的是**复盘页**，不是创建流程；创建轨迹由 05/06 覆盖。会话挂在
 * 当前页面的 agent 会话上，和执行器页的「已连接」是同一份事实。
 * @param page - Playwright 页面。
 * @param name - 策略与执行会话的显示名。
 * @returns 策略 id 与执行会话 id。
 */
export async function seedPaperSession(
  page: Page,
  name: string,
): Promise<{ readonly strategyId: string; readonly executorSessionId: string }> {
  const home = process.env['DSH_E2E_HOME'];
  expect(home, '需要 DSH_E2E_HOME 读取 host endpoint').toBeTruthy();
  const hostDir = join(home!, 'invest', 'hosts');
  const hostFile = (await readdir(hostDir)).filter((file) => file.endsWith('.json')).sort().at(-1);
  expect(hostFile, '没有 host endpoint record').toBeTruthy();
  const token = (JSON.parse(await readFile(join(hostDir, hostFile!), 'utf8')) as { token?: string }).token;
  expect(token, 'host endpoint 没有 token').toBeTruthy();

  return page.evaluate(async ({ name, token }) => {
    const keys = Object.keys(localStorage);
    const prefix = 'dsh-invest:session-workspace:';
    const key = keys.find((entry) => entry.startsWith(prefix));
    const agentSessionId = key === undefined ? '' : key.slice(prefix.length);
    const headers = {
      'content-type': 'application/json',
      ...(agentSessionId === '' ? {} : { 'x-dsh-invest-session': agentSessionId }),
    };
    const state = await (await fetch('/dsh-invest/trading/state', { headers })).json() as {
      strategies: { revision: number };
    };
    const suffix = Math.random().toString(36).slice(2, 8);
    const strategyId = `e2e-journey-${suffix}`;
    // 会话 id 由调用方给（与客户端建会话时同一条规则），accountId 才能在创建前写全。
    const plannedSessionId = `es_e2e${suffix}`;
    const accountId = `paper:${plannedSessionId}:paper-binance-spot`;
    const created = await fetch('/dsh-invest/trading/strategies', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: strategyId,
        slug: strategyId,
        name,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        riskRuleId: 'full-access',
        riskRuleConfig: { limits: { maxOrderNotional: 1000, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } },
        baseRevision: state.strategies.revision,
      }),
    });
    if (!created.ok) throw new Error(`strategy ${created.status}: ${await created.text()}`);

    const session = await fetch('/dsh-invest/executor-sessions', {
      method: 'POST',
      headers: { ...headers, 'x-dsh-invest-token': token },
      body: JSON.stringify({
        strategyId,
        sessionId: plannedSessionId,
        ...(agentSessionId === '' ? {} : { agentSessionId }),
        scheduler: { kind: 'every', everyMs: 300_000 },
        riskMode: 'full-access',
        accounts: [{
          executorId: 'paper:binance:spot',
          pluginId: 'binance',
          kind: 'spot',
          mode: 'paper',
          venue: 'binance',
          accountId,
          accountRef: `paper:${plannedSessionId}:paper:binance:spot`,
          initialCash: 10000,
          instruments: ['BTC/USDT'],
        }],
      }),
    });
    if (!session.ok) throw new Error(`session ${session.status}: ${await session.text()}`);
    const body = await session.json() as { executorSessionId?: string };
    const executorSessionId = body.executorSessionId ?? '';
    if (executorSessionId === '') throw new Error('executor-sessions returned no id');

    return { strategyId, executorSessionId };
  }, { name, token: token! });
}
