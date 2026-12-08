// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 4：账户切片的持仓由 provider 的持仓卡渲染。
 *
 * 现货与合约的字段、单位、动作各不相同，通用四列表列不出这些差异，所以账户切片
 * 交给 `resolveExecutorUi` 选出的 provider 卡；策略切片跨账户合并，仍走通用表。
 * 资产页是只读概览，卡片不能画平仓/保护单按钮。
 *
 * 数据由 mux 替身固定；e2e 的临时 profile 会装 Binance provider，卡片是真注册的。
 */

import { expect, test } from '@playwright/test';
import { assetsSurface, mockPortfolios, openAssets } from './helpers.ts';

/** 一个 Binance 永续账户、一个策略（策略没有执行器身份，回退通用表）。 */
const BODY = {
  portfolios: [
    {
      id: 'acct:binance-perp',
      scope: { kind: 'account', accountId: 'binance-perp' },
      label: 'Binance · Perpetual',
      asOf: 1_763_800_698_000,
      cash: 8_400,
      equity: 12_600,
      executor: {
        executorId: 'live:binance:linear-usdt',
        pluginId: 'binance',
        kind: 'perp',
        venue: 'binance',
        mode: 'live',
        marketType: 'linear-usdt',
        currency: 'USDT',
      },
      positions: [
        { instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' }, qty: 0.05, avgPrice: 61_200, markPrice: 65_340, notional: 3_267, unrealizedPnl: 207, weight: 0.2593 },
        { instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' }, qty: -0.8, avgPrice: 3_100, markPrice: 2_940, notional: -2_352, unrealizedPnl: 128, weight: -0.1867 },
      ],
      exposure: { net: 915, gross: 5_619 },
      realizedPnl: 96,
      unrealizedPnl: 335,
    },
    {
      id: 'strat:perp-basis',
      scope: { kind: 'strategy', strategyId: 'perp-basis' },
      label: 'Perp basis',
      asOf: 1_763_800_698_000,
      positions: [
        { instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'SOL/USDT:USDT' }, qty: 20, avgPrice: 130, markPrice: 138.4, notional: 2_768, unrealizedPnl: 168, weight: 1 },
      ],
      exposure: { net: 2_768, gross: 2_768 },
      realizedPnl: 12,
      unrealizedPnl: 168,
    },
  ],
  failures: [],
};

test.describe('US-4 provider 持仓卡', () => {
  test('账户切片用 Binance 卡且只读，策略切片回退通用表', async ({ page }, testInfo) => {
    await mockPortfolios(page, BODY);

    await openAssets(page);
    const surface = assetsSurface(page);
    await expect(surface).toContainText('Binance · Perpetual');

    const cards = surface.locator('.dsh-invest-asset-position-cards [data-executor-ui-slot="position"]');
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText('BTC/USDT:USDT');
    // 数字由 provider 卡自己格式化（千分位）；资产页只递原始字符串。
    await expect(cards.first()).toContainText('65,340');
    // 只读概览不画交易动作。
    await expect(surface.locator('[data-pos-action]')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('asset-provider-cards.png'), fullPage: true });

    // 深色:卡片面板不能还是浅色底。
    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', ''); });
    await page.waitForTimeout(200);
    const cardBackground = await cards.first().evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(cardBackground).not.toBe('rgb(246, 248, 251)');
    await page.screenshot({ path: testInfo.outputPath('asset-provider-cards-dark.png'), fullPage: true });
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });

    // 策略切片没有单一执行器身份：仍是四列表。
    await surface.getByRole('tab', { name: /Strateg|策略/ }).click();
    await expect(surface.locator('.dsh-invest-asset-position')).toHaveCount(1);
    await expect(surface.locator('.dsh-invest-asset-position-cards')).toHaveCount(0);

    // 390 下卡片单列、整页不横向溢出。
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await surface.getByRole('tab', { name: /Account|账户/ }).click();
    await expect(cards).toHaveCount(2);
    const firstBox = await cards.first().boundingBox();
    expect(firstBox?.width ?? 0).toBeGreaterThan(260);
    const root = page.locator('.dsh-invest-asset-root');
    const overflow = await root.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('asset-provider-cards-390.png'), fullPage: true });
  });
});
