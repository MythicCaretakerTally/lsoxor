// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * US-15：真实加密资讯/币种资料（opt-in）。
 *
 * 与 13 的固定信封不同，这条故事**不 mock detail 路由**，让宿主真的走
 * CoinDesk/The Block RSS 与 CoinGecko 公共 API；因此只在
 * `DSH_E2E_REAL_DETAIL=1` 时跑。网络/额度失败时由 provider 回退到 Binance，
 * 断言只看「有可读内容 + 来源是三家之一」，不把当天某条新闻写死。
 */
import { expect, test } from '@playwright/test';
import { clickTab, openDetail, seedChartSymbol, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · 加密通用资讯/资料', () => {
  test('真实 BTCUSDT：资讯 + 币种资料', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    test.skip(process.env.DSH_E2E_REAL_DETAIL !== '1', '需要 DSH_E2E_REAL_DETAIL=1 与公网');
    await seedChartSymbol(page, 'BINANCE:BTCUSDT');
    const panel = await openDetail(page);
    await clickTab(page, 'news');
    await expect(page.locator('[data-testid="stock-detail-news-item"]').first()).toBeVisible({ timeout: 60_000 });
    const newsSource = await panel.getAttribute('data-source');
    expect(newsSource ?? '').toMatch(/coindesk|theblock|binance/i);
    await shot(page, testInfo, 's15-crypto-news');

    await clickTab(page, 'profile');
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toBeVisible({ timeout: 60_000 });
    const profileSource = await panel.getAttribute('data-source');
    expect(profileSource ?? '').toMatch(/coingecko|binance/i);
    // CoinGecko 可能 403/限流，服务会回退到 Binance 的币种资料；两套 section id 都算。
    await expect(page.locator('[data-testid="stock-detail-section-coin-overview"], [data-testid="stock-detail-section-asset-overview"]').first()).toBeVisible();
    await shot(page, testInfo, 's15-crypto-profile');
  });
});
