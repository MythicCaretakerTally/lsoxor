// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：14-chart-provider 图表接缝
 *
 * 轨迹：图表：周期与指标接缝
 */
import { test } from '@playwright/test';
import { closeDetail } from '../support/detail.ts';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 14-chart-provider 图表接缝', () => {
  test('图表：周期与指标接缝', async ({ page }, testInfo) => {
    await prepareSurface(page, 'chart');
    // 共享工作区会恢复上一张图的详情面板，它会压住工具栏右侧。
    await closeDetail(page);
    await page.waitForTimeout(600);
    await docShot(page, testInfo, '14-chart-provider', { clipHeight: 420 });
  });
});
