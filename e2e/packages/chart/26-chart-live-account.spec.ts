// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：图表上匹配到实盘账户时，交易面板不另建实盘会话。
 *
 * 实盘账户归工作区唯一的实盘会话（资产页启动/接管）。图表面板若替它新建一条，
 * 宿主会以 400 拒绝，用户只看到一句 `executor-session-http-400`。这里种一个实盘
 * 账户但不启动实盘会话：面板必须说明「实盘会话没启动」，并且能一键切到模拟账户
 * 继续下单。
 *
 * @module e2e/packages/chart/live-account
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

const SLUG = 'live-account-orders';
const LIVE_ACCOUNT = {
  id: 'e2e-binance-live-spot',
  label: 'Binance live · Spot',
  executorId: 'live:binance:spot',
  mode: 'live',
  defaultRiskRuleId: 'human-approval',
  createdAt: 1,
  updatedAt: 1,
  state: 'connected',
  market: 'spot',
};

/** 全机账户文件是 `$DSH_HOME/invest/accounts.json`；store 按文件身份重读。 */
async function seedLiveAccount(): Promise<void> {
  const home = process.env.DSH_E2E_HOME;
  if (home === undefined || home === '') throw new Error('DSH_E2E_HOME 未设置');
  const dir = join(home, 'invest');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'accounts.json'), JSON.stringify({
    schemaVersion: 1,
    revision: 1,
    accounts: [LIVE_ACCOUNT],
  }, null, 2));
}

async function seedChart(): Promise<void> {
  const root = process.env.DSH_E2E_WORKSPACE;
  if (root === undefined || root === '') throw new Error('DSH_E2E_WORKSPACE 未设置');
  const charts = join(root, '.dsh', 'invest', 'charts');
  const instrument = { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' };
  const document = {
    schemaVersion: 2,
    revision: 0,
    instrument,
    timeframe: '60',
    view: { from: 0, to: 0 },
    studies: [],
    drawings: [],
    reports: [],
    name: 'Orders',
    workspaceInstruments: { c1: instrument },
    workspace: {
      version: 1, layout: '1', timezone: 'Asia/Shanghai', sync: {},
      charts: [{
        id: 'c1', symbol: 'binance:BTC/USDT', provider: 'binance', timeframe: '60', priceStyle: 'candles', bars: 300,
        watermark: true, replayWatermark: true, indicatorTitles: true, indicatorValues: true,
        statuslineParts: { logo: true, name: true, market: true, ohlc: true, change: true },
        drawings: { version: 1, drawings: [] }, indicators: { manifest: [], natives: [] },
      }],
      activeCellId: 'c1',
      timeframeFavorites: ['15', '60', '240', 'D', 'W'],
      panels: { open: 'dsh-invest-orders' },
    },
  };
  await mkdir(join(charts, SLUG), { recursive: true });
  await writeFile(join(charts, SLUG, 'chart.json'), JSON.stringify(document, null, 2));
  await writeFile(join(charts, 'index.json'), JSON.stringify({ schemaVersion: 1, open: [SLUG], active: SLUG }, null, 2));
}

test.describe('US 图表交易面板的实盘账户', () => {
  test('实盘账户不新建会话：说明怎么启动，并可切到模拟账户下单', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await seedLiveAccount();
    await seedChart();
    const creates: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/dsh-invest/executor-sessions')) {
        creates.push(String(request.postData() ?? ''));
      }
    });

    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-chart-root[data-chart-state="ready"]')).toHaveCount(1, { timeout: 90_000 });

    const panel = page.locator('.vela-panel.vela-panel-dsh-invest-orders');
    await expect(panel).toBeVisible({ timeout: 30_000 });
    const notice = panel.locator('.dsh-invest-chart-executor-ticket-error');
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice).toContainText(/实盘会话|live session/);
    // 没有替实盘账户另建会话 —— 宿主会拒绝，旧版正是这样露出 HTTP 400 的。
    expect(creates).toEqual([]);

    // 账户条仍列出实盘与模拟两格；切到模拟账户后票据可用。
    const accounts = panel.locator('[data-dock-account]');
    await expect(accounts).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath('live-account-notice.png'), fullPage: true });

    const paper = panel.locator('[data-dock-account="paper:binance:spot#paper"]');
    await expect(paper).toBeVisible();
    await paper.click();
    await expect(panel.locator('[data-chart-executor-ticket] [data-ticket]')).toBeVisible({ timeout: 60_000 });
    await expect(notice).toBeHidden();
    // 这一次是模拟账户，允许新建；用户不该看到 HTTP 400。
    await expect.poll(() => creates.length, { timeout: 30_000 }).toBe(1);
    await expect(panel).not.toContainText('executor-session-http-400');
    await page.waitForTimeout(1_000);
    await page.screenshot({ path: testInfo.outputPath('live-account-paper-ticket.png'), fullPage: true });
  });
});
