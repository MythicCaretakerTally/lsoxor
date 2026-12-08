/**
 * 文档截图：12-provider-execution 交易执行
 *
 * 轨迹：设置 → 交易账户：交易所连接与执行器
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 12-provider-execution 交易执行', () => {
  test('设置 → 交易账户：交易所连接与执行器', async ({ page }, testInfo) => {
    await prepareSurface(page, 'accounts');
    await docShot(page, testInfo, '12-provider-execution', { target: 'dialog' });
  });
});
