// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：11-provider-streams 实时流
 *
 * 轨迹：自选：实时行情状态
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 11-provider-streams 实时流', () => {
  test('自选：实时行情状态', async ({ page }, testInfo) => {
    await prepareSurface(page, 'watchlist');
    await docShot(page, testInfo, '11-provider-streams');
  });
});
