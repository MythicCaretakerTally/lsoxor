// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 5：窄屏、深色、中英文都还能用。
 *
 * 行为轨迹：加两只 → 把窗口缩到 1024（侧栏变窄）→ 看到分组 tablist 和走势列
 * → 切深色 → 切中文 → 切回英文/浅色。
 *
 * 干净 DSH profile 的默认界面是英文，所以故事从英文开始，同时验证中文切换。
 */

import { expect, test } from '@playwright/test';
import {
  addSymbol,
  gridHead,
  openSettings,
  openWatchlist,
  resetWatchlist,
  restorePreferences,
  surface,
} from '../../support/watchlist.ts';

test.describe('US-5 窄屏、主题与语言', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('窄屏保留走势；深色不白底；中英文表头都真的换语言', async ({ page }, testInfo) => {
    await addSymbol(page, 'BTCUSDT');
    await addSymbol(page, 'ETHUSDT');

    try {
      await page.setViewportSize({ width: 1024, height: 900 });
      await expect(surface(page).getByTestId('group-tabs')).toBeVisible();
      await expect(gridHead(page)).toContainText(/走势|Trend/);
      await expect(gridHead(page)).toContainText('Name / Code');
      await expect(gridHead(page)).toContainText('Trend');
      await page.screenshot({ path: testInfo.outputPath('us5-narrow.png') });

      await openSettings(page, test);
      await page.getByRole('button', { name: /深色|Dark/ }).click();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const darkBackground = await surface(page).evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(darkBackground).not.toBe('rgb(255, 255, 255)');
      await page.screenshot({ path: testInfo.outputPath('us5-dark.png') });

      // 英文（默认）→ 中文
      await openSettings(page, test);
      await page.getByRole('dialog').getByRole('button', { name: /英语|English/ }).first().click();
      await page.getByText('中文', { exact: true }).first().click();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(700);
      await expect(gridHead(page)).toContainText('名称 / 代码');
      await expect(gridHead(page)).toContainText('走势');
      await page.screenshot({ path: testInfo.outputPath('us5-chinese.png') });

      // 中文 → English
      await openSettings(page, test);
      await page.getByRole('dialog').getByRole('button', { name: '中文', exact: true }).click();
      await page.getByText('English', { exact: true }).first().click();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(700);
      await expect(gridHead(page)).toContainText('Name / Code');
      await expect(gridHead(page)).toContainText('Trend');
      await page.screenshot({ path: testInfo.outputPath('us5-english.png') });
    } finally {
      await restorePreferences(page);
    }
  });
});
