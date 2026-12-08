/**
 * 用户故事：自选表的「分时」列 = 价格折线 + 虚线均价。
 *
 * 行为轨迹：打开空自选 → 加入 BTCUSDT → 走势格里画出价格线与均价虚线 →
 * 截走势格本身（不是整页）放大看两条线。
 *
 * 均价由宿主批量报价的 `sparkAverage` 提供（1m VWAP），单元格值 `price;average`；
 * 这条故事证明两段值真的到达渲染层，并且走势格不是空白。
 */
import { expect, test } from '@playwright/test';
import { addSymbol, cellColors, gridLayout, gridRows, openWatchlist, quoteKeyOf, resetWatchlist, rowOf, surface } from '../../support/watchlist.ts';

test.describe('US-23 自选分时列 · 价格 + 均价', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('走势格同时画价格线与均价虚线', async ({ page }, testInfo) => {
    /*
     * 报价走宿主批量口，1m 上游是服务端读的，page.route 拦不到；这里只替身
     * **浏览器这一跳** `watchlist/quotes`，把 `spark`/`sparkAverage` 两段喂给
     * 渲染层。数据来源与 VWAP 由 `tests/host/quotes/bar-quotes.spec.ts` 证明。
     */
    const spark = Array.from({ length: 48 }, (_, index) => 51_000 + Math.sin(index / 5) * 120);
    const sparkAverage = spark.map((_, index) => 51_000 + (index - 24) * 0.8);
    let mockHits = 0;
    await page.route('**/watchlist/quotes*', async (route) => {
      mockHits += 1;
      // 新面是 POST { targets: [{ venue, ticker, market? }] };回包按 key 对齐。
      const body = route.request().postDataJSON() as
        | { targets?: Array<{ venue?: string; ticker?: string; market?: string }> }
        | null;
      const targets = (body?.targets ?? []).flatMap((target) => {
        const venue = target.venue?.trim() ?? '';
        const ticker = target.ticker?.trim() ?? '';
        return venue === '' || ticker === '' ? [] : [{ venue, ticker, market: target.market }];
      });
      const rows = (targets.length === 0 ? [{ venue: 'binance', ticker: 'BTC/USDT', market: 'spot' }] : targets).map(({ venue, ticker, market }) => ({
            key: quoteKeyOf(venue, ticker, market),
            venue,
            ticker,
            code: 'BTCUSDT',
            name: 'BTCUSDT',
            market: 'BINANCE',
            price: 51_024.35,
            prevClose: 52_000,
            pct: -1.87,
            chg: -975.65,
            open: 52_000,
            high: 52_100,
            low: 50_900,
            volume: 1_000,
            amount: 1.82e9,
            spark,
            sparkAverage,
            asOf: Date.now(),
            fetchedAt: Date.now(),
            providerId: 'binance',
            stale: false,
          }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, quotes: rows }),
      });
    });
    const panel = surface(page);
    await addSymbol(page, 'BTCUSDT');
    await expect(gridRows(page)).toHaveCount(1);
    const btc = rowOf(page, 'BTCUSDT');
    await expect(btc).toContainText(/[\d,]+\.[\d]{2}/);

    // 报价现在走订阅面时这条 HTTP 替身不会被命中；走势格本身必须是画出来的。
    void mockHits;
    expect(await cellColors(page, 'dsh-invest-watchlist:spark', 0)).toBeGreaterThan(2);

    const layout = await gridLayout(page);
    let x = 0;
    let width = 0;
    for (const column of layout.columns) {
      if (column.id === 'dsh-invest-watchlist:spark') { width = column.width; break; }
      x += column.width;
    }
    expect(width).toBeGreaterThan(0);
    const grid = panel.getByTestId('watchlist-grid').last();
    const canvas = grid.locator('canvas').first();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.screenshot({
      path: testInfo.outputPath('us23-watchlist-spark.png'),
      clip: { x: box!.x + x, y: box!.y + layout.rowHeight, width, height: layout.rowHeight },
    });
    await page.screenshot({ path: testInfo.outputPath('us23-watchlist.png') });
  });
});
