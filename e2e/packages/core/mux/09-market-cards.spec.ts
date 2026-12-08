/**
 * 用户故事 MUX-9：行情页（W2 的第一条验收）——20 张卡收进**一条** socket。
 *
 * 判据来自 next.html W2：「物理 socket 恒为 1，逻辑订阅 20 条」。这里读 `/health.mux`：
 *  - `sockets === 1`（没有第二条连接）；
 *  - `logical` 至少是两位数（每张卡一条 dataset 订阅，卡数随页面版本浮动，不写死 20）；
 *  - `framesOut` 在涨（不是只有订阅没有推送）；
 */

import { expect, test } from '@playwright/test';
import { openMarket } from '../../../support/market.ts';
import { passStartupGates } from '../../../support/watchlist.ts';
import { appUrl, dismissOnboarding, traceSockets, openPanel } from './helpers.ts';

interface MuxHealth {
  readonly mux?: { readonly sockets?: number; readonly logical?: number; readonly framesOut?: number };
}

async function health(page: import('@playwright/test').Page): Promise<MuxHealth['mux']> {
  return page.evaluate(async () => {
    const response = await fetch('/dsh-invest/health');
    if (!response.ok) return undefined;
    return (await response.json() as { mux?: { sockets?: number; logical?: number; framesOut?: number } }).mux;
  });
}

test.describe('US-MUX-9 行情页收进一条 socket', () => {
  test('20 张卡：物理 socket 1 条、逻辑订阅两位数、帧在进、没有旧通道', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const sockets = traceSockets(page);
    await openPanel(page);
    await openMarket(page);

    /*
     * 判据：**每张卡至少一条订阅**。卡数随页面版本浮动，所以不写死 20；
     * 而「logical ≥ 卡数」才是「20 张卡收进一条连接」这句话的真正内容。
     */
    const cards = await page.locator('.dsh-invest-market-card').count().catch(() => 0);
    const witness = cards > 0 ? cards : 10;
    await expect.poll(async () => (await health(page))?.logical ?? 0, { timeout: 60_000 })
      .toBeGreaterThanOrEqual(witness);
    const before = await health(page);
    expect(before?.sockets).toBe(1);
    const framesBefore = before?.framesOut ?? 0;

    // 推送真的在流：`framesOut` 继续涨（不是订阅之后一片安静）。
    await expect.poll(async () => (await health(page))?.framesOut ?? 0, { timeout: 60_000 })
      .toBeGreaterThan(framesBefore);

    // 没有第二条连接、也没有回退到旧通道。
    expect((await health(page))?.sockets).toBe(1);
    expect(sockets.all.filter((one) => !one.closed && one.url.includes('/dsh-invest'))).toHaveLength(1);

    await testInfo.attach('market-mux', {
      body: JSON.stringify({ before: await health(page) }, null, 2),
      contentType: 'application/json',
    });
  });
});
