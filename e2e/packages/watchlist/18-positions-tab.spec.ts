// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 18：自选「持仓」页签。
 *
 * 分组页签的第二个固定项是持仓。数据走核心的 portfolios 推送面（mux），不自己轮询
 * HTTP；所以这里同时断言「按组合分段」和「全程没有 `/trading/portfolios` 请求」，
 * 再用一条 push 证明新持仓不用刷新页面就能出现。
 */

import { expect, test } from '@playwright/test';
import { mockPortfolios } from '../asset/helpers.ts';
import { openChart } from '../../support/trading.ts';
import { dataRowTexts, openWatchlist, seedWatchlist, surface } from '../../support/watchlist.ts';

/** 两个组合各有一份 BTC；账户里另有一只 ETH，按组合分段时重复出现。 */
const FRAME = {
  portfolios: [
    {
      id: 'acct:live-demo',
      scope: { kind: 'account', accountId: 'live-demo' },
      label: 'Live · Demo',
      asOf: 1_763_800_698_000,
      cash: 4_000,
      equity: 10_000,
      positions: [
        { instrument: { venue: 'binance', market: 'spot', ticker: 'BTCUSDT' }, qty: 0.1, avgPrice: 60_000, markPrice: 65_000, notional: 6_500, unrealizedPnl: 500, weight: 0.65 },
        { instrument: { venue: 'binance', market: 'spot', ticker: 'ETHUSDT' }, qty: 1, avgPrice: 3_000, markPrice: 3_100, notional: 3_100, unrealizedPnl: 100, weight: 0.31 },
      ],
      exposure: { net: 9_600, gross: 9_600 },
      realizedPnl: 0,
      unrealizedPnl: 600,
    },
    {
      id: 'strat:btc-momentum',
      scope: { kind: 'strategy', strategyId: 'btc-momentum' },
      label: 'BTC Momentum',
      asOf: 1_763_800_698_000,
      positions: [
        { instrument: { venue: 'binance', market: 'spot', ticker: 'BTCUSDT' }, qty: 0.5, avgPrice: 61_000, markPrice: 65_000, notional: 32_500, unrealizedPnl: 2_000, weight: 1 },
      ],
      exposure: { net: 32_500, gross: 32_500 },
      realizedPnl: 0,
      unrealizedPnl: 2_000,
    },
  ],
  failures: [],
};

test.describe('US-18 自选持仓页签', () => {
  test('第二个固定页签按组合分段，靠推送更新且不发 HTTP 轮询', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const portfolioHttp: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/dsh-invest/trading/portfolios')) portfolioHttp.push(request.url());
    });
    const mock = await mockPortfolios(page, FRAME);

    await openChart(page);
    await seedWatchlist(page, {
      groups: [
        { id: 'g-core', name: '核心', parentId: null, order: 0 },
        { id: 'g-trend', name: '趋势', parentId: null, order: 1 },
      ],
      items: [
        { id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 },
        { id: 'i-eth', venue: 'binance', ticker: 'ETHUSDT', family: 'spot', groupId: 'g-trend', order: 0, addedAt: 1 },
      ],
    });
    const panel = await openWatchlist(page);

    // 「全部」之后就是「持仓」；两者都在用户自己的分组之前。
    const tabIds = await panel.locator('[data-testid="group-tabs"] [role="tab"]')
      .evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-group-id')));
    expect(tabIds.slice(0, 2)).toEqual(['__all__', '__positions__']);
    const positionsTab = panel.getByTestId('group-tab-positions');
    await expect(positionsTab).toContainText(/持仓|Positions/);

    await positionsTab.click();
    await expect(positionsTab).toHaveAttribute('aria-selected', 'true');

    // 两个组合 = 两段；BTC 在两个组合里各占一行（不跨组合合并）。
    const body = panel.locator('tbody');
    await expect(body).toContainText('Live · Demo');
    await expect(body).toContainText('BTC Momentum');
    await expect.poll(async () => (await dataRowTexts(page)).filter((text) => /BTC/.test(text))).toHaveLength(2);
    await expect(body).toContainText('ETH');
    // 行情来自自选自己的订阅（真实 Binance 公共端点），不是持仓里的 markPrice。
    await expect.poll(async () => {
      const btc = (await dataRowTexts(page)).find((text) => /BTC/.test(text)) ?? '';
      return /[\d,]+\.\d{2}/.test(btc);
    }, { timeout: 20_000 }).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('us18-positions.png'), fullPage: true });

    // 宿主推一帧新持仓：不刷新页面也该多一行。
    mock.set({
      portfolios: [
        {
          ...FRAME.portfolios[0]!,
          positions: [
            ...FRAME.portfolios[0]!.positions,
            { instrument: { venue: 'binance', market: 'spot', ticker: 'SOLUSDT' }, qty: 5, avgPrice: 150, markPrice: 160, notional: 800, unrealizedPnl: 50, weight: 0.08 },
          ],
        },
        FRAME.portfolios[1]!,
      ],
      failures: [],
    });
    mock.push();
    await expect.poll(async () => (await dataRowTexts(page)).some((text) => /SOL/.test(text)), { timeout: 20_000 }).toBe(true);

    // 持仓页签不该有 HTTP 轮询：跨过一个默认 refreshSec(5s) 再确认一次。
    await page.waitForTimeout(6_000);
    expect(portfolioHttp).toEqual([]);
    await expect(positionsTab).toHaveAttribute('aria-selected', 'true');
    await page.screenshot({ path: testInfo.outputPath('us18-positions-pushed.png'), fullPage: true });
  });
});
