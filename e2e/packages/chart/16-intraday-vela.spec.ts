// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：分时在 Vela workspace 内（chart type + renderer layer）。
 *
 * 真实联网的新浪 A 股：seed `sina.cn:sh600519`，点顶栏「分时」→ priceStyle 切到
 * `dsh-intraday`、周期 1m；layer 画价格线/均价/昨收/量柱/左轴/事实条。
 * 原生右侧价格轴由动作改成涨跌幅（这里只截图，人眼确认）。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

const SLUG = 'intraday-vela';
const SYMBOL = 'sina.cn:sh600519';

async function seed(mode: 'kline' | 'intraday' = 'kline'): Promise<void> {
  const root = process.env.DSH_E2E_WORKSPACE;
  if (root === undefined || root === '') throw new Error('DSH_E2E_WORKSPACE 未设置');
  const charts = join(root, '.dsh', 'invest', 'charts');
  const intraday = mode === 'intraday';
  const document = {
    schemaVersion: 1,
    revision: 0,
    instrument: { venue: 'sina.cn', ticker: 'sh600519' },
    symbol: SYMBOL,
    timeframe: intraday ? '1' : '60',
    ...(intraday
      ? { priceStyle: 'dsh-intraday', intradayPrevious: { priceStyle: 'candles', timeframe: '60' } }
      : {}),
    view: { from: 0, to: 0 },
    studies: [],
    drawings: [],
    reports: [],
    name: 'Intraday Vela',
    workspace: {
      version: 1,
      layout: '1',
      timezone: 'Asia/Shanghai',
      sync: {},
      charts: [{
        id: 'c1', symbol: SYMBOL, provider: 'sina.cn', timeframe: '60', priceStyle: 'candles',
        bars: 300, watermark: true, replayWatermark: true, indicatorTitles: true, indicatorValues: true,
        statuslineParts: { logo: true, name: true, market: true, ohlc: true, change: true },
        drawings: { version: 1, drawings: [] },
        indicators: { manifest: [], natives: [] },
      }],
      activeCellId: 'c1',
      timeframeFavorites: ['1', '15', '60', '240', 'D', 'W'],
      panels: { open: '' },
    },
  };
  await mkdir(join(charts, SLUG), { recursive: true });
  await writeFile(join(charts, SLUG, 'chart.json'), JSON.stringify(document, null, 2));
  await writeFile(join(charts, 'index.json'), JSON.stringify({ schemaVersion: 1, open: [SLUG], active: SLUG }, null, 2));
}

test.describe('US-31 Vela 原生分时 · 真实联网（新浪）', () => {
  test('点分时 → priceStyle/1m，K线动作出现', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await seed();
    await openChartTabs(page);
    const root = page.locator('.dsh-invest-chart-root');
    await expect(root).toHaveAttribute('data-chart-state', 'ready', { timeout: 60_000 });

    const enter = page.locator('[data-action-id="dsh-invest.intraday"]').first();
    await expect(enter).toBeVisible({ timeout: 30_000 });
    await enter.click();

    const exit = page.locator('[data-action-id="dsh-invest.kline"]').first();
    await expect(exit).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-action-id="dsh-invest.intraday"]')).toHaveCount(0);
    await page.waitForTimeout(2_500);
    await page.screenshot({ path: testInfo.outputPath('us31-intraday-vela.png') });
    await page.screenshot({ path: testInfo.outputPath('us31-intraday-vela-canvas.png'), clip: await root.boundingBox() ?? undefined });

    // hover 截图，供人工核对十字线/数据窗
    const hoverBox = await root.boundingBox();
    if (hoverBox !== null) {
      await page.mouse.move(hoverBox.x + hoverBox.width * 0.55, hoverBox.y + hoverBox.height * 0.42);
      await page.waitForTimeout(500);
      await page.screenshot({
        path: testInfo.outputPath('us31-intraday-hover.png'),
        clip: { x: hoverBox.x + 6, y: hoverBox.y + 95, width: hoverBox.width - 12, height: hoverBox.height - 180 },
      });
    }

    // 交互锁：拖拽和滚轮都不能改变可见范围。
    await page.mouse.move(700, 700);
    await page.waitForTimeout(200);
    const box = await root.boundingBox();
    expect(box).not.toBeNull();
    const clip = { x: box!.x + 6, y: box!.y + 95, width: box!.width - 12, height: box!.height - 180 };
    const before = await page.screenshot({ clip });
    await page.mouse.move(box!.x + box!.width * 0.75, box!.y + box!.height * 0.45);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width * 0.35, box!.y + box!.height * 0.45, { steps: 10 });
    await page.mouse.up();
    await page.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height * 0.45);
    await page.mouse.wheel(0, -300);
    await page.mouse.move(700, 700);
    await page.waitForTimeout(300);
    const after = await page.screenshot({ clip });
    expect(after.equals(before)).toBe(true);

    // 退出：K线动作出现、分时动作消失，图表仍 ready。
    await exit.click();
    await expect(page.locator('[data-action-id="dsh-invest.intraday"]').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-action-id="dsh-invest.kline"]')).toHaveCount(0);
    await expect(root).toHaveAttribute('data-chart-state', 'ready');
  });

  test('文档已记分时(宿主动作写的)→ 打开图表就是分时', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await seed('intraday');
    await openChartTabs(page);
    const root = page.locator('.dsh-invest-chart-root');
    await expect(root).toHaveAttribute('data-chart-state', 'ready', { timeout: 60_000 });

    // K线动作只在 priceStyle 已经是 dsh-intraday 时出现:它就是「打开即分时」的证据。
    await expect(page.locator('[data-action-id="dsh-invest.kline"]').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-action-id="dsh-invest.intraday"]')).toHaveCount(0);
    await page.waitForTimeout(2_500);
    await page.screenshot({ path: testInfo.outputPath('us31-intraday-restored.png') });
  });
});
