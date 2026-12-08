// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：09-provider-catalog-history 目录与 K 线
 *
 * 轨迹：图表标的搜索：目录与 K 线源
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 09-provider-catalog-history 目录与 K 线', () => {
  test('图表标的搜索：目录与 K 线源', async ({ page }, testInfo) => {
    await prepareSurface(page, 'symbol-search');
    await docShot(page, testInfo, '09-provider-catalog-history', { target: '.dsh-invest-watchlist-adddialog' });
  });
});
