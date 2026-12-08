// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：08-provider-manifest 接入一个 provider
 *
 * 轨迹：设置 → 提供商配置：provider 的 manifest 字段
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 08-provider-manifest 接入一个 provider', () => {
  test('设置 → 提供商配置：provider 的 manifest 字段', async ({ page }, testInfo) => {
    await prepareSurface(page, 'providers-list');
    await docShot(page, testInfo, '08-provider-manifest', { target: 'dialog' });
  });
});
