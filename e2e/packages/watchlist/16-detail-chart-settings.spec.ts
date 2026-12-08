// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 16：详情图的 Vela 设置浮层。
 *
 * 直接 seed 自选（不依赖 catalog），打开详情，点击 Vela 顶栏的齿轮，确认设置
 * 对话框挂到 body 上的 dialogHost 后完整落在视口里，Canvas / Up color / Down color
 * 都在，不被详情页 header 或 stage 的 overflow 遮挡。
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import { clickRow, openWatchlist, rowOf, seedWatchlist, surface } from '../../support/watchlist.ts';

test.describe('US-16 详情图 Vela 设置浮层', () => {
  test.beforeEach(async ({ page }) => {
    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-core', name: '核心', parentId: null, order: 0 }],
      items: [{ id: 'i-510300', venue: 'eastmoney.sh.etf', ticker: '510300', family: 'etf', groupId: 'g-core', order: 0, addedAt: 1 }],
    });
    await openWatchlist(page);
  });

  test('设置弹窗完整可见,Canvas 与涨跌色可读', async ({ page }, testInfo) => {
    const panel = surface(page);
    await expect(rowOf(page, '510300')).toHaveCount(1);
    await expect(rowOf(page, '510300')).toContainText('510300');
    await clickRow(page, '510300');

    const detail = page.getByTestId('instrument-detail-page').last();
    await expect(detail).toBeVisible({ timeout: 25_000 });
    const chart = page.getByTestId('instrument-detail-chart').last();
    await expect(chart).toBeAttached({ timeout: 25_000 });

    // 顶栏 action 只在详情图自己的 block 里有意义:页面上可能还挂着图表 tab 的工作区。
    const block = page.getByTestId('instrument-detail-chart-block').last();
    const settings = block.getByRole('button', { name: /图表设置|Chart settings/ }).last();
    await expect(settings).toBeAttached({ timeout: 25_000 });
    /*
     * 上游 K 线偶尔让图停在 loading 遮罩下（按钮不可见），但 action 按钮已在 DOM。
     * DOM click 仍然走 Vela topbar 的真实 click 监听，验证的是 action → dialogHost
     * 这条链；数据正常时同一个按钮普通点击也可用。
     */
    await settings.evaluate((el) => (el as HTMLElement).click());

    const host = page.getByTestId('instrument-detail-chart-dialog-host').last();
    await expect(host).toBeAttached({ timeout: 10_000 });
    const dialog = host.locator('.vela-dialog:not([hidden])').last();
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await expect(dialog).toContainText(/Canvas|画布/);
    const background = await dialog.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(background).not.toBe('rgba(0, 0, 0, 0)');
    expect(background).not.toBe('transparent');
    await expect(dialog).toContainText(/Up color|上涨颜色/);
    await expect(dialog).toContainText(/Down color|下跌颜色/);

    const box = await dialog.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(viewport).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1);

    await page.screenshot({ path: testInfo.outputPath('us16-detail-chart-settings.png'), fullPage: true });
  });
  test('默认隐藏画线工具栏/撤销重做,右上角按钮可切换', async ({ page }, testInfo) => {
    await clickRow(page, '510300');
    const chart = page.getByTestId('instrument-detail-chart').last();
    await expect(chart).toBeAttached({ timeout: 25_000 });
    const block = page.getByTestId('instrument-detail-chart-block').last();
    const toolbar = chart.locator('.vela-dtb');
    const undo = chart.locator('.vela-widget-undo');
    const redo = chart.locator('.vela-widget-redo');
    await expect(toolbar).toBeHidden();
    await expect(undo).toBeHidden();
    await expect(redo).toBeHidden();

    const toggle = block.getByRole('button', { name: /画线工具|Drawing tools/ }).last();
    await expect(toggle).toBeAttached();
    await toggle.evaluate((el) => (el as HTMLElement).click());
    await expect(toolbar).toBeVisible();
    await expect(undo).toBeVisible();
    await expect(redo).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us16-drawing-tools-shown.png'), fullPage: true });

    await toggle.evaluate((el) => (el as HTMLElement).click());
    await expect(toolbar).toBeHidden();
    await expect(undo).toBeHidden();
  });

});
