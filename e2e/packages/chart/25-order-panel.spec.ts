// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：腾讯 A 股图带着「交易」面板重新打开时，面板里真的能下单。
 *
 * 轨迹：磁盘上种一张贵州茅台（`tencent:600519`）且上次关页时「交易」面板开着 →
 * 打开图表 → Vela 在 workspace 构造期恢复这块面板 → 面板正文是执行器票据
 * （±10% 涨跌停、T+1、100 股一手、盘口），而不是空白。
 *
 * 这条钉的是**挂载时序**：Vela 恢复面板时还没有活动 cell，`WidgetContext.chart`
 * 是个会抛的 getter。面板一旦在 `mount` 里摊开上下文，挂载就失败，Vela 只记一条
 * warning，正文永远空着 —— 单元测试测不到，只能在真页面里种一张图看出来。
 *
 * @module e2e/packages/chart/order-panel
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

const SLUG = 'ashare-orders-panel';
const SYMBOL = 'tencent:600519';

/** 种一张已经开着「交易」面板的贵州茅台日线图。 */
async function seed(): Promise<void> {
  const root = process.env.DSH_E2E_WORKSPACE;
  if (root === undefined || root === '') throw new Error('DSH_E2E_WORKSPACE 未设置');
  const charts = join(root, '.dsh', 'invest', 'charts');
  const document = {
    schemaVersion: 2,
    revision: 0,
    instrument: { venue: 'tencent', market: 'stock', ticker: '600519' },
    timeframe: 'D',
    view: { from: 0, to: 0 },
    studies: [],
    drawings: [],
    reports: [],
    name: 'Orders',
    workspaceInstruments: { c1: { venue: 'tencent', market: 'stock', ticker: '600519' } },
    workspace: {
      version: 1,
      layout: '1',
      timezone: 'Asia/Shanghai',
      sync: {},
      charts: [{
        id: 'c1',
        symbol: SYMBOL,
        provider: 'tencent',
        timeframe: 'D',
        priceStyle: 'candles',
        bars: 300,
        watermark: true,
        replayWatermark: true,
        indicatorTitles: true,
        indicatorValues: true,
        statuslineParts: { logo: true, name: true, market: true, ohlc: true, change: true },
        drawings: { version: 1, drawings: [] },
        indicators: { manifest: [], natives: [] },
      }],
      activeCellId: 'c1',
      timeframeFavorites: ['15', '60', '240', 'D', 'W'],
      panels: { open: 'dsh-invest-orders' },
    },
  };
  await mkdir(join(charts, SLUG), { recursive: true });
  await writeFile(join(charts, SLUG, 'chart.json'), JSON.stringify(document, null, 2));
  await writeFile(join(charts, 'index.json'), JSON.stringify({
    schemaVersion: 1,
    open: [SLUG],
    active: SLUG,
  }, null, 2));
}

