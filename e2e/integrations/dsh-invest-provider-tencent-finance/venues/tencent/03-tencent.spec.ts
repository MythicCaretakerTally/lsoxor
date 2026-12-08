/**
 * provider 故事:腾讯 A 股(`tencent`)。
 *
 * 搜到它的一只标的 → 点中 → 图上画出 K 线,每一步一张截图(在
 * `artifacts/e2e/results-<executorSessionId>/` 下)。判据与截图说明见 `../../../../support/provider-story.ts`。
 */
import { test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'tencent',
  name: '腾讯 A 股',
  query: '600519',
  ticker: '600519',
};

test.describe('provider / tencent', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});
