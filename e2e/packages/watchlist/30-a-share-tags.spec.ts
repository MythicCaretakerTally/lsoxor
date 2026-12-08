/**
 * 用户故事 30：自选第一列第二行末尾的 A 股标签。
 *
 * 行为轨迹：打开自选 → 写入主板/创业板/科创板/场内 ETF/加密货币五条
 * → 第二行看到代码与实心标签（交易所 / 板块 / 交收）。
 *
 * 标签由条目自己的 ticker 判定，不依赖行情是否到达，所以这条故事不挂行情替身，
 * 也不联网：它只回答「五种标的分别带哪些标签」。
 */

import { expect, test } from '@playwright/test';
import { DOMESTIC } from '../../support/personas.ts';
import { gridRows, openWatchlist, resetWatchlist, rowOf, seedWatchlist } from '../../support/watchlist.ts';

test.use(DOMESTIC.browser);

test.describe('US-30 自选第一列的 A 股标签', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('主板/创业板/科创板带 T+1，场内 ETF 只有 T+1，加密货币不带', async ({ page }, testInfo) => {
    await seedWatchlist(page, {
      groups: [{ id: 'g-default', name: '自选', parentId: null, order: 0 }],
      items: [
        { id: 'i-main', venue: 'tencent', ticker: '600519', market: 'stock', name: '贵州茅台', family: 'stock', groupId: 'g-default', order: 0, addedAt: 1 },
        { id: 'i-chinext', venue: 'tencent', ticker: '300750', market: 'stock', name: '宁德时代', family: 'stock', groupId: 'g-default', order: 1, addedAt: 1 },
        { id: 'i-star', venue: 'tencent', ticker: '688981', market: 'stock', name: '中芯国际', family: 'stock', groupId: 'g-default', order: 2, addedAt: 1 },
        { id: 'i-etf', venue: 'sse', ticker: '510300', name: '沪深300ETF', family: 'etf', groupId: 'g-default', order: 3, addedAt: 1 },
        { id: 'i-crypto', venue: 'binance', ticker: 'BTCUSDT', market: 'spot', name: 'Bitcoin', family: 'spot', groupId: 'g-default', order: 4, addedAt: 1 },
      ],
    });
    await expect(gridRows(page)).toHaveCount(5, { timeout: 20_000 });

    const textOf = async (pattern: RegExp): Promise<string> => {
      const row = rowOf(page, pattern);
      await expect(row).toHaveCount(1);
      return (await row.textContent()) ?? '';
    };

    const main = await textOf(/贵州茅台/);
    expect(main).toContain('600519');
    expect(main).toContain('TENCENT');
    expect(main).toContain('主板');
    expect(main).toContain('T+1');

    const chinext = await textOf(/宁德时代/);
    expect(chinext).toContain('300750');
    expect(chinext).toContain('创业板');
    expect(chinext).toContain('T+1');

    const star = await textOf(/中芯国际/);
    expect(star).toContain('688981');
    expect(star).toContain('科创板');
    expect(star).toContain('T+1');

    const etf = await textOf(/沪深300ETF/);
    expect(etf).toContain('510300');
    expect(etf).toContain('T+1');
    expect(etf).not.toMatch(/主板|创业板|科创板/);

    const crypto = await textOf(/Bitcoin/);
    expect(crypto).toContain('BINANCE');
    expect(crypto).not.toMatch(/主板|创业板|科创板|T\+0|T\+1/);

    await page.screenshot({ path: testInfo.outputPath('us30-a-share-tags.png') });
  });
});
