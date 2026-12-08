// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：在图表页叠加另一只 K 线，并在右侧「叠加」面板里管理它。
 *
 * 行为轨迹：磁盘上种一张贵州茅台（日线）+ 一条沪深300ETF 叠加 → 打开真实图表 →
 * 面板列出这条叠加 → 再通过「添加 K 线」加一条中证500ETF → 面板两行 → 移除一条 →
 * 刷新页面，剩下的那条从 chart.json 恢复。
 *
 * 这条故事证明的是「真实页面上点得动」：叠加指标注册、面板列出/添加/移除、
 * 原生指标随 workspace 落盘与恢复，都由真实 DSH + Vela 跑出来。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

const SLUG = 'overlay-e2e';
const BASE_SYMBOL = 'tencent:stock:600519';
const SEEDED_OVERLAY = 'sse:510300';

/**
 * 种一张已经带叠加的图：root 文档 + workspace 里 cell 的 native 账本。
 * 叠加身份是结构字段（venue/ticker），不再是单个 symbol 串。
 */
async function seedOverlayChart(): Promise<void> {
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
    name: 'Overlay',
    workspaceInstruments: {
      c1: { venue: 'tencent', market: 'stock', ticker: '600519' },
    },
    workspace: {
      version: 1,
      layout: '1',
      timezone: 'Asia/Shanghai',
      sync: {},
      charts: [{
        id: 'c1',
        symbol: BASE_SYMBOL,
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
        indicators: {
          manifest: [],
          natives: [{
            type: 'dsh-invest-candle-overlay',
            inputs: { venue: 'sse', ticker: '510300' },
          }],
        },
      }],
      activeCellId: 'c1',
      timeframeFavorites: ['15', '60', '240', 'D', 'W'],
      panels: { open: 'dsh-invest-overlay' },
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

/** 面板里的一行。 */
function overlayRows(page: import('@playwright/test').Page) {
  return page.locator('[data-testid="candle-overlay-row"]');
}

test.describe('US-15 叠加 K 线', () => {
  test('面板列出现有叠加、添加/移除，并在刷新后恢复', async ({ page }, testInfo) => {
    test.setTimeout(600_000);
    await seedOverlayChart();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));

    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-chart-root[data-chart-state="ready"]')).toHaveCount(1, { timeout: 60_000 });
    await expect(page.locator('.dsh-invest-chart-tabs-loading')).toBeHidden({ timeout: 30_000 });

    const panel = page.locator('.vela-panel.vela-panel-dsh-invest-overlay');
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(overlayRows(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(overlayRows(page).first()).toContainText('510300');
    await expect(panel.getByTestId('candle-overlay-add')).toBeEnabled();
    // 叠加序列要等一次历史请求落地后才有读数。
    const seeded = overlayRows(page).first();
    await expect(seeded.getByTestId('candle-overlay-price')).not.toHaveText('—', { timeout: 60_000 });
    await expect(seeded.getByTestId('candle-overlay-change')).toContainText('%');
    await expect(seeded.getByTestId('candle-overlay-meta')).toContainText(/相关|corr/);
    await expect(seeded.locator('[data-testid="candle-overlay-spark"] svg')).toHaveCount(1);
    // 名称来自目录：标题不再只有代码，代码退到副标题。
    await expect(seeded.locator('.dsh-invest-ext-title')).not.toHaveText('510300', { timeout: 30_000 });
    await expect(seeded.locator('.dsh-invest-ext-caption')).toContainText('510300');
    // 图左上角的 legend 里也要有这条叠加（不是只有面板里看得到）。
    await expect(page.locator('.vela-cell').getByText('300ETF', { exact: true }).first())
      .toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.mouse.move(20, 20);
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('01-seeded-overlay.png'), fullPage: true });

    // 添加第二条：搜索中证500ETF，选中它所在的那一行，再点它的源。
    await panel.getByTestId('candle-overlay-add').click();
    const dialog = page.getByTestId('batch-dialog');
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    /*
     * 首次运行要等宿主把目录索引建完；索引还在建时搜不到远端的 ETF。
     * 重填查询会重发一次搜索，所以这里轮询「再搜一次」，而不是死等某一次请求。
     */
    const inputBox = dialog.getByTestId('batch-input');
    const symbolRow = dialog.locator('.dsh-invest-watchlist-add-row').filter({ hasText: '510500' }).first();
    await expect.poll(async () => {
      await inputBox.fill('510500');
      return symbolRow.count();
    }, { timeout: 300_000, intervals: [2_000, 5_000] }).toBeGreaterThan(0);
    await expect(symbolRow).toBeVisible({ timeout: 30_000 });
    await symbolRow.click();
    const venueRow = dialog.locator('.dsh-invest-watchlist-add-venue[data-instrument-id]').first();
    await expect(venueRow).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: testInfo.outputPath('02-picker.png'), fullPage: true });
    await venueRow.click();
    // 新建叠加的第一帧就应该是标的名称，而不是 descriptor 的静态标题。
    await expect(page.locator('.vela-cell')).not.toContainText('Overlay candles');
    await expect(overlayRows(page)).toHaveCount(2, { timeout: 30_000 });
    await expect(panel).toContainText('510500');
    // 行内配置：改名称、线型与颜色，随后刷新页面验证它们从 chart.json 恢复。
    const added = overlayRows(page).nth(1);
    await expect(added.getByTestId('candle-overlay-price')).not.toHaveText('—', { timeout: 60_000 });
    await page.waitForTimeout(1_000);
    await page.screenshot({ path: testInfo.outputPath('08-two-legends.png'), fullPage: true });
    await added.getByTestId('candle-overlay-expand').click();
    const editor = page.getByTestId('candle-overlay-editor');
    await expect(editor).toBeVisible({ timeout: 15_000 });
    await editor.getByTestId('candle-overlay-label').fill('中证500');
    await editor.getByTestId('candle-overlay-label').press('Enter');
    await editor.locator('[data-testid="candle-overlay-style"][data-value="line"]').click();
    await editor.locator('[data-testid="candle-overlay-color"][data-color="#ec4899"]').click();
    await expect(added).toContainText('中证500');
    await expect(page.locator('.vela-cell').getByText('中证500', { exact: true }).first())
      .toBeVisible({ timeout: 15_000 });
    await expect(editor.locator('[data-testid="candle-overlay-style"][data-value="line"]')).toHaveAttribute('data-active', 'true');
    await page.waitForTimeout(2_000);
    await page.screenshot({ path: testInfo.outputPath('03-two-overlays.png'), fullPage: true });
    await editor.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('06-overlay-editor.png'), fullPage: true });
    await page.getByTestId('candle-overlay-done').click();
    await expect(editor).toHaveCount(0, { timeout: 15_000 });

    // 移除第一条：面板行数回到 1。
    const firstRow = overlayRows(page).first();
    await expect(firstRow).toHaveAttribute('data-symbol', SEEDED_OVERLAY);
    await firstRow.getByTestId('candle-overlay-remove').click();
    await expect(overlayRows(page)).toHaveCount(1, { timeout: 15_000 });
    await page.waitForTimeout(2_000);
    await page.screenshot({ path: testInfo.outputPath('04-after-remove.png'), fullPage: true });

    // 刷新：剩下的那一条从 workspace 账本里恢复。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-chart-root[data-chart-state="ready"]')).toHaveCount(1, { timeout: 60_000 });
    const restored = page.locator('.vela-panel.vela-panel-dsh-invest-overlay');
    await expect(restored).toBeVisible({ timeout: 30_000 });
    await expect(overlayRows(page)).toHaveCount(1, { timeout: 30_000 });
    await expect(overlayRows(page).first()).not.toHaveAttribute('data-symbol', SEEDED_OVERLAY);
    const restoredRow = overlayRows(page).first();
    await expect(restoredRow).toContainText('中证500');
    await expect(restoredRow.getByTestId('candle-overlay-price')).not.toHaveText('—', { timeout: 60_000 });
    await page.mouse.move(20, 20);
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('05-after-reload.png'), fullPage: true });
    await restoredRow.getByTestId('candle-overlay-expand').click();
    await expect(page.getByTestId('candle-overlay-editor').locator('[data-testid="candle-overlay-style"][data-value="line"]'))
      .toHaveAttribute('data-active', 'true');
    await page.waitForTimeout(1_000);

    // 面板的颜色/透明度都走宿主令牌，深色主题下必须仍然可读。
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => page.evaluate(() => document.body.hasAttribute('data-ds-dark-theme'))).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('07-overlay-dark.png'), fullPage: true });

    expect(errors).toEqual([]);
  });
});
