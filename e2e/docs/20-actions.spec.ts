// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：20-actions 动作清单
 *
 * 轨迹：策略页：执行会话与动作入口
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 20-actions 动作清单', () => {
  test('策略页：执行会话与动作入口', async ({ page }, testInfo) => {
    await prepareSurface(page, 'trading');
    await docShot(page, testInfo, '20-actions');
  });
});
