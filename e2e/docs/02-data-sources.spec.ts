// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：02-data-sources 数据源
 *
 * 轨迹：设置 → 提供商配置：选择器与配置项
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 02-data-sources 数据源', () => {
  test('设置 → 提供商配置：选择器与配置项', async ({ page }, testInfo) => {
    await prepareSurface(page, 'providers-form');
    await docShot(page, testInfo, '02-data-sources', { target: 'dialog' });
  });
});
