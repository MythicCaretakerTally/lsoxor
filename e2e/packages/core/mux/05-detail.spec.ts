// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 MUX-5：详情面板首屏走 HTTP、后续快照走订阅、关掉就退订（T4 / §7.4）。
 *
 * 这条故事第一次在真页面上证明 **mux 的 detail kind 真的被消费**：
 *  - 打开面板时有一次 HTTP 首屏（`/dsh-invest/detail/...`）——首屏不因为等推送而空转；
 *  - 面板开着时 `/health.mux.logical ≥ 1`（订阅在）；
 *  - 关掉面板之后回到 0（退订，宿主宽限期收上游）。
 *
 * 用 A 股（腾讯 600519）而不是默认的 BTC：详情 section 需要真实源，
 * 币对没有资讯源时面板本来就是空的，测不出东西。
 */

import { expect, test } from '@playwright/test';
import { openDetail, seedTencentSymbol, closeDetail } from '../../../support/detail.ts';
import { passStartupGates } from '../../../support/watchlist.ts';
import { openPanel } from './helpers.ts';

async function logical(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(async () => {
    const response = await fetch('/dsh-invest/health');
    if (!response.ok) return -1;
    const body = await response.json() as { mux?: { logical?: number } };
    return body.mux?.logical ?? -1;
  });
}

test.describe('US-MUX-5 详情：首屏 HTTP、后续订阅', () => {
  test('打开详情 → 有订阅；关掉 → 退订归零', async ({ page }) => {
    const detailRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/dsh-invest/detail/')) detailRequests.push(request.url());
    });
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => { pageErrors.push(error.message); });

    await openPanel(page);
    await passStartupGates(page);
    await seedTencentSymbol(page, '600519');

    const panel = await openDetail(page);
    await expect(panel).toBeVisible({ timeout: 20_000 });

    // 首屏是 HTTP：打开面板这件事本身必须打一次 detail 路由。
    await expect.poll(() => detailRequests.length, { timeout: 30_000 }).toBeGreaterThan(0);
    // 面板开着时订阅在（detail kind 被真实消费）。
    await expect.poll(() => logical(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(1);

    await closeDetail(page);
    // 退订：逻辑订阅回到 0（宿主的 30s 宽限只影响上游，不影响 logical）。
    await expect.poll(() => logical(page), { timeout: 30_000 }).toBe(0);
    expect(pageErrors).toEqual([]);
  });
});
