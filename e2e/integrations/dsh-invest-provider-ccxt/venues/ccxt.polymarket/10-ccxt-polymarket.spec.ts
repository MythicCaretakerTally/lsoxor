// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * provider 故事:CCXT 的 Polymarket 永续(`ccxt.polymarket`)。
 *
 * venue id 与 ccxt 交易所 id 不同:`polymarket` 这个 venue 属于预测市场(独立
 * provider),ccxt 里那家交易所仍叫 `polymarket`,所以这里的 id 是
 * `ccxt.polymarket`。故事与别的 provider 一样:搜到 → 点中 → 画出 K 线。
 *
 * 走 mock ccxt(默认):真实 Polymarket 永续站对地区敏感,而这条故事要证明的是
 * 「注册/目录/取数」这条链,不是上游可用性。
 */
import { test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'ccxt.polymarket',
  name: 'CCXT(Polymarket 永续)',
  query: 'SP500/USD:PUSD',
  ticker: 'SP500/USD:PUSD',
};

test.describe('provider / ccxt.polymarket', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});
