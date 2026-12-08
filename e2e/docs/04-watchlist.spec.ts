/**
 * 文档截图：04-watchlist 自选
 *
 * 轨迹：自选：分组、表格与行情
 */
import { expect, test } from '@playwright/test';
import { clickRow } from '../support/watchlist.ts';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 04-watchlist 自选', () => {
  test('自选：分组、表格与行情', async ({ page }, testInfo) => {
    await prepareSurface(page, 'watchlist');
    // 窄屏点行会把表格换成详情页，所以先拍两档只有表格的，再选行拍宽档（右侧详情）。
    await docShot(page, testInfo, '04-watchlist', { widths: ['narrow', 'medium'] });
    await clickRow(page, 'BTCUSDT');
    await expect(page.getByText(/Loading candles|正在加载/u)).toHaveCount(0, { timeout: 20_000 }).catch(() => {});
    await docShot(page, testInfo, '04-watchlist', { settle: 1500 });
  });
});
