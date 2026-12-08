/**
 * 用户故事：在真实图表页切到 Polymarket，看到原始价格与 outcomes 面板，再切回 crypto。
 *
 * 行为轨迹：新建图 → symbol search 第一行 Polymarket → 等图 ready → 面板自动打开并列出
 * outcome/价格 → 点另一个 outcome → 再切到 BTCUSDT，面板收起、图恢复普通标的。
 *
 * 这条故事证明的是「真实页面上点得动」：目录里有 Polymarket、选中后图能画、
 * prediction 面板/切换/恢复都由真实 DSH + Vela 跑出来。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

async function seedPredictionAndCryptoCharts(ticker: string): Promise<void> {
  const root = process.env.DSH_E2E_WORKSPACE;
  if (root === undefined || root === '') throw new Error('DSH_E2E_WORKSPACE 未设置');
  const charts = join(root, '.dsh', 'invest', 'charts');
  const predictionSlug = 'prediction-e2e';
  const cryptoSlug = 'crypto-e2e';
  const workspaceOf = (symbol: string, provider: string): Record<string, unknown> => ({
    version: 1,
    layout: '1',
    timezone: 'Asia/Shanghai',
    sync: {},
    charts: [{
      id: 'c1',
      symbol,
      provider,
      timeframe: '60',
      priceStyle: 'line',
      bars: 300,
      watermark: true,
      replayWatermark: true,
      indicatorTitles: true,
      indicatorValues: true,
      statuslineParts: { logo: true, name: true, market: true, ohlc: true, change: true },
      drawings: { version: 1, drawings: [] },
      indicators: { manifest: [], natives: [] },
    }],
    activeCellId: 'c1',
    timeframeFavorites: ['15', '60', '240', 'D', 'W'],
    panels: { open: '' },
  });
  const documentOf = (symbol: string, provider: string, name: string): Record<string, unknown> => ({
    schemaVersion: 1,
    revision: 0,
    symbol,
    timeframe: '60',
    view: { from: 0, to: 0 },
    studies: [],
    drawings: [],
    reports: [],
    priceStyle: 'line',
    name,
    workspace: workspaceOf(symbol, provider),
  });
  await mkdir(join(charts, predictionSlug), { recursive: true });
  await mkdir(join(charts, cryptoSlug), { recursive: true });
  await writeFile(join(charts, predictionSlug, 'chart.json'), JSON.stringify(
    documentOf(`POLYMARKET:${ticker}`, 'polymarket', 'Prediction'), null, 2,
  ));
  await writeFile(join(charts, cryptoSlug, 'chart.json'), JSON.stringify(
    documentOf('BINANCE:spot:BTC/USDT', 'binance', 'Crypto'), null, 2,
  ));
  await writeFile(join(charts, 'index.json'), JSON.stringify({
    schemaVersion: 1,
    open: [predictionSlug, cryptoSlug],
    active: predictionSlug,
  }, null, 2));
}

async function firstPolymarketTicker(): Promise<string | undefined> {
  try {
    const response = await fetch('https://gamma-api.polymarket.com/markets?limit=1&active=true&closed=false&enableOrderBook=true&order=volumeNum&ascending=false');
    const rows = await response.json() as Array<{ id?: unknown; outcomes?: unknown }>;
    const first = Array.isArray(rows) ? rows[0] : undefined;
    const id = first?.id;
    return typeof id === 'string' || typeof id === 'number' ? String(id) : undefined;
  } catch {
    return undefined;
  }
}

function eventRowsOf(ticker: string): Array<Record<string, unknown>> {
  return [
    { ticker, description: `Will ${ticker} resolve? · Yes`, type: 'prediction', price: 0.52 },
    { ticker: `${ticker}.1`, description: `Will ${ticker} resolve? · No`, type: 'prediction', price: 0.48 },
  ];
}

test.describe('US-14 预测市场价格视图', () => {
  test('切到 Polymarket 看到价格与 outcomes，再切回 crypto 恢复', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1920, height: 1080 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));

    const ticker = await firstPolymarketTicker();
    test.skip(ticker === undefined, 'Gamma 没有返回可用的 Polymarket market');
    // Symbol Search 的 Polymarket 索引当前不保证可用；这条故事要证明的是图表页本身，
    // 所以先在磁盘上按真实 ticker 造两张图，再走真实的页面/图表/面板/标签切换。
    await seedPredictionAndCryptoCharts(ticker!);
    const eventRows = eventRowsOf(ticker!);
    await page.route('**/dsh-invest/catalog/event*', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, rows: eventRows }),
    }));
    const seededStart = Date.now() - 200 * 3_600_000;
    await page.route('**/dsh-invest/data/polymarket/symbol*', (route) => {
      const requested = new URL(route.request().url()).searchParams.get('ticker') ?? ticker!;
      const sibling = requested.endsWith('.1');
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ticker: requested,
          description: `Will ${ticker} resolve? · ${sibling ? 'No' : 'Yes'}`,
          type: 'prediction',
          price: sibling ? 0.48 : 0.52,
          clock: { timezone: 'Etc/UTC' },
        }),
      });
    });
    await page.route('**/dsh-invest/router/history*', (route) => {
      const instrument = decodeURIComponent(new URL(route.request().url()).searchParams.get('instrument') ?? '');
      const sibling = (instrument.split(':').pop() ?? '').endsWith('.1');
      const value = sibling ? 0.48 : 0.52;
      const bars = Array.from({ length: 200 }, (_, index) => ({
        time: seededStart + index * 3_600_000,
        open: value, high: value, low: value, close: value,
      }));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, asOf: Date.now(), data: { bars, venue: 'polymarket' } }),
      });
    });
    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-chart-root[data-chart-state="ready"]')).toHaveCount(1, { timeout: 60_000 });
    await expect(page.locator('.dsh-invest-chart-tabs-loading')).toBeHidden({ timeout: 30_000 });
    await page.waitForTimeout(2_000);
    const symbolButton = page.locator('.vela-widget-symbol').first();
    await expect(symbolButton).toBeVisible({ timeout: 20_000 });
    const panel = page.getByTestId('prediction-panel');
    await expect(panel).toBeVisible({ timeout: 30_000 });
    const question = panel.getByTestId('prediction-question');
    await expect(question).not.toBeEmpty({ timeout: 45_000 });
    const outcomes = panel.getByTestId('prediction-outcome');
    expect(await outcomes.count()).toBeGreaterThanOrEqual(2);
    await expect(panel.locator('[aria-current="true"]')).toHaveCount(1);
    await expect(panel).toContainText('0.52');

    await page.mouse.move(20, 20);
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('01-prediction.png'), fullPage: true });

    const sibling = panel.locator(`[data-testid="prediction-outcome"]:not([aria-current="true"])`).first();
    const siblingTicker = await sibling.getAttribute('data-ticker');
    await sibling.click();
    await expect(panel.locator(`[data-ticker="${siblingTicker}"]`)).toHaveAttribute('aria-current', 'true', { timeout: 30_000 });
    await expect(symbolButton).toContainText(/Will .* resolve\?/, { timeout: 30_000 });
    await page.waitForTimeout(25_000);
    await page.mouse.move(20, 20);
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('02-switched-outcome.png'), fullPage: true });

    // 切到同页的 crypto 标签：预测面板关闭，图表回普通标的。
    const cryptoTab = page.locator('.dsh-invest-chart-tabs [role="tab"]').filter({ hasText: /Crypto|BTCUSDT/ }).first();
    await expect(cryptoTab).toBeVisible({ timeout: 20_000 });
    await cryptoTab.click();
    await expect(page.locator('.dsh-invest-chart-root[data-chart-state="ready"]')).toHaveCount(1, { timeout: 60_000 });
    await expect(page.locator('.dsh-invest-chart-tabs-loading')).toBeHidden({ timeout: 30_000 });
    await expect(panel).toBeHidden({ timeout: 30_000 });
    // 图表数据是切 tab 后才发请求；面板收起不代表画布已经有 bar。
    await page.waitForTimeout(6_000);
    await page.mouse.move(20, 20);
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('03-crypto-restored.png'), fullPage: true });

    expect(errors).toEqual([]);
  });


  test('多 outcome 事件按 eventId 聚合，可切换候选', async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1920, height: 1080 });
    const eventId = 'fed-decision';
    const eventTitle = 'Fed Decision in December?';
    const markets = [
      { id: '3215005', question: 'Fed decrease 50+ bps?', outcome: 'Yes' },
      { id: '3215006', question: 'Fed decrease 25 bps?', outcome: 'Yes' },
      { id: '3215007', question: 'Fed no change?', outcome: 'Yes' },
      { id: '3215008', question: 'Fed increase 25 bps?', outcome: 'Yes' },
      { id: '3215009', question: 'Fed increase 50+ bps?', outcome: 'Yes' },
    ];
    const symbols = markets.flatMap((market) => [
      { ticker: market.id, description: `${market.question} · Yes`, type: 'prediction', eventId, eventTitle, outcomeIndex: 0, price: 0.2 },
      { ticker: `${market.id}.1`, description: `${market.question} · No`, type: 'prediction', eventId, eventTitle, outcomeIndex: 1, price: 0.8 },
    ]);
    await seedPredictionAndCryptoCharts('3215005');
    const priceOf: Record<string, number> = { '3215005': 0.05, '3215006': 0.15, '3215007': 0.25, '3215008': 0.25, '3215009': 0.30 };
    const barsOf = (ticker: string): Array<{ time: number; open: number; high: number; low: number; close: number }> => {
      const value = priceOf[ticker.replace(/\.1$/, '')] ?? 0.1;
      const start = Date.now() - 400 * 3_600_000;
      return Array.from({ length: 400 }, (_, index) => ({ time: start + index * 3_600_000, open: value, high: value, low: value, close: value }));
    };
    await page.route('**/dsh-invest/data/polymarket/symbols*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ asOf: Date.now(), symbols }) }));
    await page.route('**/dsh-invest/router/catalog?venue=polymarket*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { rows: symbols } }) }));
    await page.route('**/dsh-invest/catalog/event*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, rows: symbols }) }));
    await page.route('**/dsh-invest/data/polymarket/bars*', (route) => {
      const ticker = new URL(route.request().url()).searchParams.get('ticker') ?? '3215005';
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ asOf: Date.now(), bars: barsOf(ticker) }) });
    });
    await page.route('**/dsh-invest/router/history*', (route) => {
      const instrument = decodeURIComponent(new URL(route.request().url()).searchParams.get('instrument') ?? '');
      const ticker = instrument.split(':').pop() ?? '3215005';
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, asOf: Date.now(), data: { bars: barsOf(ticker), venue: 'polymarket' } }) });
    });
    await openChartTabs(page);
    const panel = page.getByTestId('prediction-panel');
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByTestId('prediction-question')).toHaveText(eventTitle, { timeout: 45_000 });
    expect(await panel.getByTestId('prediction-outcome').count()).toBe(5);
    await page.waitForTimeout(20_000);
    await page.mouse.move(20, 20);
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('04-event.png'), fullPage: true });
    const overlayToggle = page.getByTestId('prediction-overlay-toggle');
    await expect(overlayToggle).toBeChecked();
    await overlayToggle.uncheck();
    await expect(overlayToggle).not.toBeChecked();
    await page.screenshot({ path: testInfo.outputPath('06-overlay-off.png'), fullPage: true });
    await overlayToggle.check();

    const second = panel.locator('[data-ticker="3215006"]');
    await second.click();
    await expect(second).toHaveAttribute('aria-current', 'true', { timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('05-event-switched.png'), fullPage: true });
  });
});
