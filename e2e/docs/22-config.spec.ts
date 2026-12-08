/**
 * 文档截图：22-config 配置字段
 *
 * 轨迹：设置 → 通用：偏好与回放
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 22-config 配置字段', () => {
  test('设置 → 通用：偏好与回放', async ({ page }, testInfo) => {
    await prepareSurface(page, 'settings-general');
    await docShot(page, testInfo, '22-config', { target: 'dialog' });
  });
});
