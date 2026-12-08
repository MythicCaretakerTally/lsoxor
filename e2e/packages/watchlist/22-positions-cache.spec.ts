// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 22：持仓页签先画上次缓存，首帧推送回来再覆盖。
 *
 * 冷启动的第一次持仓订阅要等宿主重算组合（扫执行会话 + 交易所快照，实测 1–3 秒）。
 * 页签不该在那段时间里空着 —— 上次成功的一帧已经落在本地缓存里，先画它，
 * 首帧到了就覆盖。这里让 portfolios 订阅只回 ack、不回帧，证明表上的行只可能
 * 来自缓存；再显式推一帧证明覆盖路径。
 */

import { realpathSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { mockPortfolios } from '../asset/helpers.ts';
import { workspaceDir } from '../../support/env.ts';
import { openChart } from '../../support/trading.ts';
import { openWatchlist, seedWatchlist } from '../../support/watchlist.ts';

/** 上次打开时缓存下来的那一帧。 */
const CACHED = [
  {
    id: 'acct:cached',
    scope: { kind: 'account', accountId: 'cached' },
    label: 'Cached · Main',
    asOf: 1_763_700_000_000,
    cash: 1,
    equity: 2,
    positions: [
      { venue: 'binance', market: 'spot', ticker: 'BTCUSDT', qty: 0.1, avgPrice: 60_000, markPrice: 65_000, notional: 6_500, unrealizedPnl: 500, weight: 1 },
    ],
    exposure: { net: 6_500, gross: 6_500 },
    realizedPnl: 0,
    unrealizedPnl: 500,
  },
];

/** 这次订阅真正收到的一帧。 */
const FRESH = {
  portfolios: [
    {
      id: 'acct:live-demo',
      scope: { kind: 'account', accountId: 'live-demo' },
      label: 'Live · Demo',
      asOf: 1_763_800_698_000,
      cash: 4_000,
      equity: 10_000,
      positions: [
        { instrument: { venue: 'binance', market: 'spot', ticker: 'ETHUSDT' }, qty: 1, avgPrice: 3_000, markPrice: 3_100, notional: 3_100, unrealizedPnl: 100, weight: 1 },
      ],
      exposure: { net: 3_100, gross: 3_100 },
      realizedPnl: 0,
      unrealizedPnl: 100,
    },
  ],
  failures: [],
};

test.describe('US-22 持仓页签先画缓存', () => {
  test('首帧未到时先画上次的表格，推送回来再覆盖', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const mock = await mockPortfolios(page, FRESH, { pushOnSubscribe: false });
    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-core', name: '核心', parentId: null, order: 0 }],
      items: [{ id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 }],
    });
    const panel = await openWatchlist(page);
    // 缓存键就是表面拿到的 workspace（宿主会规范化到 realpath，macOS 上 /var → /private/var）。
    const key = `workspace:${realpathSync(workspaceDir())}`;
    // 模拟「上次打开过」:页签挂载后、切到持仓前写入缓存,抢占位时走的就是它。
    await page.evaluate(({ cacheKey, portfolios }) => {
      localStorage.setItem(`dsh-invest-watchlist:positions:v2:${cacheKey}`, JSON.stringify({
        portfolios,
        updatedAt: 1_763_700_000_000,
      }));
    }, { cacheKey: key, portfolios: CACHED });
    const positionsTab = panel.getByTestId('group-tab-positions');
    await positionsTab.click();
    await expect(positionsTab).toHaveAttribute('aria-selected', 'true');

    // 订阅只回了 ack:表上已经有缓存行，而不是「正在读取持仓…」的空态。
    const body = panel.locator('tbody');
    await expect(body).toContainText('Cached · Main', { timeout: 10_000 });
    await expect(body).toContainText('BTC');
    await expect(panel).not.toContainText(/正在读取持仓|Loading positions/);
    await page.screenshot({ path: testInfo.outputPath('us22-positions-cached.png'), fullPage: true });

    // 首帧到达后覆盖缓存，不需要刷新页面。订阅是挂载后的异步动作，先等它真的连上。
    await expect.poll(() => mock.subscribes(), { timeout: 20_000 }).toBeGreaterThan(0);
    mock.push();
    await expect(body).toContainText('Live · Demo', { timeout: 20_000 });
    await expect(body).toContainText('ETH');
    await expect(body).not.toContainText('Cached · Main');
    await page.screenshot({ path: testInfo.outputPath('us22-positions-fresh.png'), fullPage: true });
  });
});
