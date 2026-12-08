// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 用户故事 115：会话面板只在有内容时显示自选/交易分区。 */
import { expect, test, type Page } from '@playwright/test';
import { appUrl, unique } from '../../support/env.ts';
import { dismissStartupGates } from '../../support/gates.ts';
import {
  collapseRightSidebar,
  newChat,
  openSessionPanel,
  sendMessage,
} from '../../support/session-panel.ts';
import { openTrading, seedJsonlSession } from '../../support/trading.ts';
import { seedWatchlist } from '../../support/watchlist.ts';
import { shot } from '../../support/shot.ts';

const WATCH = '[data-session-panel-section="dsh-invest-watchlist.watch"]';
const TRADING = '[data-session-panel-section="dsh-invest.trading"]';
const GROUPS = [{ id: 'g-panel-sections', name: 'Watchlist', parentId: null, order: 0 }];
const EMPTY_GROUPS = [{ id: 'g-default', name: '自选', parentId: null, order: 0 }];
const ITEM = {
  id: 'm-panel-sections',
  venue: 'binance',
  market: 'spot',
  ticker: 'BTC/USDT',
  name: 'Bitcoin',
  groupId: 'g-panel-sections',
  order: 0,
  addedAt: 1,
  pinned: true,
};

async function prepareChat(page: Page): Promise<void> {
  await newChat(page);
  await sendMessage(page, `e2e-pine ${unique('会话面板分区')}`);
  await expect(page.locator('body')).toContainText(/收到 Pine 信号/, { timeout: 60_000 });
  await openTrading(page);
}

async function openPanel(page: Page): Promise<void> {
  await collapseRightSidebar(page);
  await openSessionPanel(page);
}

test.describe('US-115 会话面板的空态分区', () => {
  test.skip(process.env.DSH_E2E_SCRIPTED_MODEL !== '1', '需要脚本化模型（DSH_E2E_SCRIPTED_MODEL=1）');

  test.beforeEach(async ({ page }) => {
    let homeLoads = 0;
    page.on('console', (message) => {
      if (message.text().includes('[dsh-invest-home] 首页已注册到导航组')) homeLoads += 1;
    });
    await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toContainText(/探索|DeepSeek|Harness/, { timeout: 20_000 });
    // 新构建的客户端插件由宿主在首次加载后重建并重载一次页面；等这次重载落定再建会话。
    await expect.poll(() => homeLoads, { timeout: 20_000 }).toBeGreaterThanOrEqual(2).catch(() => undefined);
    await dismissStartupGates(page);
    // 资产插件的客户端包也由宿主在首次打开投资页时重建并重载一次页面。
    const loadsBeforeInvest = homeLoads;
    await openTrading(page);
    await expect.poll(() => homeLoads, { timeout: 20_000 }).toBeGreaterThan(loadsBeforeInvest).catch(() => undefined);
    await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toContainText(/探索|DeepSeek|Harness/, { timeout: 20_000 });
    await dismissStartupGates(page);
  });

  test('自选为空、工作区也没有执行会话时不显示自选与交易区', async ({ page }, testInfo) => {
    await prepareChat(page);
    await seedWatchlist(page, { groups: EMPTY_GROUPS, items: [] });
    await openPanel(page);
    await expect(page.locator(WATCH)).toBeHidden({ timeout: 20_000 });
    await expect(page.locator(TRADING)).toBeHidden({ timeout: 20_000 });
    await expect(page.getByTestId('watchlist-panel')).toHaveCount(0);
    await expect(page.getByTestId('session-trading-panel')).toHaveCount(0);
    await shot(page, testInfo, 'us115-session-panel-empty');
  });

  test('自选有内容但工作区执行会话都为空时不显示交易区', async ({ page }, testInfo) => {
    await prepareChat(page);
    await seedWatchlist(page, { groups: GROUPS, items: [ITEM] });
    await seedJsonlSession(page, unique('空会话'), 'e2e-panel-empty', { synthetic: true });
    await openPanel(page);
    await expect(page.locator(WATCH)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('watchlist-panel')).toBeVisible();
    await expect(page.getByTestId('watchlist-panel-toggle')).toHaveCount(0);
    await expect(page.getByTestId('watchlist-panel-open')).toBeVisible();
    await expect(page.locator(TRADING)).toBeHidden({ timeout: 30_000 });
    await shot(page, testInfo, 'us115-session-panel-empty-session');
  });
});
