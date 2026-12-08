// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * provider 故事:Binance COIN-M(`binance` 的 `inverse-btc` 市场)。
 *
 * 与 `01-binance` 的差别只在标的:它走 dapi、ticker 带下划线(`BTCUSD_PERP`)。
 * 这条故事钉的是 COIN-M 的三处「看起来一样、其实不同」:目录里的原生符号、
 * 推送频道名里的下划线、以及币本位的量(推送帧取 `q`=币量,不是 `v`=张数)。
 */
import { test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'binance',
  name: 'Binance COIN-M',
  query: 'inverse-btc',
  ticker: 'inverse-btc:BTC/USD:BTC',
};

test.describe('provider / binance-coinm', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});
