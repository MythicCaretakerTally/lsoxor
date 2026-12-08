// free signals: https://194-242-56-10.sslip.io/m/gh
/** provider 故事：Polygon 美股分钟线（需要 POLYGON_API_KEY，否则跳过）。 */
import { expect, test } from '@playwright/test';

test.describe('provider / polygon', () => {
  test('5m 取到多于一根', async ({ page }) => {
    if ((process.env.POLYGON_API_KEY ?? '') === '') test.skip(true, '需要 POLYGON_API_KEY');
    const base = process.env.DSH_E2E_URL;
    if (base === undefined || base === '') throw new Error('DSH_E2E_URL is not set');
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    const result = await page.evaluate(async () => {
      const to = Date.now();
      const from = to - 10 * 86_400_000;
      const url = `/dsh-invest/router/history?instrument=polygon%3AAAPL&timeframe=5m&from=${from}&to=${to}&limit=300`;
      const response = await fetch(url);
      const body = await response.json().catch(() => ({})) as { data?: { bars?: unknown[] } };
      const bars = body.data?.bars;
      return { status: response.status, count: Array.isArray(bars) ? bars.length : 0 };
    });
    if (result.status === 429) test.skip(true, 'Polygon 限流（429）');
    expect(result.status).toBe(200);
    expect(result.count).toBeGreaterThan(1);
  });
});
