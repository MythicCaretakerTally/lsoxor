// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：从图表顶栏的 symbol 搜索里选中一个 Polymarket 多 outcome 事件。
 *
 * 轨迹：打开图表 → 点顶栏 symbol → 搜 Presidential → 点事件行 → 在右侧候选里点
 * 一个 outcome → 图表切到 POLYMARKET，outcomes 面板 / 图内 legend / 叠加出现。
 *
 * 目录与行情用固定的 8 个候选，避免公共 Gamma 目录变化让这条故事时好时坏；
 * 真实页面、真实 Vela、真实宿主路由都还在。
 */
import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

const eventId = 'evt-dem-2028';
const eventTitle = 'Democratic Presidential Nominee 2028';
const candidates = [
  { id: '559652', name: 'Gavin Newsom', question: 'Will Gavin Newsom win the 2028 Democratic presidential nomination?', price: 0.12 },
  { id: '559653', name: 'Alexandria Ocasio-Cortez', question: 'Will Alexandria Ocasio-Cortez win the 2028 Democratic presidential nomination?', price: 0.17 },
  { id: '559654', name: 'Pete Buttigieg', question: 'Will Pete Buttigieg win the 2028 Democratic presidential nomination?', price: 0.06 },
  { id: '559655', name: 'Josh Shapiro', question: 'Will Josh Shapiro win the 2028 Democratic presidential nomination?', price: 0.06 },
  { id: '559656', name: 'Wes Moore', question: 'Will Wes Moore win the 2028 Democratic presidential nomination?', price: 0.02 },
  { id: '559657', name: 'Kamala Harris', question: 'Will Kamala Harris win the 2028 Democratic presidential nomination?', price: 0.04 },
  { id: '559658', name: 'Gretchen Whitmer', question: 'Will Gretchen Whitmer win the 2028 Democratic presidential nomination?', price: 0.007 },
  { id: '559659', name: 'Andy Beshear', question: 'Will Andy Beshear win the 2028 Democratic presidential nomination?', price: 0.01 },
];

const rows = candidates.map((candidate) => ({
  venue: 'polymarket',
  market: 'prediction',
  ticker: candidate.id,
  description: `${candidate.question} · Yes`,
  name: candidate.question,
  type: 'prediction',
  price: candidate.price,
  eventId,
  eventTitle,
  outcomeIndex: 0,
}));

const barsOf = (ticker: string): Array<{ time: number; open: number; high: number; low: number; close: number }> => {
  const base = candidates.find((candidate) => candidate.id === ticker)?.price ?? 0.05;
  const start = Date.now() - 200 * 3_600_000;
  return Array.from({ length: 200 }, (_, index) => {
    const wave = Math.sin(index / 14) * 0.01;
    const value = Math.max(0.001, Math.min(0.999, base + wave));
    return { time: start + index * 3_600_000, open: value, high: value, low: value, close: value };
  });
};

test.describe('US-15 预测市场 Symbol Search', () => {
  test('搜索事件并选 outcome 后图表切到 Polymarket', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1920, height: 1080 });

    await page.route('**/dsh-invest/catalog/status*', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ index: { available: true, rows: rows.length }, warming: undefined }),
    }));
    await page.route('**/dsh-invest/catalog/warm*', (route) => route.fulfill({
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ warming: { running: false, total: 0, done: 0, failed: 0, pending: 0, active: 0 } }),
    }));
    await page.route('**/dsh-invest/catalog/search*', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, q: 'Presidential', rows, total: rows.length, limit: 500 }),
    }));
    await page.route('**/dsh-invest/catalog/event*', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, rows }),
    }));
    await page.route('**/dsh-invest/detail/polymarket/*/profile*', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        section: 'profile',
        source: { id: 'polymarket:profile', label: { zh: 'Polymarket', en: 'Polymarket' } },
        asOf: Date.now(),
        fetchedAt: Date.now(),
        data: {
          title: eventTitle,
          sections: [],
          prediction: { endDate: Date.now() + 12 * 86_400_000, closed: false },
        },
      }),
    }));
    await page.route('**/dsh-invest/data/polymarket/symbol*', (route) => {
      const ticker = new URL(route.request().url()).searchParams.get('ticker') ?? '559652';
      const candidate = candidates.find((one) => one.id === ticker) ?? candidates[0]!;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ticker: candidate.id,
          description: `${candidate.question} · Yes`,
          type: 'prediction',
          price: candidate.price,
          eventId,
          eventTitle,
          outcomeIndex: 0,
          clock: { timezone: 'Etc/UTC' },
        }),
      });
    });
    await page.route('**/dsh-invest/router/history*', (route) => {
      const instrument = decodeURIComponent(new URL(route.request().url()).searchParams.get('instrument') ?? '');
      const ticker = instrument.split(':').pop() ?? '559652';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, asOf: Date.now(), data: { bars: barsOf(ticker), venue: 'polymarket' } }),
      });
    });

    await openChartTabs(page);
    await page.waitForTimeout(4_000);

    const predictionToggle = page.locator('button.vela-widget-panel-dsh-invest--prediction');
    const symbolButton = page.locator('.vela-widget-symbol').first();
    await expect(symbolButton).toBeVisible({ timeout: 20_000 });
    await symbolButton.click();

    const dialog = page.getByTestId('batch-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    const predictionTab = dialog.getByRole('button', { name: /Predict/i }).first();
    if (await predictionTab.count()) await predictionTab.click();
    const input = dialog.getByTestId('batch-input');
    await input.fill('Presidential');
    await page.waitForTimeout(600);

    const eventRow = dialog.locator('.dsh-invest-watchlist-add-row').filter({ hasText: /Democratic Presidential/i }).first();
    await expect(eventRow).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('01-search.png'), fullPage: true });
    await eventRow.click();

    const candidate = dialog.locator('.dsh-invest-watchlist-add-venue').filter({ hasText: /Gavin Newsom/i }).first();
    await expect(candidate).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('02-event.png'), fullPage: true });
    await candidate.click();

    await expect(page.locator('.dsh-invest-chart-root[data-chart-state="ready"]')).toHaveCount(1, { timeout: 60_000 });
    const panel = page.getByTestId('prediction-panel');
    await expect(panel).toBeVisible({ timeout: 45_000 });
    await expect(predictionToggle).toHaveCount(1);
    await expect(panel.getByTestId('prediction-question')).toHaveText(eventTitle, { timeout: 30_000 });
    await expect(panel.getByTestId('prediction-resolution')).toContainText(/resolves in|天后结算/, { timeout: 30_000 });
    const legend = page.getByTestId('prediction-legend');
    await expect(legend).toBeVisible({ timeout: 30_000 });
    await expect(legend.locator('[data-ticker]')).toHaveCount(8);
    await expect(panel.getByTestId('prediction-outcome')).toHaveCount(8);
    await expect(panel.getByTestId('prediction-overlay-toggle')).toBeChecked();

    // 图内 legend 的叠加开关：关掉后 aria-pressed 跟着变，再打开。
    const legendToggle = page.getByTestId('prediction-legend-overlay');
    await expect(legendToggle).toHaveAttribute('aria-pressed', 'true');
    await legendToggle.click();
    await expect(legendToggle).toHaveAttribute('aria-pressed', 'false');
    await page.screenshot({ path: testInfo.outputPath('03-overlay-off.png'), fullPage: true });
    await legendToggle.click();
    await expect(legendToggle).toHaveAttribute('aria-pressed', 'true');

    await page.waitForTimeout(2_000);
    await page.mouse.move(20, 20);
    await page.screenshot({ path: testInfo.outputPath('04-polymarket.png'), fullPage: true });
  });
});
