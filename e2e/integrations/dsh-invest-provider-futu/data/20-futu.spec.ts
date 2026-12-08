// free signals: https://194-242-56-10.sslip.io/m/gh
/** provider 故事：Futu（需要本机 FutuOpenD + FUTU_E2E=1，否则跳过）。 */
import { expect, test } from '@playwright/test';

test.describe('provider / futu', () => {
  test('港股 5m 取到多于一根', async ({ page }) => {
    if (process.env.FUTU_E2E !== '1') test.skip(true, '需要本机 FutuOpenD 与 FUTU_E2E=1');
    const base = process.env.DSH_E2E_URL;
    if (base === undefined || base === '') throw new Error('DSH_E2E_URL is not set');
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    const result = await page.evaluate(async () => {
      const to = Date.now();
      const from = to - 10 * 86_400_000;
      const url = `/dsh-invest/router/history?instrument=futu.hk%3A700.HK&timeframe=5m&from=${from}&to=${to}&limit=300`;
      const response = await fetch(url);
      const body = await response.json().catch(() => ({})) as { data?: { bars?: unknown[] } };
      const bars = body.data?.bars;
      return { status: response.status, count: Array.isArray(bars) ? bars.length : 0 };
    });
    if (result.status === 404) test.skip(true, '没有行情权限或 OpenD 未运行（not-covered）');
    expect(result.status).toBe(200);
    expect(result.count).toBeGreaterThan(1);
  });
});
