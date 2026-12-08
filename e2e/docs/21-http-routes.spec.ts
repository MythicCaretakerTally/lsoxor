// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：21-http-routes HTTP 路由
 *
 * 轨迹：设置 → 关于：构建与版本
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface, scrollTo } from './helpers.ts';

test.describe('US-DOCS 21-http-routes HTTP 路由', () => {
  test('插件页：版本与入口', async ({ page }, testInfo) => {
    await prepareSurface(page, 'plugin');
    // 插件页头部：版本与入口；停在 Workbench preferences 之前。
    const title = page.getByRole('heading', { name: /^DSH Invest Workbench$|^大烧货投资$/u }).first();
    await scrollTo(page, title);
    await docShot(page, testInfo, '21-http-routes', {
      target: 'viewport',
      clipFrom: title,
      clipHeight: 160,
    });
  });
});
