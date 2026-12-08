// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * RSI 路径共用的点击动作：Token Plan 登录、交易所连接、资产页、实盘会话、聊天发送。
 *
 * 断言留在故事里；这里只做「人真的会做的那几步」。跨套件会复用的导航在
 * `e2e/support/`，本文件只放这条路径独有的组合（例如「连接 gate 并等探针」）。
 *
 * @module e2e/rsi/helpers
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { TOKEN_PLAN_PASSWORD, TOKEN_PLAN_USERNAME } from '../fixtures/mock-token-plan.mjs';
import { openMe, openMeEntry } from '../support/me.ts';
import { openChart } from '../support/trading.ts';

/** 资产页根节点。 */
export function assetsSurface(page: Page): Locator {
  return page.locator('.dsh-invest-asset-root');
}

/** 实盘执行会话整页（标题、连接状态、页签与正文）。 */
export function liveSessionPage(page: Page): Locator {
  return page.locator('.dsh-invest-session-page[data-executor-session-id="live"]');
}

/** 打开一级导航的「资产」；页面栈开着时先退回列表。 */
export async function openAssets(page: Page): Promise<Locator> {
  await openChart(page);
  const nav = page.locator('.dsh-invest-nav-item[data-nav-id="assets"]');
  await expect(nav).toBeVisible({ timeout: 20_000 });
  await nav.click();
  const root = assetsSurface(page);
  await expect(root).toBeVisible({ timeout: 20_000 });
  return root;
}

/** 关掉「我的」二级页栈（登录后要从这里回投资页）。 */
export async function closePageStack(page: Page): Promise<void> {
  if ((await page.locator('.dsh-invest-page-stack').count()) === 0) return;
  await page.keyboard.press('Escape');
  await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 10_000 });
}

/**
 * 打开 Token Plan 二级页；如果上一轮故事留下了别的页栈，先退回去。
 * @param page - Playwright 页面。
 * @returns 二级页容器。
 */
export async function openTokenPlan(page: Page): Promise<Locator> {
  await openMe(page);
  await closePageStack(page);
  return openMeEntry(page, 'token-plan');
}

/**
 * 保证 Token Plan 处于登录态（已登录则沿用，旧会话则先退出再登）。
 *
 * 桌面与 CI 共用同一个 profile 时，上一个套件可能已经登录；退出再登录
 * 让「未登录 → 登录」这条轨迹在两种情况下都成立。
 * @param page - Playwright 页面。
 * @param stack - Token Plan 二级页。
 */
