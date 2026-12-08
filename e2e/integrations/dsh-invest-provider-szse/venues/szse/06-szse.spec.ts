// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * provider 故事:深交所 ETF(`szse`)。
 *
 * 搜到它的一只标的 → 点中 → 图上画出 K 线,每一步一张截图(在
 * `artifacts/e2e/results-<executorSessionId>/` 下)。判据与截图说明见 `../../../../support/provider-story.ts`。
 */
import { test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'szse',
  name: '深交所 ETF',
  query: '159915',
  acceptBarsFrom: ['szse', 'eastmoney.sh.etf', 'sse'],
  ticker: '159915',
};

test.describe('provider / szse', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});
