// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * US-13：Binance 加密盘口。
 *
 * 图表默认标的就是 `BINANCE:BTCUSDT`；这里仍显式对齐一次，避免整目录 e2e 跑到
 * 这条时前一条故事把图切到了别的票。资讯/简况用固定信封注入；盘口走真实
 * provider（WS 或 REST 回退），不再走已退场的 HTTP detail depth。
 * 「简况」保持空态 —— 加密没有公司 F10，provider 不实现 profile。
 */
import { expect, test, type Page } from '@playwright/test';
import { dismissStartupGates, openChartTabs } from '../../support/chart.ts';
import { clickTab, envelope, mockDetail, openDetail, shot } from '../../support/detail.ts';

const AS_OF = Date.UTC(2026, 10, 6, 0, 0, 0);

/** 把当前图切到 BINANCE:BTCUSDT（chart API 优先，失败就明确失败，不静默跳过）。 */
async function seedBinanceSymbol(page: Page): Promise<void> {
  await openChartTabs(page);
  await page.waitForTimeout(3_000);
  const current = (await page.locator('.vela-widget-symbol').first().textContent().catch(() => '') ?? '').replace(/\s+/g, '');
  if (current.includes('BTC/USDT') || current.includes('BTCUSDT')) return;

  const seeded = await page.evaluate(async (target: string) => {
    try {
      const list = await (await fetch('/dsh-invest/charts')).json() as {
        active?: string | null;
        charts?: Array<{ slug: string }>;
      };
      const slug = list.active ?? list.charts?.[0]?.slug;
      if (slug === undefined || slug === null) return false;
      const doc = await (await fetch(`/dsh-invest/charts/${encodeURIComponent(slug)}`)).json() as {
        revision?: number;
      };
      if (typeof doc.revision !== 'number') return false;
      const response = await fetch(`/dsh-invest/charts/${encodeURIComponent(slug)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ patch: { symbol: target }, baseRevision: doc.revision }),
      });
      return response.ok;
    } catch {
      return false;
    }
  }, 'BINANCE:BTCUSDT');

  if (!seeded) throw new Error('无法把图表标的切到 BINANCE:BTCUSDT');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await dismissStartupGates(page);
  await openChartTabs(page);
  await expect(page.locator('.vela-widget-symbol')).toContainText(/BTC\s*\/?\s*USDT/, { timeout: 20_000 });
}

test.describe('US 标的详情 · Binance 加密盘口', () => {
  test('BTCUSDT 盘口 ready；provider 不可用时简况是空态', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await mockDetail(page, 'news', envelope('news', { items: [] }), 200);
    await mockDetail(page, 'profile', {
      ok: false,
      code: 'not-covered',
      message: '加密没有公司简况。',
      retryable: false,
    }, 404);
    // 盘口不注入固定信封：这一条走真实 provider（WS 或 3s REST 回退），
    // 否则宿主推送会覆盖 page.route 的 mock。
    await seedBinanceSymbol(page);
    const panel = await openDetail(page);
    await expect(panel).toHaveAttribute('data-venue', 'binance');
    await expect(panel).toHaveAttribute('data-ticker', 'BTC/USDT');

    await clickTab(page, 'depth');
    await expect(page.locator('[data-testid="stock-detail-depth"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="stock-detail-ask-1"]')).toContainText('.');
    await expect(page.locator('[data-testid="stock-detail-bid-1"]')).toContainText('.');
    // 盘口只画档位；报价摘要在 header，不在 tab 里重复。
    await expect(page.locator('[data-testid="stock-detail-best-bid"]')).toBeVisible();
    await expect(page.locator('[data-testid="stock-detail-best-ask"]')).toBeVisible();
    await expect(page.locator('[data-testid="stock-detail-last"]')).toHaveCount(0);
    // 逐笔是盘口 tab 的右栏；有成交就该看得见（静市时允许空，但不该是「不提供」）。
    await expect(page.locator('[data-testid="stock-detail-trades"]')).toBeVisible();
    await expect(page.locator('[data-testid="stock-detail-trade"]').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="stock-detail-depth-time"]')).toContainText('2026');
    await shot(page, testInfo, 's13-binance-depth');

    // provider 不可用时空态是正确答案，e2e 不为了好看补一个假简况。
    await clickTab(page, 'profile');
    await expect(page.locator('[data-testid="stock-detail-empty"]')).toBeVisible({ timeout: 20_000 });
    await shot(page, testInfo, 's13-binance-profile-empty');
  });

  test('BTCUSDT 币种资料与 Binance 公告', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await mockDetail(page, 'news', envelope('news', {
      items: [{
        id: 'btc-1',
        title: 'Binance Will List Bitcoin (BTC)',
        summary: 'New Cryptocurrency Listing',
        source: 'Binance 公告',
        publishedAt: AS_OF,
        url: 'https://www.binance.com/en/support/announcement/detail/btc-1',
      }],
    }, { source: { id: 'binance:market', label: { zh: 'Binance', en: 'Binance' } } }), 200);
    await mockDetail(page, 'profile', envelope('profile', {
      title: 'Bitcoin',
      subtitle: 'BTCUSDT · Binance',
      sections: [
        { id: 'asset-overview', title: '币种概况', kind: 'facts', facts: [
          { label: '币种名称', value: 'Bitcoin' },
          { label: '资产代码', value: 'BTC' },
          { label: '交易状态', value: '交易中' },
        ] },
        { id: 'asset-market', title: '24h 行情', kind: 'facts', facts: [
          { label: '最新价', value: '104000.00' },
          { label: '24h涨跌', value: '0.48%' },
        ] },
      ],
    }, { source: { id: 'binance:market', label: { zh: 'Binance', en: 'Binance' } } }), 200);

    await seedBinanceSymbol(page);
    const panel = await openDetail(page);
    await expect(panel).toHaveAttribute('data-ticker', 'BTC/USDT');

    await clickTab(page, 'news');
    await expect(page.locator('[data-testid="stock-detail-news-item"]')).toContainText('Bitcoin', { timeout: 20_000 });
    await expect(panel).toHaveAttribute('data-source', /binance/i);
    await shot(page, testInfo, 's13-binance-news');

    await clickTab(page, 'profile');
    await expect(page.locator('[data-testid="stock-detail-profile"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-testid="stock-detail-section-asset-overview"]')).toContainText('Bitcoin');
    await shot(page, testInfo, 's13-binance-profile');
  });
});
