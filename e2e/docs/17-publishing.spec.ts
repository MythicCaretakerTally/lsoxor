// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：17-publishing 发布
 *
 * 轨迹：插件页：版本与发布通道
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 17-publishing 发布', () => {
  test('插件页：版本与发布通道', async ({ page }, testInfo) => {
    await prepareSurface(page, 'plugin-channel');
    await docShot(page, testInfo, '17-publishing', {
      target: 'viewport',
      clipFrom: page.getByTestId('settings-general'),
      clipHeight: 145,
    });
  });
});
