// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 真实 Binance 盘口推送（opt-in）：验证宿主 WS 订阅后，盘口不是静态首屏。
 */
import { expect, test } from '@playwright/test';
import { clickTab, openDetail, seedChartSymbol, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · Binance 实时盘口', () => {
  test('BTCUSDT 盘口由 WS 持续更新', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    test.skip(process.env.DSH_E2E_REAL_DETAIL !== '1', '需要 DSH_E2E_REAL_DETAIL=1 与公网');
    await seedChartSymbol(page, 'BINANCE:BTCUSDT');
    await openDetail(page);
    await clickTab(page, 'depth');
    const depth = page.locator('[data-testid="stock-detail-depth"]');
    await expect(depth).toBeVisible({ timeout: 60_000 });
    const first = (await depth.textContent()) ?? '';
    await expect.poll(async () => (await depth.textContent()) ?? '', { timeout: 30_000, intervals: [1_000] }).not.toBe(first);
    await shot(page, testInfo, 's16-binance-live');
  });
});
