/**
 * provider 故事:Polymarket 预测市场(`polymarket`)。
 *
 * 与其它 provider 故事的区别:目录是**每天在换的榜单**(按 24h 成交额的前几页),
 * 所以不写死某个事件 —— 先读一次 `/data/polymarket/symbols`,用第一行的 ticker
 * 当检索词。写死的标的会随市场结算消失,那条故事就成了假红灯。
 *
 * 判据仍然是三步:目录在、选择器里点得中、图上真的画出多于 1 根日线(见
 * `../../../../support/provider-story.ts` 末尾的 bars 断言)。
 */
import { test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'polymarket',
  name: 'Polymarket 预测市场',
  discover: 'first',
};

test.describe('provider / polymarket', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});
