// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, test } from '@playwright/test';
import { openMarket, openMarketTab } from '../../support/market.ts';
import { openChartTabs } from '../../support/chart.ts';

test('详情页图表顶栏使用同一个指标动作', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openChartTabs(page);
  await openMarket(page);
  const aShare = await openMarketTab(page, 'a-share');
  const card = aShare.locator('.dsh-invest-market-index.is-clickable').first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.click();
  const detail = page.locator('[data-testid="instrument-detail-chart"]').last();
  await expect(detail).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
  const trigger = detail.locator('[data-action-id="dsh-invest-indicator--picker"]:visible').first();
  await expect(trigger).toBeVisible({ timeout: 20_000 });
  await trigger.click();
  const dialog = page.locator('.dsh-invest-indicator-dialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole('tab')).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath('indicator-detail.png'), fullPage: true });
});
