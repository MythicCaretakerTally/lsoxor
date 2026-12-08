/** provider 故事：Alpaca 美股分钟线（需要两个 Key，否则跳过）。 */
import { expect, test } from '@playwright/test';

test.describe('provider / alpaca', () => {
  test('5m 取到多于一根', async ({ page }) => {
    const key = process.env.APCA_API_KEY_ID ?? '';
    const secret = process.env.APCA_API_SECRET_KEY ?? '';
    if (key === '' || secret === '') test.skip(true, '需要 APCA_API_KEY_ID 与 APCA_API_SECRET_KEY');
    const base = process.env.DSH_E2E_URL;
    if (base === undefined || base === '') throw new Error('DSH_E2E_URL is not set');
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    const result = await page.evaluate(async () => {
      const to = Date.now();
      const from = to - 10 * 86_400_000;
      const url = `/dsh-invest/router/history?instrument=alpaca%3AAAPL&timeframe=5m&from=${from}&to=${to}&limit=300`;
      const response = await fetch(url);
      const body = await response.json().catch(() => ({})) as { data?: { bars?: unknown[] } };
      const bars = body.data?.bars;
      return { status: response.status, count: Array.isArray(bars) ? bars.length : 0 };
    });
    if (result.status === 429) test.skip(true, 'Alpaca 限流（429）');
    expect(result.status).toBe(200);
    expect(result.count).toBeGreaterThan(1);
  });
});
