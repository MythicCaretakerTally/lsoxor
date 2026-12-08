// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 MUX-4：断线不丢画面、不刷新页面，恢复后自动接上（E2）。
 *
 * 用 CDP 把网络掐掉（`Network.emulateNetworkConditions offline`）：这比在 DOM 上找
 * 「旧数据」标记更接近真实故障 —— 它同时切断 HTTP 与 WS，和断网/换 Wi-Fi 一样。
 *
 * 判据（都可断言、都不依赖具体文案）：
 *  1. 断网 8s 期间图表还在（没有白屏、没有错误边界）；
 *  2. 恢复后宿主侧**重新有一条** mux 连接，且 `framesOut` 继续增长（订阅被重放）；
 *  3. 整场只加载过一次文档（`window.__loads === 1`）—— 没有靠刷新续命。
 */

import { expect, test } from '@playwright/test';
import { appUrl, dismissOnboarding, traceSockets, openPanel } from './helpers.ts';
import { openChart } from '../../../support/trading.ts';
import { passStartupGates } from '../../../support/watchlist.ts';

/** 读页面里的 `/health.mux`（带着宿主的 token 与同源身份）。 */
async function muxHealth(page: import('@playwright/test').Page): Promise<{
  sockets?: number;
  framesOut?: number;
  shared?: number;
} | undefined> {
  return page.evaluate(async () => {
    const response = await fetch('/dsh-invest/health');
    if (!response.ok) return undefined;
    const body = await response.json() as { mux?: { sockets?: number; framesOut?: number; shared?: number } };
    return body.mux;
  });
}

test.describe('US-MUX-4 断线恢复', () => {
  test('掐网 8 秒：画面保留，恢复后自动重连且不刷新页面', async ({ page, context }, testInfo) => {
    // 每次文档加载 +1：用它证明「没有 reload」。
    await page.addInitScript(() => {
      const scope = window as unknown as { __loads?: number };
      scope.__loads = (scope.__loads ?? 0) + 1;
    });

    const pageErrors: string[] = [];
    page.on('pageerror', (error) => { pageErrors.push(error.message); });

    /*
     * 停在**图表页**：它有一条活跃的 bars 订阅，恢复后「帧继续来」才是可观测的。
     * 自选页在空工作区没有订阅，`framesOut` 会一动不动 —— 用它判活会假红。
     */
    const sockets = traceSockets(page);
    await openPanel(page);
    await expect(page.locator('.dsh-invest-chart-root')).toBeVisible({ timeout: 30_000 });

    const before = await muxHealth(page);
    expect(before?.sockets).toBe(1);
    expect(before?.framesOut ?? 0).toBeGreaterThan(0);
    /*
     * bars 推送真的在走（T3 的两个 key bug 修掉之后这条才成立）：
     * 订阅被接住 → `logical ≥ 1`；帧在持续进 → `framesOut` 会继续涨。
     */
    await expect.poll(async () => (await muxHealth(page))?.logical ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
    const framesBefore = (await muxHealth(page))?.framesOut ?? 0;
    /*
     * 诊断快照留在 artifact 里：`logical === 0` 是「图表页没有发过 sub」的直接证据
     * （见票据 03）。不写成断言 —— 它不是这条故事要证的东西，但排查时必须有。
     */
    await testInfo.attach('mux-on-chart', {
      body: JSON.stringify({ health: before, frames: sockets.mux()[0]?.texts ?? [] }, null, 2),
      contentType: 'application/json',
    });

    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    const setOffline = async (offline: boolean): Promise<void> => {
      await cdp.send('Network.emulateNetworkConditions', {
        offline,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
    };

    await setOffline(true);
    /*
     * 断网窗口取 **30s**（next.html §21.2 E2 的数字）。8s 只够看一次退避；
     * 30s 越过了宿主的 30s 心跳回收窗口，才真正检验「画面保留 + 恢复后重新订阅」。
     * 期间每 10s 确认一次图表还在（不掉进错误边界）。
     */
    for (let tick = 0; tick < 3; tick += 1) {
      await page.waitForTimeout(10_000);
      await expect(page.locator('.dsh-invest-chart-root')).toBeVisible({ timeout: 10_000 });
    }

    await setOffline(false);
    /*
     * 恢复：恰好一条连接 + **帧继续涨**（订阅被重放、推送接上），页面没有掉进错误边界。
     */
    await expect.poll(async () => (await muxHealth(page))?.sockets, { timeout: 60_000 }).toBe(1);
    await expect.poll(async () => (await muxHealth(page))?.framesOut ?? 0, { timeout: 90_000 })
      .toBeGreaterThan(framesBefore);

    // 全程只加载过一次文档 —— 页面没有靠刷新恢复。
    const loads = await page.evaluate(() => (window as unknown as { __loads?: number }).__loads ?? 0);
    expect(loads).toBe(1);
    expect(pageErrors).toEqual([]);
  });
});
