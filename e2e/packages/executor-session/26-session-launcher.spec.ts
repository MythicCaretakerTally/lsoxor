// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 40:策略行 →「执行会话」打开运行启动器。
 *
 * 三条轨迹:
 *  · 默认的「实时 / 模拟盘」——执行器清单没有「加载更多」,靠预取+滚动把全部
 *    执行器拉完;选一个市场后按它的场馆搜标的(宿主目录替身)、在风控规则里单选;
 *  · 「历史回测」——标的收成单选,先给区间/资金/周期,再由预检说这一条回测能不能跑;
 *  · 实盘 + 全权风控的确认闸门 —— 没有勾选就不能启动。账户由 `page.route` 播进
 *    trading state(隔离工作区里没有真实 Key),闸门本身与按钮禁用都是真逻辑。
 *
 * @module e2e/packages/executor-session/40-session-launcher
 */

import { expect, test } from '@playwright/test';
import { openTrading, unique } from '../../support/trading.ts';

/** 从策略列表建一条带 binance 数据源的策略(回测才有引擎覆盖这组源)。 */
async function createStrategy(page: import('@playwright/test').Page, name: string): Promise<void> {
  await page.getByTestId('trading-new-strategy').click();
  const disclaimer = page.locator('.dsh-invest-disclaimer');
  if (await disclaimer.isVisible().catch(() => false)) {
    await page.getByTestId('disclaimer-ack').check();
    await page.getByTestId('disclaimer-confirm').click();
  }
  const wizard = page.getByTestId('strategy-wizard');
  await expect(wizard).toBeVisible({ timeout: 20_000 });
  await wizard.getByTestId('wizard-choice-prompt').click();
  await wizard.getByTestId('wizard-prompt').fill('Buy when the 1h close breaks the prior 20-bar high.');
  await wizard.getByTestId('wizard-name').fill(name);
  await wizard.getByTestId('wizard-next').click();
  const source = wizard.getByTestId('wizard-source-binance');
  if (await source.isVisible().catch(() => false)) await source.check();
  await wizard.getByTestId('wizard-next').click();
  await wizard.getByTestId('wizard-allowlist-venue').fill('binance');
  await wizard.getByTestId('wizard-allowlist-ticker').fill('BTC/USDT');
  await wizard.getByTestId('wizard-allowlist-add').click();
  await wizard.getByTestId('wizard-next').click();
  await wizard.getByTestId('wizard-create').click();
  await expect(wizard).toBeHidden({ timeout: 30_000 });
}

/** 打开某条策略的执行会话弹窗。 */
async function openLauncher(page: import('@playwright/test').Page, name: string): Promise<void> {
  const row = page.locator('tr.dsh-invest-strategy-row').filter({ hasText: name }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  // 行尾的执行会话按钮;展开按钮的 aria-label 也含「执行会话」,所以按类名取。
  await row.locator('button.dsh-invest-strategy-session').click();
  await expect(page.locator('.dsh-invest-session-dialog')).toBeVisible({ timeout: 20_000 });
}

/** 进到策略列表(旧平铺工作区上多一步「返回策略」)。 */
async function openStrategyList(page: import('@playwright/test').Page): Promise<void> {
  await openTrading(page);
  const legacy = page.getByTestId('manage-back');
  if (await legacy.isVisible().catch(() => false)) await legacy.click();
  await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 20_000 });
}

