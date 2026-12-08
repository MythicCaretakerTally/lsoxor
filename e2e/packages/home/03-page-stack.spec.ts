// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, test } from '@playwright/test';
import { openDiscover } from '../../support/home.ts';

/** 整页页面栈：卡详情覆盖整个 workbench，back 回原页；窄/宽标的详情分流。 */
test('US-2 页面栈：卡详情整页、back、窄/宽标的详情', async ({ page }, testInfo) => {
  const root = await openDiscover(page);
  const card = root.locator('.dsh-invest-home-masonry-item[data-card-id="dsh-invest-home:hot-stocks"]');
  await expect(card.locator('.dsh-invest-home-card')).toHaveAttribute('data-available', 'true');
  const title = card.locator('.dsh-invest-home-card-title');
  await title.click();

  const stack = page.locator('[data-dsh-invest-page-stack]');
  await expect(stack).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.dsh-invest-page-shell')).toHaveAttribute('inert', '');
  await expect(stack.locator('.dsh-invest-home-detail[data-card-id="dsh-invest-home:hot-stocks"]')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('us2-page-stack.png'), fullPage: false });

  await page.getByRole('button', { name: /返回|Back/i }).click();
  // 退栈先保留 AnimatePresence 的退出层，页面滑出后才移除。
  await page.waitForTimeout(70);
  await expect(stack).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('us2-page-exit.png'), fullPage: false });
  await expect(stack).toHaveCount(0);
  await expect(page.locator('.dsh-invest-page-shell')).not.toHaveAttribute('inert', '');
  await expect(title).toBeVisible();
});
