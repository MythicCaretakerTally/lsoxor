// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：16-testing 测试
 *
 * 轨迹：插件页：组件状态
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface, scrollTo } from './helpers.ts';

test.describe('US-DOCS 16-testing 测试', () => {
  test('插件页：组件状态', async ({ page }, testInfo) => {
    await prepareSurface(page, 'plugin');
    const components = page.getByRole('heading', { name: /^Components$|^组件$/ });
    await scrollTo(page, components);
    // 上方是 Replay / Proxy，下方 Source 会带出本机路径；只裁组件这一段。
    await docShot(page, testInfo, '16-testing', {
      target: 'viewport',
      clipFrom: components,
      clipTo: page.getByRole('heading', { name: /^Source$|^来源$/ }),
    });
  });
});
