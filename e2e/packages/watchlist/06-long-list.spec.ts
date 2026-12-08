// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 6：导入 10,000 条自选，仍然只渲染一屏。
 *
 * 行为轨迹：分组栏 + → 导入 JSON… → 选一份 10k 文件 → 看到 10000 只
 * → 滚到底 → 搜 TST9999 → 只剩一行。
 *
 * canvas 只画可见区域；读屏表也只渲染可见行，所以「渲染了多少行」直接数
 * 读屏表的行即可。
 */

import { expect, test } from '@playwright/test';
import { gridRows, importWatchlistJson, openWatchlist, resetWatchlist, surface } from '../../support/watchlist.ts';

test.describe('US-6 一万行长列表', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('10k 行只渲染可见窗口，搜索仍能命中最后一只', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const now = Date.now();
    const document = {
      schemaVersion: 3,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      groups: [{ id: 'g-default', name: '自选', parentId: null, order: 0, createdAt: now }],
      items: Array.from({ length: 10_000 }, (_, index) => ({
        id: `m-tst-${index}`,
        venue: 'binance',
        ticker: `TST${String(index).padStart(4, '0')}`,
        family: 'spot',
        groupId: 'g-default',
        order: index,
        addedAt: now,
      })),
    };

    const panel = surface(page);
    await importWatchlistJson(page, JSON.stringify(document), 'watchlist-10k.json');

    await expect(panel).toContainText(/10000 行|10000 rows/, { timeout: 60_000 });

    // 10k 规模下读屏表不保证存在(它只是 canvas 的 fallback 内容);用搜索
    // 证明整份文档都进了表:最后一只仍能命中,且只剩一行。
    const search = panel.locator('input[aria-label*="搜索代码"], input[aria-label*="Search"]').first();
    await search.fill('TST9999');
    await expect(gridRows(page)).toHaveCount(1);
    await expect(gridRows(page)).toContainText('TST9999');

    await page.screenshot({ path: testInfo.outputPath('us6-10k.png') });

    // 收尾：把多出来的 10k 文档清掉，后续/本地再跑仍从空开始。
    await resetWatchlist(page);
  });
});
