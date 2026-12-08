// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：23-workspace 工作台
 *
 * 轨迹：首页：一级导航、发现卡片与热榜。
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 23-workspace 工作台', () => {
  test('首页：一级导航、发现卡片与热榜', async ({ page }, testInfo) => {
    await prepareSurface(page, 'home');
    await docShot(page, testInfo, '23-workspace');
  });
});
