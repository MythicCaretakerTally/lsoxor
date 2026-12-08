/**
 * 用户故事 38：交易详情把会话事实读全。
 *
 * 行为轨迹：seed 一条双账户的实盘形状会话 → 打开「交易详情」→ 看到四个组合 KPI、
 * 账户账本和账户市值卡 → 账户市值卡的区间变化从「所有账户都报过快照」那一刻起算
 * （不是从 0 跳上来）→ 展开账户菜单切到永续账户 → 切 1 日区间 → 深色与窄栏。
 *
 * 这里用 JSONL 会话，不连交易所：要钉的是「视图/权益订阅给出的字段有没有被画出来」。
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openSeededExecutorSession, openTrading, persistWorkspaceView, seedJsonlSession, unique } from '../../support/trading.ts';
import { workspaceDir } from '../../support/env.ts';

const SPOT = { executorId: 'live:binance:spot', accountId: 'binance-live-spot', kind: 'spot', label: 'binance/spot' };
const PERP = { executorId: 'live:binance:linear-usdt', accountId: 'binance-live-perp', kind: 'perp', label: 'binance/perp' };

function sessionFile(id: string): string {
  const root = join(workspaceDir(), '.dsh', 'invest', 'executor-sessions');
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name === 'session.jsonl' && path.includes(id)) found.push(path);
    }
  };
  walk(root);
  const file = found[0];
  if (file === undefined) throw new Error(`no session.jsonl for ${id}`);
  return file;
}

/** 两个账户的快照不是同一毫秒到的：spot 先报 10，perp 下一秒才报 31.61。 */
function writeSession(id: string): void {
  const file = sessionFile(id);
  const header = JSON.parse(readFileSync(file, 'utf8').split('\n')[0]!) as Record<string, unknown>;
  const now = Date.now() - 150_000;
  header['v'] = 4;
  header['kind'] = 'header';
  header['accounts'] = [
    { executorId: SPOT.executorId, pluginId: 'binance', kind: SPOT.kind, mode: 'live', venue: 'binance', accountId: SPOT.accountId, accountRef: SPOT.accountId, instruments: [] },
    { executorId: PERP.executorId, pluginId: 'binance', kind: PERP.kind, mode: 'live', venue: 'binance', accountId: PERP.accountId, accountRef: PERP.accountId, instruments: [] },
  ];
  const position = (ticker: string, qty: number, avg: number, mark: number, notional: number, leverage: number) => ({
    instrument: { venue: 'binance', ticker, market: 'linear-usdt' },
    qty, avg, mark, notional, leverage,
  });
  const perpPositions = [
    position('NVDA/USDT:USDT', 1.47, 128.5638095238, 128.02, 188.1894, 50),
    position('ANT/USDT:USDT', 0.35, 115.41, 120.98, 42.343, 20),
  ];
  const snapshot = (seq: number, at: number, account: typeof SPOT | typeof PERP, equity: number, cash: number, type: 'reconcile/snapshot' | 'book/snapshot'): string => JSON.stringify({
    v: 2, seq, at, type,
    data: {
      executorId: account.executorId,
      accountId: account.accountId,
      source: 'venue',
      ...(type === 'reconcile/snapshot' ? { orders: [] } : {}),
      positions: account === PERP ? perpPositions : [],
      balances: { currency: 'USDT', cash, equity },
    },
  });
  const lines = [
    JSON.stringify(header),
    JSON.stringify({ v: 2, seq: 1, at: now, type: 'session/created', data: { by: 'human' } }),
    JSON.stringify({ v: 2, seq: 2, at: now, type: 'title/title', data: { title: unique('US-38 交易详情') } }),
    JSON.stringify({ v: 2, seq: 3, at: now, type: 'session/started', data: { by: 'human' } }),
  ];
  let seq = 4;
  lines.push(snapshot(seq++, now + 3_000, SPOT, 10, 10, 'reconcile/snapshot'));
  lines.push(snapshot(seq++, now + 4_000, PERP, 31.61246306, 30.46236305, 'reconcile/snapshot'));
  lines.push(snapshot(seq++, now + 4_000, SPOT, 10, 10, 'book/snapshot'));
  lines.push(snapshot(seq++, now + 4_000, PERP, 31.61246306, 30.46236305, 'book/snapshot'));
  for (let step = 1; step <= 6; step += 1) {
    const at = now + 4_000 + step * 20_000;
    const equity = 31.61246306 + step * 0.13;
    lines.push(snapshot(seq++, at, SPOT, 10, 10, 'reconcile/snapshot'));
    lines.push(snapshot(seq++, at, PERP, equity, 30.46236305, 'reconcile/snapshot'));
    if (step === 6) {
      lines.push(snapshot(seq++, at, SPOT, 10, 10, 'book/snapshot'));
      lines.push(snapshot(seq++, at, PERP, equity, 30.46236305, 'book/snapshot'));
    }
  }
  writeFileSync(file, `${lines.join('\n')}\n`);
}

async function setTheme(page: Page, dark: boolean): Promise<void> {
  await page.evaluate((enabled) => {
    for (const element of [document.documentElement, document.body]) {
      if (enabled) {
        element.setAttribute('data-ds-dark-theme', '');
        element.setAttribute('data-theme', 'dark');
      } else {
        element.removeAttribute('data-ds-dark-theme');
        element.removeAttribute('data-theme');
      }
    }
  }, dark);
  await page.waitForTimeout(200);
}

