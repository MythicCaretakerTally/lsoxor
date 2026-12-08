// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * CCXT 源进入自选:API 播种 `ccxt.gate:BTC/USDT` → 自选表 → 点行 → 图表 `GATE`。
 *
 * 自选候选器目前只内置 Binance/Coinbase/Hyperliquid,所以用 API 播种来覆盖
 * 「长尾 venue 在自选里也能绑定/打开」这条路径;点击与渲染仍然是真实页面。
 */

import { expect, test } from '@playwright/test';
import { appUrl, openWatchlist, rowOf, surface } from '../../../support/watchlist.ts';
import { isBarsUrl } from '../../../support/chart.ts';

test.describe('CCXT 自选', () => {
  test('gate:BTC/USDT 出现在自选并可打开 GATE 图表', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toContainText(/探索|DeepSeek|Harness/, { timeout: 20_000 });
    await page.waitForTimeout(1_500);
    const seeded = await page.evaluate(async () => {
      const read = await fetch('/dsh-invest/watchlist').then((response) => response.json()) as {
        document?: { groups?: Array<{ id?: string }>; revision?: number };
      };
      const groupId = read.document?.groups?.[0]?.id;
      if (groupId === undefined) return { status: 0, text: 'no group' };
      const response = await fetch('/dsh-invest/watchlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          baseRevision: read.document?.revision ?? 0,
          // ccxt 的 venue id 带命名空间：上游 gate 注册成 `ccxt.gate`。
          ops: [{ kind: 'add', items: [{ venue: 'ccxt.gate', ticker: 'BTC/USDT', family: 'spot', groupId }] }],
        }),
      });
      return { status: response.status, text: await response.text() };
    });
    expect(seeded.status, seeded.text).toBe(200);

    const panel = await openWatchlist(page);
    const row = rowOf(page, 'BTC/USDT');
    await expect(row).toBeVisible({ timeout: 20_000 });
    // 行情不能是「—」:自选报价必须真的从 gate 取到。
    await expect(row).not.toContainText('—', { timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('ccxt-watchlist.png'), fullPage: true });

    const barsResponse = page.waitForResponse(
      (response) => isBarsUrl(response.url()) && response.request().method() === 'GET',
      { timeout: 60_000 },
    );
    await row.click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: /New tab|新建标签页|新标签页/ }).first().click();
    await page.waitForTimeout(1_500);
    await page.getByRole('button', { name: /^(Invest|投资)$/ }).first().click();
    const chart = page.locator('.dsh-invest-chart-root');
    await expect(chart).toContainText(/GATE/, { timeout: 30_000 });
    const response = await barsResponse;
    expect(response.status()).toBe(200);
    const body = await response.json() as { bars?: unknown[] };
    const payload = (body as { readonly data?: { readonly bars?: unknown[] } }).data ?? body;
    expect(payload.bars?.length ?? 0).toBeGreaterThan(10);
    await page.screenshot({ path: testInfo.outputPath('ccxt-watchlist-chart.png'), fullPage: true });
    void surface;
  });
});
