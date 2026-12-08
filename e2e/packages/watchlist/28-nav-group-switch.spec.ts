// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 28：悬停导航「自选」按钮切换分组。
 *
 * 轨迹：seed 两组两只 → 打开自选 → 悬停「自选」导航按钮 → 浮层列出全部分组与
 * 计数 → 点另一组 → 表格只剩该组的行、分组页签跟着选中 → 再悬停，浮层标出当前
 * 组 → 点「全部」回到两行。
 *
 * 单元测试能证明列表与请求接线；这条故事回答页面里回答不了的那一半：浮层在真
 * 导航条上有没有被裁掉，点了之后自选页是不是真的换了组。
 *
 * @module e2e/packages/watchlist/nav-group-switch
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import {
  dataRowCount,
  openWatchlist,
  seedWatchlist,
  surface,
} from '../../support/watchlist.ts';

test.describe('US-28 导航自选浮层切组', () => {
  test.beforeEach(async ({ page }) => {
    await openChart(page);
    await seedWatchlist(page, {
      groups: [
        { id: 'g-core', name: '核心持仓', parentId: null, order: 0 },
        { id: 'g-trend', name: '趋势', parentId: null, order: 1 },
      ],
      items: [
        { id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 },
        { id: 'i-eth', venue: 'binance', ticker: 'ETHUSDT', family: 'spot', groupId: 'g-trend', order: 0, addedAt: 1 },
      ],
    });
    await openWatchlist(page);
  });

  test('悬停列出分组与计数，点一行切组，再点「全部」回来', async ({ page }, testInfo) => {
    const panel = surface(page);
    await expect.poll(() => dataRowCount(page)).toBe(2);

    const nav = page.locator('.dsh-invest-nav-item[data-nav-id="watchlist"]');
    const popover = page.locator('.dsh-invest-nav-popover');
    await nav.hover();
    await expect(popover).toBeVisible({ timeout: 10_000 });
    await expect(popover.locator('.dsh-invest-nav-popover-item').first()).toBeVisible({ timeout: 15_000 });

    // 行顺序：全部、核心持仓、趋势；计数与文档一致。
    await expect(popover.locator('.dsh-invest-nav-popover-item').first())
      .toHaveAttribute('data-group-id', '__all__');
    await expect(popover.locator('.dsh-invest-nav-popover-item')).toHaveCount(3);
    await expect(popover.locator('[data-group-id="g-core"]')).toContainText('核心持仓');
    await expect(popover.locator('[data-group-id="g-core"]')).toContainText(/1 (只|symbol)/);
    await expect(popover.locator('[data-group-id="g-trend"]')).toContainText('趋势');
    // 每组带平均涨幅。行情源可达时是两位小数；拿不到行情时如实显示 —。
    const pctShape = /^(?:[+-]?\d+\.\d{2}%|—)$/;
    await expect(popover.locator('[data-group-id="g-core"] .dsh-invest-watchlist-nav-pct'))
      .toHaveText(pctShape, { timeout: 20_000 });
    await expect(popover.locator('[data-group-id="g-trend"] .dsh-invest-watchlist-nav-pct'))
      .toHaveText(pctShape, { timeout: 20_000 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath('us28-nav-groups-open.png'), fullPage: true });

    // 点另一组：浮层收起，表格只剩那一组的行。
    await popover.locator('[data-group-id="g-trend"]').click();
    await expect(popover).toBeHidden({ timeout: 10_000 });
    await expect(panel.getByTestId('group-tab-g-trend')).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
    await expect.poll(() => dataRowCount(page)).toBe(1);
    await expect(panel.getByTestId('watchlist-grid').last().locator('table[role="grid"] tbody tr')).toContainText('ETH');

    // 再悬停：浮层标出当前分组。
    await nav.hover();
    await expect(popover).toBeVisible({ timeout: 10_000 });
    await expect(popover.locator('[data-group-id="g-trend"]'))
      .toHaveAttribute('aria-current', 'true', { timeout: 15_000 });
    await expect(popover.locator('[data-group-id="g-trend"] .dsh-invest-watchlist-nav-pct'))
      .toHaveText(pctShape, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('us28-nav-groups-trend.png'), fullPage: true });

    // 点「全部」回来。
    await popover.locator('[data-group-id="__all__"]').click();
    await expect(popover).toBeHidden({ timeout: 10_000 });
    await expect.poll(() => dataRowCount(page)).toBe(2);
  });
});
