// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：13-provider-lake 湖与落盘缓存
 *
 * 轨迹：数据下载：执行器数据台账
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 13-provider-lake 湖与落盘缓存', () => {
  test('数据下载：执行器数据台账', async ({ page }, testInfo) => {
    await prepareSurface(page, 'downloads');
    // 全屏下左缘竖栏会盖住产品列；把指针移开，等它自动收起。
    await page.mouse.move(1400, 700);
    await page.waitForTimeout(1000);
    await docShot(page, testInfo, '13-provider-lake');
  });
});
