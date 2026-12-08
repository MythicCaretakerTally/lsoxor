// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图：01-quickstart 快速开始
 *
 * 轨迹：首页：投资 tab 的默认落点
 */
import { test } from '@playwright/test';
import { docShot, prepareSurface } from './helpers.ts';

test.describe('US-DOCS 01-quickstart 快速开始', () => {
  test('首页：投资 tab 的默认落点', async ({ page }, testInfo) => {
    test.skip(true, '首页的 Hot stocks / Hot sectors / Main funds 来自东财，本机不可达；等恢复后重拍');
    await prepareSurface(page, 'home');
    await docShot(page, testInfo, '01-quickstart', { widths: ['wide', 'medium', 'narrow'] });
  });
});
