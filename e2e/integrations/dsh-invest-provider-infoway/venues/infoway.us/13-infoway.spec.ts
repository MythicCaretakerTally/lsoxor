// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * provider 故事:Infoway 美股(`infoway.us`)。
 *
 * 搜到它的一只标的 → 点中 → 图上画出 K 线,每一步一张截图(在
 * `artifacts/e2e/results-<executorSessionId>/` 下)。判据与截图说明见 `../../../../support/provider-story.ts`。
 *
 * 查询串带**场馆作用域**:`AAPL` 同时在 FMP/长桥的目录里,不带作用域会点到别家。
 * `AAPL.US` 是 Infoway 的原生 ticker(带交易所后缀),选择器里只此一行。
 *
 * 需要 `INFOWAY_API_KEY`。免费档就能取到美股的目录与日线,所以只要 Key 存在就跑;
 * 免费档的分钟历史只有约半年,故事只查日线。
 */
import { test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'infoway.us',
  name: 'Infoway 美股',
  query: 'infoway.us:AAPL.US',
  ticker: 'AAPL.US',
  skip: () => ((process.env.INFOWAY_API_KEY ?? '') === ''
    ? '没有 INFOWAY_API_KEY:这条走真实公网,没有 Key 就没法证明它取得到数'
    : undefined),
};

test.describe('provider / infoway', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});