test.describe('US-38 交易详情', () => {
  test('KPI、账本与账户市值都跟着会话事实走', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await openTrading(page);
    const seeded = await seedJsonlSession(page, 'US-38 交易详情', 'us38-trade', { synthetic: true });
    writeSession(seeded.executorSessionId);
    // 直接按「上次停在哪条会话」恢复整页，不去赌策略列表的刷新时序。
    await persistWorkspaceView(page, seeded);
    await page.reload();
    await openTrading(page);

    const shell = page.locator('[data-session-shell]');
    // 恢复路径偶尔会停在「管理工作区」；退回到策略列表按行打开一次。
    const ensureOpen = async (): Promise<void> => {
      if (await shell.isVisible({ timeout: 12_000 }).catch(() => false)) return;
      await openSeededExecutorSession(page, seeded);
      await expect(shell).toBeVisible({ timeout: 25_000 });
    };
    await ensureOpen();
    // 页面刚挂上时可能还有宿主启动层；事件派发不受覆盖层拦截。
    await shell.locator('[data-view-tab="trade"]').dispatchEvent('click');
    const trade = shell.locator('[data-trade]');
    await expect(trade).toBeVisible({ timeout: 20_000 });
    // 权益订阅的首帧不是同步的；等卡片拿到序列再断言。
    const card = trade.locator('[data-testid="session-equity"]');
    await expect(card).toContainText('$42.39', { timeout: 20_000 });

    // 四个组合 KPI：权益、未实现盈亏、持仓市值、挂单/审批。
    await expect(trade.locator('[data-kpi="equity"]')).toContainText('42.39');
    await expect(trade.locator('[data-kpi="pnl"]')).toContainText('+1.15');
    await expect(trade.locator('[data-kpi="pnl"]')).toContainText(/2\.71%/);
    await expect(trade.locator('[data-kpi="positions"]')).toContainText('230.53');
    await expect(trade.locator('[data-kpi="open"]')).toContainText(/0/);

    // 市值卡：起点是所有账户都报过快照之后，不是从 0 跳上来。
    await expect(card.locator('[data-testid="session-equity-status"]')).toHaveAttribute('data-state', 'live');
    await expect(card).toContainText(/Live|实时/);
    await expect(card).toContainText(/\+\$0\.78/);
    await expect(card).toContainText(/\+1\.87%|\+1\.88%/);
    await expect(card).not.toContainText(/\+\$42\.39/);
    await expect(card).toContainText(/Range start|区间起点/);
    await expect(card).toContainText(/\$41\.61/);
    await expect(card).toContainText(/Cash|现金/);
    await expect(card).toContainText('$40.46');
    await expect(card).toContainText('$230.53');
    await expect(card).toContainText(/Range high \/ low|区间高低/);
    await expect(card).toContainText('$42.39 / $41.61');
    // 时间轴跟着浏览器时区（不再是 Vela 默认的 UTC）。
    const localHour = await page.evaluate(() => new Date().toLocaleTimeString('en-US', { hour: '2-digit', hour12: false }).slice(0, 2));
    await expect(card).toContainText(new RegExp(`Updated (${String(Number(localHour))}|${localHour}):`));
    await expect(card.locator('[data-testid="session-equity-canvas"]')).toBeVisible();

    // 账户账本：现金、持仓市值、未实现盈亏都是真值，不是破折号。
    const perp = trade.locator('[data-account-slice]').filter({ hasText: /binance\/perp|Binance Perp/i });
    await expect(perp).toContainText('32.39');
    await expect(perp).toContainText('30.46');
    await expect(perp).toContainText('230.53');
    await expect(perp).toContainText('+1.15');
    await expect(perp).toContainText(/Cash|现金/);
    const spot = trade.locator('[data-account-slice]').filter({ hasText: /binance\/spot|Binance Spot/i });
    await expect(spot).toContainText('10.00');

    await trade.screenshot({ path: testInfo.outputPath('us38-trade-detail.png') });

    // 账户筛选只改曲线：切到永续，大数字从组合权益换成该账户权益。
    await card.locator('[data-testid="session-equity-account"]').click();
    const option = page.locator('[role="menuitem"]').filter({ hasText: /binance\/perp|Binance Perp/i });
    await expect(option).toHaveCount(1);
    await option.click();
    await expect(card).toContainText('$32.39');
    await expect(card).toContainText(/\$31\.61/);

    // 时间范围按钮在，1 日区间仍能画出这条序列。
    await card.locator('[data-testid="session-equity-range-1d"]').click();
    await expect(card.locator('[data-testid="session-equity-canvas"]')).toBeVisible();
    await expect(card.locator('[data-testid="session-equity-range-1d"]')).toHaveAttribute('aria-pressed', 'true');

    // 窄栏：卡片不横向溢出，事实条折成两行。
    await page.setViewportSize({ width: 900, height: 900 });
    await page.waitForTimeout(300);
    const overflow = await card.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await trade.screenshot({ path: testInfo.outputPath('us38-trade-detail-narrow.png') });
    await page.setViewportSize({ width: 1440, height: 900 });

    /*
     * 深色：页面启动时会按保存的偏好写一次 body 属性，所以在首屏之后切；
     * 权益曲线自己监听 body/html 的属性变化，切主题后原地换 Vela 主题，不重开页面。
     */
    await setTheme(page, true);
    await page.waitForTimeout(500);
    await trade.screenshot({ path: testInfo.outputPath('us38-trade-detail-dark.png') });
    await setTheme(page, false);
    await page.waitForTimeout(200);
  });
});
