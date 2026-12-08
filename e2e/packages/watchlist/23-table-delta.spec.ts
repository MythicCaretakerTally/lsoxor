/**
 * 用户故事 23：表格单元格缓存与增量帧。
 *
 * 文档/持仓/行情缓存先画整张表；行情订阅只回 ack 时不发 HTTP，也不空白。
 * 首帧之后推行情增量与组合增量，表格逐格/逐行更新。
 */

import { realpathSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import { workspaceDir } from '../../support/env.ts';
import { openWatchlist, seedWatchlist } from '../../support/watchlist.ts';

const CACHED_PORTFOLIOS = [
  {
    id: 'acct:cached',
    label: 'Cached · Main',
    scope: { kind: 'account', accountId: 'cached' },
    asOf: 1,
    marketType: 'spot',
    positions: [
      {
        venue: 'binance',
        ticker: 'BTCUSDT',
        qty: 0.1,
        avgPrice: 60_000,
        markPrice: 65_000,
        notional: 6_500,
        unrealizedPnl: 500,
        weight: 1,
      },
    ],
  },
];

/** mux 帧的形状：持仓带嵌套 instrument（与 cache 的扁平形状不同）。 */
const WIRE_PORTFOLIOS = [
  {
    id: 'acct:cached',
    label: 'Cached · Main',
    scope: { kind: 'account', accountId: 'cached' },
    asOf: 1,
    positions: [
      {
        instrument: { venue: 'binance', market: 'spot', ticker: 'BTCUSDT' },
        qty: 0.1,
        avgPrice: 60_000,
        markPrice: 65_000,
        notional: 6_500,
        unrealizedPnl: 500,
        weight: 1,
      },
    ],
    exposure: { net: 6_500, gross: 6_500 },
    realizedPnl: 0,
    unrealizedPnl: 500,
  },
];

const CACHED_QUOTE = {
  // 持仓行继承组合的 marketType（spot），键要带市场段才对得上。
  key: 'binance\u0000spot\u0000BTCUSDT',
  venue: 'binance',
  ticker: 'BTCUSDT',
  name: 'BTC / USDT',
  code: 'BTCUSDT',
  market: 'spot',
  price: 123.45,
  prevClose: 120,
  pct: 2.88,
  chg: 3.45,
  providerId: 'binance',
  asOf: Date.now(),
  fetchedAt: Date.now(),
  stale: false,
  spark: [120, 121, 122, 123],
};

/** 只替 portfolios / quotes 两条订阅；其余 mux 帧原样转发。 */
async function mockStreams(page: Page) {
  const portfolios = new Set<string>();
  const quotes = new Set<string>();
  const quoteKeys: Array<Record<string, unknown>> = [];
  let pushPortfolios: (payload: unknown) => void = () => {};
  let pushQuotes: (payload: unknown) => void = () => {};
  await page.routeWebSocket(/\/dsh-invest\/mux(?:\?|$)/, (ws) => {
    const server = ws.connectToServer();
    let seq = 0;
    const send = (ids: Set<string>, payload: unknown): void => {
      for (const id of ids) {
        seq += 1;
        ws.send(JSON.stringify({ ch: 'frame', id, seq, payload, asOf: Date.now() }));
      }
    };
    pushPortfolios = (payload) => send(portfolios, payload);
    pushQuotes = (payload) => send(quotes, payload);
    ws.onMessage((message) => {
      const text = typeof message === 'string' ? message : message.toString();
      let decoded: { ch?: string; id?: unknown; kind?: string; key?: Record<string, unknown> } | undefined;
      try {
        decoded = JSON.parse(text) as typeof decoded;
      } catch {
        server.send(message);
        return;
      }
      const id = typeof decoded?.id === 'string' ? decoded.id : undefined;
      if (decoded?.ch === 'sub' && decoded.kind === 'portfolios' && id !== undefined) {
        if (!portfolios.has(id)) {
          portfolios.add(id);
          ws.send(JSON.stringify({ ch: 'ack', id, mode: 'stream' }));
        }
        return;
      }
      if (decoded?.ch === 'sub' && decoded.kind === 'quotes' && id !== undefined) {
        if (!quotes.has(id)) {
          quotes.add(id);
          if (decoded.key !== undefined) quoteKeys.push(decoded.key);
          ws.send(JSON.stringify({ ch: 'ack', id, mode: 'stream' }));
        }
        return;
      }
      if (decoded?.ch === 'unsub' && id !== undefined) {
        if (portfolios.delete(id) || quotes.delete(id)) return;
      }
      server.send(message);
    });
    server.onMessage((message) => { ws.send(message); });
  });
  return {
    pushPortfolios: (payload: unknown) => pushPortfolios(payload),
    pushQuotes: (payload: unknown) => pushQuotes(payload),
    quoteSubscribes: () => quotes.size,
    quoteKeys,
  };
}

test.describe('US-23 表格增量与单元格缓存', () => {
  test('缓存先画价格单元格，行情/组合增量逐格更新', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const mock = await mockStreams(page);
    // 可见列带 spark 时 store 会补一次 HTTP 快照；它打到真宿主会把缓存价覆盖掉。
    // 这条故事要证明「只有缓存也能先画」，让那次快照返回空。
    await page.route('**/watchlist/quotes*', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, quotes: [] }) });
    });

    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-core', name: '核心', parentId: null, order: 0 }],
      items: [{ id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 }],
    });
    // 页面已加载、表面尚未挂载:先把上次的持仓与行情单元格写进 localStorage。
    // 宿主把工作区规范化到 realpath（macOS 上 /var → /private/var）；缓存键必须同一条。
    const key = `workspace:${realpathSync(workspaceDir())}`;
    await page.evaluate(({ key, portfolios, quote }) => {
      localStorage.setItem(`dsh-invest-watchlist:positions:v2:${key}`, JSON.stringify({
        portfolios,
        updatedAt: Date.now(),
      }));
      localStorage.setItem(`dsh-invest:watchlist:quotes:v2:${key}`, JSON.stringify({
        quotes: [quote],
        at: Date.now(),
      }));
    }, { key, portfolios: CACHED_PORTFOLIOS, quote: CACHED_QUOTE });
    // 表面可能在页面加载时就建好了；重载一次保证它从这份缓存起步。
    await page.reload({ waitUntil: 'domcontentloaded' });

    const panel = await openWatchlist(page);
    const positionsTab = panel.getByTestId('group-tab-positions');
    await positionsTab.click();
    await expect(positionsTab).toHaveAttribute('aria-selected', 'true');
    const body = panel.locator('tbody');
    await expect(body).toContainText('Cached · Main', { timeout: 10_000 });
    // 行情订阅只回了 ack:价格来自 localStorage 的单元格缓存。
    await expect(body).toContainText('123.45', { timeout: 10_000 });
    await expect.poll(() => mock.quoteSubscribes()).toBeGreaterThan(0);
    expect(mock.quoteKeys.some((entry) => entry['delta'] === true)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('us23-cached-cells.png'), fullPage: true });

    // 首帧完整，再推增量：价格逐格更新，不刷新页面。
    mock.pushQuotes({ quotes: [{ ...CACHED_QUOTE, price: 234.56, asOf: Date.now() }], seq: 0 });
    await expect(body).toContainText('234.56', { timeout: 20_000 });
    mock.pushQuotes({ delta: { upsert: [{ ...CACHED_QUOTE, price: 345.67, asOf: Date.now() }] }, base: 0, seq: 1 });
    await expect(body).toContainText('345.67', { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('us23-delta-cells.png'), fullPage: true });

    // 组合增量：同一组合改名并加一行，表格按行更新。
    mock.pushPortfolios({ portfolios: WIRE_PORTFOLIOS, failures: [], seq: 0 });
    await expect(body).toContainText('Cached · Main');
    mock.pushPortfolios({
      delta: {
        upsert: [{
          ...WIRE_PORTFOLIOS[0],
          label: 'Live · Main',
          positions: [
            ...WIRE_PORTFOLIOS[0]!.positions,
            {
              instrument: { venue: 'binance', market: 'spot', ticker: 'ETH/USDT' },
              qty: 1,
              avgPrice: 3_000,
              markPrice: 3_100,
              notional: 3_100,
              unrealizedPnl: 100,
              weight: 0.3,
            },
          ],
        }],
        remove: [],
      },
      failures: [],
      base: 0,
      seq: 1,
    });
    await expect(body).toContainText('Live · Main', { timeout: 20_000 });
    await expect(body).toContainText('ETH', { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('us23-delta-rows.png'), fullPage: true });
  });
});
