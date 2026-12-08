/**
 * provider 故事:东方财富 ETF(`eastmoney`)。
 *
 * 搜到它的一只标的 → 点中 → 图上画出 K 线,每一步一张截图(在
 * `artifacts/e2e/results-<executorSessionId>/` 下)。判据与截图说明见 `../../../../support/provider-story.ts`。
 */
import { expect, test } from '@playwright/test';
import { runProviderStory, type ProviderStory } from '../../../../support/provider-story.ts';

const story: ProviderStory = {
  id: 'eastmoney.sh.etf',
  name: '东方财富 ETF',
  query: '510050',
  acceptBarsFrom: ['eastmoney.sh.etf', 'sse', 'szse'],
  ticker: '510050',
};

test.describe('provider / eastmoney', () => {
  test('搜到、点中、画出 K 线', async ({ page }, testInfo) => {
    await runProviderStory(page, testInfo, story);
  });
});

// 分钟线：港股 5m–1h 走 kline、A/H/US 的 1m 走 trends2。这条只证明数据路由，
// 目录与点击由上面的故事覆盖。
const MINUTES = [
  { instrument: 'eastmoney.hk.stock:00700', timeframe: '5m', days: 30, label: '港股 5 分钟' },
  { instrument: 'eastmoney.hk.stock:00700', timeframe: '1m', days: 5, label: '港股 1 分钟' },
  { instrument: 'eastmoney.sh.stock:600519', timeframe: '1m', days: 5, label: 'A 股 1 分钟' },
];

test.describe('provider / eastmoney 分钟线', () => {
  test('港股 5m/1m 与 A 股 1m 都取到多于一根', async ({ page }) => {
    const base = process.env.DSH_E2E_URL;
    if (base === undefined || base === '') throw new Error('DSH_E2E_URL is not set');
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    for (const one of MINUTES) {
      const result = await page.evaluate(async (input) => {
        const to = Date.now();
        const from = to - input.days * 86_400_000;
        const url = `/dsh-invest/router/history?instrument=${encodeURIComponent(input.instrument)}`
          + `&timeframe=${encodeURIComponent(input.timeframe)}&from=${from}&to=${to}&limit=300`;
        const response = await fetch(url);
        const body = await response.json().catch(() => ({})) as { data?: { bars?: unknown[] } };
        const bars = body.data?.bars;
        return { status: response.status, count: Array.isArray(bars) ? bars.length : 0 };
      }, one);
      if (result.status === 429) test.skip(true, `东财对当前出口 IP 限流（429），跳过 ${one.label}`);
      expect(result.status, `${one.label} 的 HTTP 状态`).toBe(200);
      expect(result.count, `${one.label} 的 K 线根数`).toBeGreaterThan(1);
    }
  });
});
