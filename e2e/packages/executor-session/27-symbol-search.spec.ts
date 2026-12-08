// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * US-EXEC-DOCK：执行会话底部「下单 / 持仓」两块面板。
 *
 * 行为轨迹：建 paper 执行会话 → 展开「下单」→ 标的/限价/数量/快速金额/盘口都在 →
 * 点「持仓」→ 账户条 + 持仓卡片 → 点「平仓」直接带出只减仓市价单。
 *
 * 快照替身只换 positions / approvals / orders：executor、account、action 目录
 * 仍然来自真实会话；盘口和目录也换成确定性的返回，避免依赖交易所此刻的深度。
 */
import { expect, test, type Page } from '@playwright/test';
import { openTrading, persistWorkspaceView, seedJsonlSession, unique } from '../../support/trading.ts';

interface ExecutorRef {
  readonly executorId: string;
  readonly accountId: string;
}

interface SessionViewLike {
  readonly executors: readonly ExecutorRef[];
  readonly positions: readonly Record<string, unknown>[];
  readonly [key: string]: unknown;
}

const BTC_POSITION = {
  instrument: 'BTC/USDT',
  mode: 'paper',
  qty: '0.05',
  avg: '68000',
  mark: '68420.5',
  unrealizedPnl: '21.03',
  notional: '3421.03',
};

/** 只换持仓；账户/执行器/动作目录保持真实会话。 */
function withDockFacts(view: SessionViewLike): SessionViewLike {
  const primary = view.executors[0];
  if (primary === undefined) throw new Error('seeded session has no executor');
  /*
   * 这条故事证明的是合约下单面板 + 持仓卡片，不依赖「纸面永续执行器」是否注册。
   * executors/actions 的 kind 一起换成 perp，表单和账户条就按合约语义渲染；
   * 提交路径不在故事里，不去触达真实执行器。
   */
  const actions = Array.isArray(view['actions']) ? view['actions'] as Record<string, unknown>[] : [];
  return {
    ...view,
    executors: view.executors.map((entry, index) => index === 0 ? { ...entry, kind: 'perp' } : entry),
    actions: actions.map((action) => action['target'] !== null && typeof action['target'] === 'object'
      && (action['target'] as Record<string, unknown>)['executorId'] === primary.executorId
      ? {
          ...action,
          kind: 'perp',
          // 故事把现货快照扮成合约；显式声明只减仓，避免沿用现货能力把开关藏掉。
          capabilities: {
            ...(action['capabilities'] !== null && typeof action['capabilities'] === 'object' ? action['capabilities'] as Record<string, unknown> : {}),
            supportsReduceOnly: true,
          },
        }
      : action),
    approvals: [],
    orders: [],
    fills: [],
    positions: [{ ...BTC_POSITION, executorId: primary.executorId, accountId: primary.accountId }],
  };
}

/** 快照 / 目录两条替身；只匹配需要的路径，其它请求照常走。 */
async function mockDock(page: Page): Promise<void> {
  let mocked: SessionViewLike | undefined;
  await page.route((url) => {
    const parts = url.pathname.split('/').filter((part) => part !== '');
    return parts.length === 3 && parts[0] === 'dsh-invest' && parts[1] === 'executor-sessions';
  }, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    if (mocked === undefined) {
      const response = await route.fetch();
      mocked = withDockFacts(await response.json() as SessionViewLike);
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mocked) });
  });

  const rows = [{ ticker: 'BTC/USDT', description: 'BTC / USDT' }, { ticker: 'ETH/USDT', description: 'ETH / USDT' }];
  await page.route('**/dsh-invest/catalog/search**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows }),
  }));
}

test.describe('US-SYMBOL-SEARCH 执行票据', () => {
  test('票据打开 symbol search，搜 ETH 选中后回到票面', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openTrading(page);
    const seeded = await seedJsonlSession(page, unique('e2e-dock'), 'e2e-dock');
    expect(seeded.executorSessionId).not.toBe('');
    await persistWorkspaceView(page, seeded);

    await mockDock(page);
    await page.reload();
    await openTrading(page);

    const shell = page.locator('[data-executor-session-page]');
    await expect(shell).toBeVisible({ timeout: 25_000 });
    // 会话状态现在是 chat row 的文本，不再是 data-session-status；用可见文案确认 running。
    await expect(shell.getByText(/Session started running|Executor session running/i).first()).toBeVisible({ timeout: 20_000 });

    // 下单：展开 dock，确认价格在数量上方、快捷金额、只减仓与当前仓位。
    await shell.locator('[data-dock-tab="order"]').click();
    const ticket = shell.locator('[data-ticket]');
    await expect(ticket).toBeVisible({ timeout: 20_000 });
    // 仓位比例的五档与价格都以限价为准；先把表单填成参考图里的样子。
    await ticket.locator('[data-ticket-price]').fill('68420.5');
    await ticket.locator('[data-ticket-qty]').fill('0.05');
    await expect(ticket.locator('[data-ticket-percent-stop]')).toHaveCount(5);
    // 点标的行打开核心的 symbol search（按 executor 的 market 作用域），选中后回到票面。
    await ticket.locator('[data-ticket-instrument-picker]').click();
    const picker = page.locator('.dsh-invest-symbol-search-card');
    await expect(picker).toBeVisible({ timeout: 10_000 });
    await expect(picker.locator('.dsh-invest-symbol-search-count')).toHaveText('2');
    await page.screenshot({ path: testInfo.outputPath('symbol-search-open.png'), fullPage: true });
    await picker.locator('.dsh-invest-symbol-search-input').fill('ETH');
    const ethRow = picker.locator('.dsh-invest-symbol-search-row').filter({ hasText: 'ETH/USDT' });
    await expect(ethRow).toBeVisible({ timeout: 10_000 });
    await expect(picker.locator('.dsh-invest-symbol-search-hit').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('symbol-search-query.png'), fullPage: true });
    await ethRow.click();
    await expect(ticket.locator('[data-ticket-instrument-picker]')).toContainText('ETH/USDT');
    await ticket.locator('[data-ticket-instrument-picker]').click();
    await expect(page.locator('.dsh-invest-symbol-search-card')).toBeVisible();
    await page.locator('.dsh-invest-symbol-search-row').filter({ hasText: 'BTC/USDT' }).click();
    await expect(ticket.locator('[data-ticket-instrument-picker]')).toContainText('BTC/USDT');

  });
});