test.describe('US 图表交易面板', () => {
  test('腾讯 A 股图恢复「交易」面板时正文是执行器票据', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await seed();
    const warnings: string[] = [];
    page.on('console', (message) => {
      if (message.text().includes('failed to mount')) warnings.push(message.text());
    });

    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-chart-root[data-chart-state="ready"]')).toHaveCount(1, { timeout: 90_000 });

    const panel = page.locator('.vela-panel.vela-panel-dsh-invest-orders');
    await expect(panel).toBeVisible({ timeout: 30_000 });
    const ticket = panel.locator('[data-chart-executor-ticket]');
    await expect(ticket).toBeVisible({ timeout: 30_000 });
    await expect(ticket).toHaveAttribute('data-executor-id', 'paper:tencent:stock');
    // A 股票据的三条产品事实：涨跌停、T+1、100 股一手。
    await expect(ticket).toContainText(/±10%/);
    await expect(ticket).toContainText(/T\+1/);
    await expect(ticket).toContainText(/100 (股|shares)/);
    await expect(ticket.locator('[data-ticket-instrument]')).toHaveValue('600519');

    // 挂载没有失败：Vela 只会在 mount 抛错时留这条 warning。
    expect(warnings).toEqual([]);

    // 开盘价与最小申报量自动填好；股数按整手 -/+ 步进。
    const price = ticket.locator('[data-ticket-price]');
    await expect.poll(async () => (await price.inputValue()).trim(), { timeout: 25_000 }).not.toBe('');
    const qty = ticket.locator('[data-ticket-qty]');
    await expect(qty).toHaveValue('100');
    await ticket.locator('[data-ticket-qty-inc]').click();
    await expect(qty).toHaveValue('200');
    await ticket.locator('[data-ticket-qty-dec]').click();
    await expect(qty).toHaveValue('100');
    await page.screenshot({ path: testInfo.outputPath('ashare-ticket-autofill.png'), fullPage: true });

    // 面板正文能划词复制：Vela 的工作区根把整块面板设成 user-select:none。
    const summary = ticket.locator('[data-ticket-summary]');
    const summaryBox = await summary.boundingBox();
    expect(summaryBox).not.toBeNull();
    await page.mouse.move(summaryBox!.x + 2, summaryBox!.y + 6);
    await page.mouse.down();
    await page.mouse.move(summaryBox!.x + summaryBox!.width - 2, summaryBox!.y + 6, { steps: 10 });
    await page.mouse.up();
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    expect(selected).toMatch(/Order value|订单价值/);

    // 图变窄连着票据变窄：左列先让位，两列等宽后一起收，容器过窄只剩左列。
    const chartRoot = page.locator('.dsh-invest-chart-root').first();
    const formWidth = () => panel.locator('.dsh-invest-ticket-form').evaluate((node) => node.getBoundingClientRect().width);
    const rail = ticket.locator('[data-ticket-market-rail]');
    const railWidth = () => rail.evaluate((node) => node.getBoundingClientRect().width);
    const setChartWidth = async (width: string): Promise<void> => {
      await chartRoot.evaluate((node, next) => { (node as HTMLElement).style.width = next; }, width);
      await page.waitForTimeout(500);
    };

    await setChartWidth('460px');
    expect(Math.abs((await formWidth()) - (await railWidth()))).toBeLessThanOrEqual(2);
    await page.screenshot({ path: testInfo.outputPath('ashare-ticket-even-columns.png'), clip: { x: 800, y: 0, width: 640, height: 900 } });
    await setChartWidth('320px');
    await expect(rail).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('ashare-ticket-single-column.png'), clip: { x: 800, y: 0, width: 640, height: 900 } });
    await setChartWidth('');
    await page.waitForTimeout(800);

    // 抽屉上沿的抓手：拖动改高度并记进本地（按图 + 面板）。
    const handle = panel.locator('.dsh-invest-panel-height-resizer');
    await expect(handle).toBeVisible({ timeout: 15_000 });
    const before = await panel.boundingBox();
    const grip = await handle.boundingBox();
    expect(before).not.toBeNull();
    expect(grip).not.toBeNull();
    await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + 3);
    await page.mouse.down();
    await page.mouse.move(grip!.x + grip!.width / 2, grip!.y - 120, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await panel.boundingBox())?.height ?? 0)
      .toBeGreaterThan(before!.height + 60);
    const stored = await page.evaluate(() => window.localStorage.getItem('dsh-invest:chart-panel-height:ashare-orders-panel:dsh-invest-orders'));
    expect(Number(stored)).toBeGreaterThan(before!.height + 60);
    await page.screenshot({ path: testInfo.outputPath('ashare-panel-resized.png'), clip: { x: 800, y: 0, width: 640, height: 900 } });

    await page.waitForTimeout(1_000);
    await page.screenshot({ path: testInfo.outputPath('ashare-orders-panel.png'), fullPage: true });
  });
});
