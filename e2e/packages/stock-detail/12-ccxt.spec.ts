/**
 * US-CCXT：长尾加密交易所的盘口 tab。
 *
 * 默认 e2e 的 ccxt 是 `e2e/fixtures/mock-ccxt.mjs`（`scripts/e2e.mjs` 注入），
 * 所以这条故事走的是**真实 provider 链**：页面 → mux `orderbook` 通道 →
 * `ccxt.gate` 的 `watchOrderBook`（mock），不碰公网、不需要 Key。
 *
 * 标的不走导入:直接 PATCH 当前图表的 symbol(与 stock-detail 的其它故事同一套
 * seed),因为 e2e/integrations/dsh-invest-provider-ccxt 的导入夹具用旧 origin 形状,不属于本故事要验证的东西。
 *
 * 断言不绑真实价格：mock 的 BTC 基准价是 60000，五档按 0.1% 阶梯生成；
 * 这里只钉「盘口来自 gate、档位出现」，以及换 tab 后的内容。
 */

import { expect, test, type Page } from '@playwright/test';
import { dismissStartupGates, openChartTabs } from '../../support/chart.ts';
import { clickTab, openDetail, shot } from '../../support/detail.ts';

/** 把当前图表切到 GATE:BTC/USDT；API 不可用时抛，不静默跳过。 */
async function seedGateSymbol(page: Page): Promise<void> {
  await openChartTabs(page);
  // chart.json 的 symbol 是异步恢复的；等它落定再 PATCH，避免和恢复竞态。
  await page.waitForTimeout(3_000);
  const seeded = await page.evaluate(async (target: string) => {
    const list = await (await fetch('/dsh-invest/charts')).json() as {
      active?: string | null;
      charts?: Array<{ slug: string }>;
    };
    const slug = list.active ?? list.charts?.[0]?.slug;
    if (slug === undefined || slug === null) return false;
    const doc = await (await fetch(`/dsh-invest/charts/${encodeURIComponent(slug)}`)).json() as { revision?: number };
    if (typeof doc.revision !== 'number') return false;
    const response = await fetch(`/dsh-invest/charts/${encodeURIComponent(slug)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patch: { symbol: target }, baseRevision: doc.revision }),
    });
    return response.ok;
  }, 'GATE:BTC/USDT');
  expect(seeded).toBe(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await dismissStartupGates(page);
  await openChartTabs(page);
  await expect(page.locator('.vela-widget-symbol').first()).toContainText('BTC/USDT', { timeout: 20_000 });
}

test.describe('US 标的详情 · CCXT 长尾盘口', () => {
  test('GATE:BTC/USDT 的盘口由 mock ccxt 提供', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await openChartTabs(page);

    /*
     * ccxt 的发现是异步的：104 个交易所构造完之前 `ccxt.gate` 还没注册，
     * 订阅 orderbook 会直接 not-covered 且不会自动重试。等源注册表里出现它。
     */
    await page.waitForFunction(async () => {
      try {
        const body = await (await fetch('/dsh-invest/sources')).json() as { sources?: Array<{ id?: string }> };
        return (body.sources ?? []).some((source) => source.id === 'ccxt.gate' || source.id === 'gate');
      } catch {
        return false;
      }
    }, undefined, { timeout: 60_000 });

    await seedGateSymbol(page);

    const panel = await openDetail(page);
    await expect(panel).toHaveAttribute('data-venue', 'gate');
    await expect(panel).toHaveAttribute('data-ticker', 'BTC/USDT');

    // 只验证本 provider 的 section：`news` / `profile` 没有 provider，不归这条故事。
    await clickTab(page, 'depth');
    await expect(page.locator('[data-testid="stock-detail-depth"]')).toBeVisible({ timeout: 20_000 });
    // mock 的 BTC 基准价 60000 → 买一 59940.00 / 卖一 60060.00（0.1% 阶梯）。
    await expect(page.locator('[data-testid="stock-detail-bid-1"]')).toContainText('59940.00');
    await expect(page.locator('[data-testid="stock-detail-ask-1"]')).toContainText('60060.00');
    await expect(page.locator('[data-testid="stock-detail-depth-time"]')).not.toHaveText('—');

    await shot(page, testInfo, 's14-ccxt-depth');
  });
});
