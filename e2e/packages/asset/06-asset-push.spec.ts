// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 6：组合数据由订阅推送，页面不轮询。
 *
 * 打开资产页之后，宿主推一帧新数据，页面应该自己更新 —— 没有手动刷新、没有
 * `/trading/portfolios` 的 HTTP 请求。数据由 mux 替身固定，判断的是「推送到达即更新」。
 */

import { expect, test } from '@playwright/test';
import { assetsSurface, mockPortfolios, openAssets } from './helpers.ts';

/** 第一帧：权益 10,000。 */
const FIRST = {
  portfolios: [{
    id: 'acct:push-demo',
    scope: { kind: 'account', accountId: 'push-demo' },
    label: 'Push · Demo',
    asOf: 1_763_800_698_000,
    cash: 10_000,
    equity: 10_000,
    positions: [],
    exposure: { net: 0, gross: 0 },
    realizedPnl: 0,
    unrealizedPnl: 0,
  }],
  failures: [],
};

/** 宿主推来的第二帧：权益变了。 */
const SECOND = {
  portfolios: [{
    ...FIRST.portfolios[0],
    cash: 12_000,
    equity: 12_000,
  }],
  failures: [],
};

test.describe('US-6 订阅推送', () => {
  test('推送到达即更新,全程不发 portfolios 的 HTTP 请求', async ({ page }, testInfo) => {
    const httpReads: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/dsh-invest/trading/portfolios')) httpReads.push(request.url());
    });

    const mock = await mockPortfolios(page, FIRST);
    const surface = assetsSurface(page);
    await openAssets(page);
    await expect(surface).toContainText('Push · Demo');
    await expect(surface).toContainText('$10,000.00');

    mock.set(SECOND);
    mock.push();
    await expect(surface).toContainText('$12,000.00');
    await expect(surface).not.toContainText('$10,000.00');
    expect(httpReads).toEqual([]);

    await page.screenshot({ path: testInfo.outputPath('asset-push.png'), fullPage: true });
  });
});
