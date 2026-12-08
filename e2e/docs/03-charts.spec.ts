// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：03-charts 图表
 *
 * 轨迹：图表页：K 线、周期与指标
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 03-charts 图表', () => {
  test('图表页：K 线、周期与指标', async ({ page }, testInfo) => {
    await prepareSurface(page, 'chart');
    await docShot(page, testInfo, '03-charts', { widths: ['wide', 'medium', 'narrow'] });
  });
});