export async function signInTokenPlan(page: Page, stack: Locator): Promise<void> {
  const signOut = stack.getByRole('button', { name: /^(Sign out|退出)$/ });
  if (await signOut.isVisible().catch(() => false)) {
    await signOut.click();
    await expect(stack.getByTestId('token-plan-sign-in')).toBeVisible({ timeout: 20_000 });
  }
  await stack.getByTestId('token-plan-sign-in').click();
  const dialog = page.getByRole('dialog', { name: /Token Plan/ });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByLabel(/用户名|Username/).fill(TOKEN_PLAN_USERNAME);
  await dialog.getByLabel(/密码|Password/).fill(TOKEN_PLAN_PASSWORD);
  await dialog.getByRole('button', { name: /^(登录|Sign in)$/ }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
}

/**
 * 在「设置 → 交易账户」里连接 gate 的本地 mock 账户。
 *
 * 用的是 ccxt 替身（`DSH_INVEST_CCXT_MODULE` 指向 `e2e/fixtures/mock-ccxt.mjs`），
 * 因此不需要公网和真实 Key。
 * @param page - Playwright 页面。
 * @param probe - 从 `openExchangeTab` 拿到的连接面板。
 * @returns 本次连接的最小描述。
 */
export async function connectGateExchange(page: Page, probe: Locator): Promise<{ label: string }> {
  await expect(probe.getByTestId('exchange-id')).toBeVisible({ timeout: 30_000 });
  const options = await probe.getByTestId('exchange-id').locator('option').allTextContents();
  expect(options.join(' ')).toMatch(/Gate/i);
  const label = `RSI Gate ${Date.now().toString(36)}`;
  await probe.getByTestId('exchange-id').selectOption('gate');
  await probe.getByTestId('exchange-label').fill(label);
  await probe.getByTestId('exchange-api-key').fill('mock-key');
  await probe.getByTestId('exchange-credential-secret').fill('mock-secret');
  await probe.getByTestId('exchange-probe').click();
  const result = probe.locator('.dsh-invest-exchange-probe');
  await expect(result).toHaveAttribute('data-kind', 'done', { timeout: 30_000 });
  await expect(result.locator('.dsh-invest-exchange-capability')).toHaveCount(4, { timeout: 20_000 });
  return { label };
}

/**
 * 把本次连接派生出的 live 账户风控档调到 full-access。
 *
 * 产品里逐单审批是 live 的默认值；这条故事要演示 agent **自主**下单，所以
 * 用与账户编辑界面同一条 PATCH 路由把它调成 full-access。真实界面里的逐单审批
 * 由 `executor-session/03-human-approval` 覆盖。
 * @param page - Playwright 页面。
 * @returns 调整后的账户（id + 风控档）。
 */
export async function allowAutonomousLiveAccounts(
  page: Page,
): Promise<ReadonlyArray<{ readonly id: string; readonly risk: string }>> {
  return await page.evaluate(async () => {
    interface State {
      readonly accounts: { readonly revision: number; readonly items: ReadonlyArray<Record<string, unknown>> };
    }
    const readState = async (): Promise<State> =>
      (await (await fetch('/dsh-invest/trading/state')).json()) as State;
    const initial = await readState();
    const targets = initial.accounts.items.filter((account) => account['mode'] === 'live');
    for (const account of targets) {
      const fresh = await readState();
      const response = await fetch(`/dsh-invest/trading/accounts/${encodeURIComponent(String(account['id']))}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          label: account['label'],
          baseRevision: fresh.accounts.revision,
          riskRuleId: 'full-access',
        }),
      });
      if (!response.ok) throw new Error(`调整账户风控失败：${response.status} ${await response.text()}`);
    }
    const next = await readState();
    return next.accounts.items
      .filter((account) => account['mode'] === 'live')
      .map((account) => ({ id: String(account['id']), risk: String(account['defaultRiskRuleId'] ?? '') }));
  });
}

/**
 * 收起压在输入框上的浮层（模型菜单是 portal，选中模型后不一定自己关）。
 *
 * 用鼠标点聊天区空白处，而不是 Escape：Escape 在某些布局下会把投资页栈一起
 * 弹掉，而这里只想让菜单失去焦点。
 * @param page - Playwright 页面。
 */
export async function dismissFloatingMenu(page: Page): Promise<void> {
  const menus = page.locator('[role="menu"]');
  if ((await menus.count()) === 0) return;
  await page.mouse.click(700, 420);
  await expect(menus).toHaveCount(0, { timeout: 10_000 }).catch(() => undefined);
}

/**
 * 在对话输入框里发一句话。
 *
 * 输入框是 Lexical 的 contenteditable：`fill` 不保证进编辑器状态，所以用
 * `insertText`（与输入法一致的 input 事件）+ Enter 发送。
 * @param page - Playwright 页面。
 * @param text - 要发的消息。
 */
export async function sendChat(page: Page, text: string): Promise<void> {
  await dismissFloatingMenu(page);
  const composer = page.locator('[data-input-scroll] [contenteditable="true"]').first();
  await expect(composer).toBeVisible({ timeout: 30_000 });
  await composer.click();
  await page.keyboard.insertText(text);
  await expect(composer).toContainText(text.slice(0, 8), { timeout: 10_000 });
  await composer.press('Enter');
}

/**
 * 本轮模型回合失败了吗。
 *
 * 没有这一层时，一次 provider 鉴权错误会伪装成「没等到持仓」，白等几分钟
 * 才报一句和真相无关的话。
 * @param page - Playwright 页面。
 * @returns 失败文案；没有失败时 undefined。
 */
export async function turnError(page: Page): Promise<string | undefined> {
  const banner = page.getByText(/This turn failed|本轮失败|本轮出现错误/i).first();
  if (!(await banner.isVisible().catch(() => false))) return undefined;
  const text = (await banner.locator('xpath=..').textContent().catch(() => '')) ?? '';
  return text.trim().slice(0, 300) || 'unknown error';
}
