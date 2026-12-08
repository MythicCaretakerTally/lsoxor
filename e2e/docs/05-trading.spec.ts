/**
 * 文档截图：05-trading 交易
 *
 * 轨迹：策略页：策略列表与执行入口
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 05-trading 交易', () => {
  test('策略页：策略列表与执行入口', async ({ page }, testInfo) => {
    await prepareSurface(page, 'trading');
    await docShot(page, testInfo, '05-trading', { widths: ['wide', 'medium', 'narrow'] });
  });
});
