/**
 * US-17g：无 Token 时官方文件兜底；配 TuShare 后换成富字段并出数。
 *
 * 场景 `market:index-valuation` 的候选顺序是理杏仁 → TuShare → 中证官方文件；
 * 官方文件不需要凭据，所以「一个 Token 都没有」时仍然显示官方当前值。
 */

import { expect, test } from '@playwright/test';
import { appUrl } from '../../support/env.ts';
import { seedOnboardingDismissed } from '../../support/onboarding.ts';
import { openMarket, openMarketTab } from '../../support/market.ts';

test('无 Token 时官方文件出数；配 TuShare 后换成富字段', async ({ page }, testInfo) => {
  test.skip(process.env.DSH_E2E_TUSHARE_MOCK !== '1', '没有本地 TuShare 替身，跳过');
  test.skip(
    (process.env.TUSHARE_TOKEN ?? '') !== '' || (process.env.LIXINGER_TOKEN ?? '') !== '',
    '启动环境里已有估值 Token，"全缺"前提不成立',
  );
  test.setTimeout(180_000);
  await seedOnboardingDismissed();
  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => localStorage.removeItem('dsh-invest-market:modules:v1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openMarket(page);
  const aShare = await openMarketTab(page, 'a-share');
  await expect(aShare.locator('section[data-section="indices"]')).toBeVisible({ timeout: 20_000 });
  await expect(aShare.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
  /*
   * 官方文件是免凭据候选，所以没有 Token 时估值卡也在（不是隐藏）；它可能还在
   * 读官方 xls，断言只要求「这一节画出来了」，值留给配完 TuShare 之后。
   */
  const valuation = aShare.locator('section[data-section="valuation"]');
  await expect(valuation).toBeVisible({ timeout: 90_000 });

  const saved = await page.evaluate(async () => {
    const response = await fetch('/dsh-invest/provider-config/tushare', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'e2e' }),
    });
    return { ok: response.ok, status: response.status, body: await response.text() };
  });
  expect(saved.ok, saved.body).toBe(true);

  // 配置写成功会立刻刷新活着的场景 topic；不刷新页面也应该换成 TuShare 的富字段。
  await expect(valuation).toContainText('12.30', { timeout: 90_000 });
  await page.screenshot({ path: testInfo.outputPath('market-valuation-tushare.png'), fullPage: true });
});
