// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * provider 故事:上交所 ETF(`sse`)。
 *
 * 搜到它的一只标的 → 点中 → 图上画出 K 线,每一步一张截图(在
 * `artifacts/e2e/results-<executorSessionId>/` 下)。判据与截图说明见 `../../../../support/provider-story.ts`。
 */
import { test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'sse',
  name: '上交所 ETF',
  query: '510050',
  acceptBarsFrom: ['sse', 'eastmoney.sh.etf', 'szse'],
  ticker: '510050',
};

test.describe('provider / sse', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});
