// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * US-12：FMP 美股（`fmp:stock`）的简况与资讯在真实面板里出数据（opt-in）。
 *
 * 这条故事走**真实 FMP 端点**：panel → Host `/dsh-invest/detail/fmp/AAPL/profile`
 * → manifest 的 `detail` 切面 → `stable/profile`。所以它需要
 * `FMP_API_KEY`（`scripts/e2e.mjs` 从启动环境传给宿主，Key 不写进 profile /
 * 设置文件）；没有 Key 时整条跳过，不假装通过。
 *
 * 免费订阅的代码覆盖由 FMP 划：`AAPL` 是免费的常用样本。若当天 402/429/网络失败，
 * 按 skip 处理并写明原因 —— 那是上游状态，不是面板回归。
 *
 * 盘口不在这条故事里：本 provider **不提供** `depth`（FMP 的 quote 只有一档
 * bid/ask，不是五档盘口），盘口 tab 对美股显示空态是预期行为。
 *
 * @module e2e/packages/stock-detail/12-fmp
 */

import { expect, test, type Page } from '@playwright/test';
import { dismissStartupGates, openChartTabs } from '../../support/chart.ts';
import { clickTab, openDetail, shot } from '../../support/detail.ts';

test.describe('US 标的详情 · FMP 美股', () => {
  test('真实 AAPL 简况与资讯', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    test.skip(
      (process.env.FMP_API_KEY ?? '') === '',
      '没有 FMP_API_KEY:这条走真实 FMP 端点,没有 Key 就证明不了简况/资讯取得到数',
    );

    await seedFmpSymbol(page, 'AAPL');
    const panel = await openDetail(page);
    await expect(panel).toHaveAttribute('data-venue', 'fmp');
    await expect(panel).toHaveAttribute('data-ticker', 'AAPL');

    // ── 简况 ──────────────────────────────────────────────────────────
    await clickTab(page, 'profile');
    const outcome = page.locator(
      '[data-testid="stock-detail-profile"], [data-testid="stock-detail-error"], [data-testid="stock-detail-empty"]',
    );
    await expect(outcome).toBeVisible({ timeout: 90_000 });
    if (!(await page.locator('[data-testid="stock-detail-profile"]').isVisible().catch(() => false))) {
      const reason = (await outcome.textContent())?.trim() ?? '没有简况内容';
      test.skip(true, `FMP 简况没有 ready(上游失败/订阅不覆盖):${reason.slice(0, 120)}`);
    }
    await expect(panel).toHaveAttribute('data-source', /fmp/i);
    await shot(page, testInfo, 's12-fmp-profile');

    // ── 资讯 ──────────────────────────────────────────────────────────
    await clickTab(page, 'news');
    const newsItem = page.locator('[data-testid="stock-detail-news-item"]').first();
    const newsState = page.locator(
      '[data-testid="stock-detail-news-item"], [data-testid="stock-detail-error"], [data-testid="stock-detail-empty"]',
    );
    await expect(newsState).toBeVisible({ timeout: 90_000 });
    if (!(await newsItem.isVisible().catch(() => false))) {
      const reason = (await newsState.textContent())?.trim() ?? '没有资讯内容';
      test.skip(true, `FMP 资讯没有 ready(上游失败/当天无新闻):${reason.slice(0, 120)}`);
    }
    await expect(newsItem).toBeVisible();
    await shot(page, testInfo, 's12-fmp-news');
  });
});

/** 当前标的的文本（还没恢复时给空串）。 */
async function currentSymbol(page: Page): Promise<string> {
  return (await page.locator('.vela-widget-symbol').first().textContent().catch(() => '')) ?? '';
}

/**
 * 把当前图表标的切成 `FMP:<ticker>`。
 *
 * 优先走 chart API：FMP 免费订阅的目录只有活跃榜，用 symbol picker 搜 `AAPL`
 * 也可以，但会多一次目录请求、还可能因为名录当天没有它而失败。API 失败时才回退
 * 到 picker；两条都不成就让后续断言超时并给出可读失败，而不是伪造数据。
 */
async function seedFmpSymbol(page: Page, ticker: string): Promise<void> {
  await openChartTabs(page);
  // chart.json 的 symbol 是异步恢复的，等它落定再读，避免把默认 BTCUSDT 误判成需要切票。
  await page.waitForTimeout(3_000);
  if ((await currentSymbol(page)).includes(ticker)) return;

  const seeded = await page.evaluate(async (target: string) => {
    try {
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
        body: JSON.stringify({ patch: { symbol: `FMP:${target}` }, baseRevision: doc.revision }),
      });
      return response.ok;
    } catch {
      return false;
    }
  }, ticker);

  if (!seeded) {
    // 回退：真实 symbol picker（需要 FMP 的目录里今天有这只票）。
    const symbolButton = page.locator('.vela-widget-symbol').first();
    await expect(symbolButton).toBeVisible({ timeout: 20_000 });
    await symbolButton.click();
    const input = page.locator('.vela-sp-input');
    await expect(input).toBeVisible({ timeout: 10_000 });
    await input.fill(ticker);
    const row = page.locator(`.vela-sp-row[data-ticker="${ticker}"]`).first();
    await expect(row).toBeVisible({ timeout: 120_000 });
    await row.click();
    await page.waitForTimeout(2_000);
    return;
  }

  await page.reload({ waitUntil: 'domcontentloaded' });
  await dismissStartupGates(page);
  await openChartTabs(page);
  await expect(page.locator('.vela-widget-symbol')).toContainText(ticker, { timeout: 20_000 });
}
