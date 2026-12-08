// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * provider 故事:CCXT(coinbase)(`ccxt.coinbase`)。
 *
 * 搜到它的一只标的 → 点中 → 图上画出 K 线,每一步一张截图(在
 * `artifacts/e2e/results-<executorSessionId>/` 下)。判据与截图说明见 `../../../../support/provider-story.ts`。
 */
import { test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'ccxt.coinbase',
  name: 'CCXT(coinbase)',
  query: 'BTC/USDT',
  ticker: 'BTC/USDT',
};

test.describe('provider / ccxt.coinbase', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});