test.describe('US-40 新建执行会话弹窗', () => {
  test('选模拟盘市场、按场馆选标的、单选风控;切回测后预检给出就绪与估算', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    // 目录替身:标的搜索只证明「按执行器场馆查、多选/单选、落进会话」。
    const catalogUrls: string[] = [];
    await page.route('**/dsh-invest/catalog/search**', async (route) => {
      const url = new URL(route.request().url());
      catalogUrls.push(url.toString());
      const q = (url.searchParams.get('q') ?? '').toUpperCase();
      const rows = [
        { ticker: 'BTC/USDT', venue: 'binance', market: 'spot', assetClass: 'crypto', name: 'Bitcoin' },
        { ticker: 'ETH/USDT', venue: 'binance', market: 'spot', assetClass: 'crypto', name: 'Ethereum' },
      ].filter((row) => q === '' || row.ticker.includes(q));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, rows, total: rows.length }),
      });
    });

    await openStrategyList(page);
    const name = unique('Launcher');
    await createStrategy(page, name);
    await openLauncher(page, name);

    const dialog = page.locator('.dsh-invest-session-dialog');
    await expect(dialog.getByRole('tab', { name: /实时|live/i })).toHaveAttribute('aria-selected', 'true');

    // 执行器清单:没有「加载更多」,分页在后台自己往下取。
    const paperRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/dsh-invest/trading/executors')) paperRequests.push(request.url());
    });
    const paper = page.getByTestId('session-paper');
    await expect(paper).toBeVisible({ timeout: 30_000 });
    expect(await page.locator('[data-testid="session-paper-more"]').count()).toBe(0);
    await expect.poll(() => paperRequests.length, { timeout: 30_000 }).toBeGreaterThan(1);
    expect(paperRequests.some((url) => url.includes('limit=40'))).toBe(true);

    const binanceSpot = paper.locator('[data-paper-executor="paper:binance:spot"]');
    await (await binanceSpot.count() > 0 ? binanceSpot : paper.locator('[data-paper-executor]').first()).click();
    await expect(page.getByTestId('session-paper-cash')).toBeVisible();

    // 白名单从策略里预选 BTC/USDT;打开搜索弹窗后按这个执行器的场馆查。
    const chips = page.getByTestId('session-symbol-chips');
    await expect(chips).toContainText('BTC/USDT');
    await page.getByTestId('session-symbol-pick').click();
    const picker = page.locator('.dsh-invest-symbol-dialog');
    await expect(picker).toBeVisible({ timeout: 15_000 });
    await picker.getByTestId('symbol-search-input').fill('ETH');
    await expect(picker.locator('[data-ticker="ETH/USDT"]')).toBeVisible({ timeout: 15_000 });
    expect(catalogUrls.at(-1)).toContain('venues=binance');
    await picker.locator('[data-ticker="ETH/USDT"] input').click();
    await page.screenshot({ path: testInfo.outputPath('us40-live-symbols.png'), fullPage: true });
    await picker.locator('.dsh-invest-symbol-apply').click();
    await expect(picker).toBeHidden({ timeout: 10_000 });
    await expect(chips).toContainText('ETH/USDT');

    // 风控是单选:宿主的两条内置规则都在,选完全权限后收据跟着变。
    expect(await dialog.locator('[data-rule]').count()).toBe(2);
    await dialog.locator('[data-rule="full-access"]').click();
    await expect(dialog.locator('[data-rule="full-access"]')).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.locator('.dsh-invest-session-receipt')).toContainText(/完全权限|Full access/);
    await expect(dialog.locator('.dsh-invest-session-start')).toBeEnabled();
    await dialog.screenshot({ path: testInfo.outputPath('us40-live.png') });

    // 历史回测:标的收成单选;引擎/数据源/标的/区间来自策略配置,费用是引擎估算。
    await dialog.getByRole('tab', { name: /历史回测|backtest/i }).click();
    await dialog.getByTestId('session-backtest-symbol').click();
    const backtestPicker = page.locator('.dsh-invest-symbol-dialog');
    await expect(backtestPicker).toBeVisible({ timeout: 15_000 });
    await expect(backtestPicker.locator('[data-ticker="BTC/USDT"] input')).toHaveAttribute('type', 'radio');
    await backtestPicker.locator('[data-ticker="ETH/USDT"] input').click();
    await backtestPicker.locator('.dsh-invest-symbol-apply').click();
    const receipt = dialog.locator('.dsh-invest-session-receipt');
    await expect(receipt).toContainText('ETH/USDT');
    await expect(dialog.getByTestId('backtest-start')).toBeVisible();
    await expect(receipt).toContainText(/BINANCE|Binance/i);
    await expect(receipt).toContainText(/就绪|Ready/);
    await expect(dialog.locator('[data-metric="fee"]')).not.toContainText('—');
    await expect(dialog.locator('.dsh-invest-session-start')).toBeEnabled();
    await dialog.screenshot({ path: testInfo.outputPath('us40-backtest.png') });

    // 深色与手机宽度:同一份内容不靠视口媒体查询重排。
    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', 'dark'); });
    await page.waitForTimeout(300);
    await dialog.screenshot({ path: testInfo.outputPath('us40-backtest-dark.png') });
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await expect(dialog.getByTestId('backtest-start')).toBeInViewport();
    await dialog.screenshot({ path: testInfo.outputPath('us40-backtest-390.png') });
  });

  test('实盘 + 全权风控:不勾选确认就不能启动', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    // 播一张实盘账户进 trading state,并让策略风控退回账户默认值(全权)。
    await page.route('**/dsh-invest/trading/state', async (route) => {
      const response = await route.fetch();
      const body = await response.json() as {
        accounts?: { items?: unknown[] };
        strategies?: { items?: Array<Record<string, unknown>> };
      };
      body.accounts?.items?.push({
        id: 'us40-live', label: 'Binance live', executorId: 'binance:spot', mode: 'live',
        defaultRiskRuleId: 'full-access', createdAt: 1, updatedAt: 1,
      });
      for (const entry of body.strategies?.items ?? []) delete entry['riskRuleId'];
      await route.fulfill({ response, json: body });
    });

    await openStrategyList(page);
    const name = unique('Launcher Live');
    await createStrategy(page, name);
    await openLauncher(page, name);

    const dialog = page.locator('.dsh-invest-session-dialog');
    await dialog.locator('[data-account="us40-live"]').click();
    const gate = page.getByTestId('session-live-approval');
    await expect(gate).toBeVisible();
    await expect(gate).toContainText(/自动模式立即下单|places orders automatically/);
    const start = dialog.locator('.dsh-invest-session-start');
    await expect(start).toBeDisabled();
    await dialog.screenshot({ path: testInfo.outputPath('us40-live-gate.png') });

    await gate.locator('input[type="checkbox"]').click();
    await expect(start).toBeEnabled();
    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', 'dark'); });
    await page.waitForTimeout(300);
    await dialog.screenshot({ path: testInfo.outputPath('us40-live-gate-dark.png') });
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });
  });
});
