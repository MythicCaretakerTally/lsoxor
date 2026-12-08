// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 1：第一次打开自选，看到真实行情和迷你走势。
 *
 * 行为轨迹：打开 DSH 首页 → 展开右侧栏 → 打开“自选股” → 手动加入 BTCUSDT/ETHUSDT
 * → 看最新价、涨跌幅、走势 → 点一行看概览。
 *
 * 主表是 canvas：行内容读 DataEditor 给读屏用的 `<table role="grid">`，
 * 走势读 canvas 那一格的颜色（空白格只有一种颜色）。
 */

import { expect, test } from '@playwright/test';
import { addSymbol, cellColors, clickRow, gridHead, gridRows, openWatchlist, resetWatchlist, rowOf, surface } from '../../support/watchlist.ts';

test.describe('US-1 打开自选并浏览行情', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('从空白到两只行情：价格、涨跌幅、走势、概览都是真的', async ({ page }, testInfo) => {
    const panel = surface(page);
    await expect(panel).toContainText(/自选为空|watchlist is empty/i);

    await addSymbol(page, 'BTCUSDT');
    await addSymbol(page, 'ETHUSDT');

    await expect(gridRows(page)).toHaveCount(2);
    await expect(gridHead(page)).toContainText(/走势|Trend/);
    await expect(gridHead(page)).toContainText(/Change \/ Price|最新价|Price/);
    await expect(gridHead(page)).toContainText(/24H/);

    const btc = rowOf(page, 'BTCUSDT');
    // 真实 Binance 行情：只断言形状/格式，不绑定某一刻的价格。
    // 逐个标的的行情是异步到的：给足等待，但不等「所有行都有」。
    await expect.poll(async () => (await btc.textContent()) ?? '', { timeout: 45_000 })
      .toMatch(/[\d,]+\.\d{2}/);

    // 走势真的画在这一格里，不是空白 canvas。
    expect(await cellColors(page, 'dsh-invest-watchlist:spark', 0)).toBeGreaterThan(2);

    await expect(panel).toContainText(/2 行|2 rows/);

    // 点行 → 详情页显示前收/开/高/低/量/额。
    await clickRow(page, 'BTCUSDT');
    const detail = panel.getByTestId('watchlist-detail-pane');
    await expect(detail).toBeVisible({ timeout: 20_000 });
    await expect(detail).toContainText(/前收|Prev close/);
    await expect(detail).toContainText(/[\d,]+\.[\d]{2}/);
    await expect(detail).toContainText(/成交量|Volume/);

    // 选中行不能把走势格清掉：重绘之后那一格仍然是多色的。
    expect(await cellColors(page, 'dsh-invest-watchlist:spark', 0)).toBeGreaterThan(2);

    await page.screenshot({ path: testInfo.outputPath('us1-market.png') });
  });
});
