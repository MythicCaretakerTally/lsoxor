/**
 * 用户故事 19：自选文档的变更推送。
 *
 * 自选文档不再每 5 秒 GET 一次：初次读取后靠 mux 的 `watchlist` kind 推送。这里跨过两个
 * `refreshSec` 确认没有轮询，再直接改 `watchlist.json`（模拟另一个进程/手改文件），
 * 验证目录监听也能把界面带回来。
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import { openWatchlist, seedWatchlist, surface } from '../../support/watchlist.ts';

test.describe('US-19 自选文档变更推送', () => {
  test('不轮询文档；外部改文件也会更新界面', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    let watchlistGets = 0;
    page.on('request', (request) => {
      const url = request.url();
      if (!url.includes('/dsh-invest/watchlist')) return;
      if (!url.includes('/quotes') && !url.includes('/fields')) watchlistGets += 1;
    });

    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-core', name: '核心', parentId: null, order: 0 }],
      items: [{ id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 }],
    });
    const panel = await openWatchlist(page);
    await expect(panel.getByTestId('group-tab-g-core')).toContainText('核心');

    // 后续的文档读取如果发生，只可能是推送触发；先记录基线再跨两个周期。
    const baseline = watchlistGets;
    await page.waitForTimeout(11_000);
    expect(watchlistGets).toBe(baseline);

    // 另一个进程直接改文件：目录监听 → SSE changed → store 重读一次。
    const workspace = process.env.DSH_E2E_WORKSPACE ?? '';
    expect(workspace).not.toBe('');
    const file = join(workspace, '.dsh', 'invest', 'watchlist.json');
    const document = JSON.parse(await readFile(file, 'utf8')) as {
      revision: number;
      updatedAt?: number;
      groups: Array<Record<string, unknown>>;
    };
    await writeFile(file, `${JSON.stringify({
      ...document,
      revision: document.revision + 1,
      updatedAt: Date.now(),
      groups: [
        ...document.groups,
        { id: 'g-push', name: '推送组', parentId: null, order: 99 },
      ],
    }, null, 2)}\n`, 'utf8');

    await expect(panel.getByTestId('group-tab-g-push')).toContainText('推送组', { timeout: 15_000 });
    // 外改文件最多触发一次重读；走推送时一次都不发。
    expect(watchlistGets).toBeLessThanOrEqual(baseline + 1);
    await page.screenshot({ path: testInfo.outputPath('us19-document-push.png'), fullPage: true });
  });
});
