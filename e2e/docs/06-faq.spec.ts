/**
 * 文档截图：06-faq 常见问题
 *
 * 轨迹：插件页：安装、组件与详情入口
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 06-faq 常见问题', () => {
  test('插件页：安装、组件与详情入口', async ({ page }, testInfo) => {
    await prepareSurface(page, 'plugin');
    await docShot(page, testInfo, '06-faq', { target: 'viewport' });
  });
});
