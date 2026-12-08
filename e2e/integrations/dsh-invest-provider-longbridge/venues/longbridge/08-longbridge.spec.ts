/**
 * provider 故事:长桥(`longbridge`)。
 *
 * 搜到它的一只标的 → 点中 → 图上画出 K 线,每一步一张截图(在
 * `artifacts/e2e/results-<executorSessionId>/` 下)。判据与截图说明见 `../../../../support/provider-story.ts`。
 */
import { test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'longbridge',
  name: '长桥',
  query: '700.HK',
  ticker: '700.HK',
    skip: () => ((process.env.LONGBRIDGE_OAUTH_TOKEN ?? '') !== ''
      || (process.env.LONGBRIDGE_ACCESS_TOKEN ?? '') !== '')
      ? undefined
      : '没有 LONGBRIDGE_OAUTH_TOKEN / LONGBRIDGE_ACCESS_TOKEN:这条走真实账户',
};

test.describe('provider / longbridge', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});
