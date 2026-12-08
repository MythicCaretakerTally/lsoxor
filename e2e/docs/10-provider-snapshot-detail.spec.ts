/**
 * 文档截图：10-provider-snapshot-detail 快照与详情
 *
 * 轨迹：标的详情：资讯与简况
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 10-provider-snapshot-detail 快照与详情', () => {
  test('标的详情：资讯与简况', async ({ page }, testInfo) => {
    await prepareSurface(page, 'detail');
    // `stock-detail-panel` 只是 tab 正文；tab 条被 portal 到 Vela 面板头里。
    await docShot(page, testInfo, '10-provider-snapshot-detail', { target: '.dsh-invest-stock-detail-panel' });
  });
});
