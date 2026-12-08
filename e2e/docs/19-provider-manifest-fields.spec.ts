// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：19-provider-manifest-fields VenueManifest 字段
 *
 * 轨迹：设置 → 提供商配置：provider 配置字段
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 19-provider-manifest-fields VenueManifest 字段', () => {
  test('设置 → 提供商配置：provider 配置字段', async ({ page }, testInfo) => {
    await prepareSurface(page, 'providers-form');
    await docShot(page, testInfo, '19-provider-manifest-fields', { target: 'dialog' });
  });
});
