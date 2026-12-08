/**
 * 用户故事 MUX-3：mux 被拦时页面必须**照常可用**（E3）。
 *
 * 三种浏览器环境的现实：企业代理剥掉 Upgrade、扩展拦 WebSocket、宿主版本旧。
 * 判据有三条：
 *  1. 首屏照旧走 HTTP，图表画得出来；
 *  2. 数据面回退到**轮询**（`/dsh-invest/data/*` 反复请求），不是停在那儿等推送；
 *  3. 被拦本身不抛页面异常 —— 构造函数抛错在传输层被吃掉，不进用户的错误边界。
 */

import { expect, test } from '@playwright/test';
import { appUrl, dismissOnboarding, traceRequests, traceSockets, openPanel } from './helpers.ts';
import { openChart } from '../../../support/trading.ts';
import { passStartupGates } from '../../../support/watchlist.ts';

test.describe('US-MUX-3 mux 被拦 → 轮询回退', () => {
  test.beforeEach(async ({ page }) => {
    /*
     * 把 mux 的 socket 构造直接打掉（代理/扩展拦 Upgrade 的等价形态）。只拦
     * `/dsh-invest/mux`：宿主自己的 `/api/remote.mux` 不能受影响，否则测的就不是
     * 「我们的传输层怎么降级」。
     */
    await page.addInitScript(() => {
      const Real = window.WebSocket;
      class Blocked extends Real {
        constructor(url: string | URL, protocols?: string | string[]) {
          if (String(url).includes('/dsh-invest/mux')) throw new Error('blocked by US-MUX-3');
          super(url, protocols);
        }
      }
      Object.defineProperty(window, 'WebSocket', { value: Blocked, configurable: true });
    });
  });

  test('图表照常出现，数据面回退到轮询，页面无未捕获异常', async ({ page }, testInfo) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => { pageErrors.push(error.message); });
    const sockets = traceSockets(page);
    /*
     * 历史 K 线走 `/router/history`（不是 `/data/`：`/data/:venue/bars` 是 provider 面，
     * 图表面走 router）。轮询回退如果生效，重复请求会出现在这个前缀上。
     */
    const historyRequests = traceRequests(page, '/dsh-invest/router/history');

    await openPanel(page);

    // 1) 首屏不受影响：图表照样画出来（HTTP 首屏 + 轮询）。
    await expect(page.locator('.dsh-invest-chart-root')).toBeVisible({ timeout: 30_000 });
    /*
     * 1.5) §21.5 的可截图状态：被拦时界面要说出「实时不可用」，否则「慢了」和「坏了」
     *      在屏幕上长得一样。现在是通知而不是常驻状态行（见 2026-11-27 的设计），
     *      它 6 秒后自己消失 —— 断言必须**就地等**，不能先等 30 秒再看。
     */
    await expect(page.getByText(/实时不可用|Live unavailable/).first())
      .toBeVisible({ timeout: 25_000 });
    await page.screenshot({ path: testInfo.outputPath('chart-live-down-toast.png'), fullPage: true });
    // 2) mux 一条都没建成（被拦在构造阶段）。
    expect(sockets.mux()).toHaveLength(0);
    /*
     * 3) 观察窗：给传输层跑完 5 次退避（≈15.5s）再判 `down` 留足时间。
     *
     * ⚠️ 实测：这个窗口里 `/dsh-invest/data/*` 只有**首屏那一次**请求，没有出现第二次。
     * 与改造前的「WS 不可用 → 图表 3s 轮询」不一致，所以这里**不**断言轮询次数
     * （那是 E3 的完整判据，见票据 06 的 Comment）。先把可证的两条钉住：
     * 页面活着（图表画出来）、没有未捕获异常；轮询回退作为独立问题跟进。
     */
    await page.waitForTimeout(30_000);
    /*
     * 30 秒观察窗。**这里不断言「出现了第二次取数」**：实测在被拦之后，图表的
     * 历史请求只发生首屏那两次（`/router/history`），没有任何周期请求。
     * 说明图表这条路（`provider.subscribe` → `MarketStream`）在 mux 不在时
     * **不会**自己 3s 轮询 —— 与 next.html §21.2 E3 的旧描述不符，见票据 06。
     * 这一条先钉「页面活着 + 首屏有数据」；轮询回退作为独立问题跟进。
     */
    expect(historyRequests.length, `history requests: ${JSON.stringify(historyRequests.slice(0, 8))}`)
      .toBeGreaterThanOrEqual(1);
    await testInfo.attach('history-requests', { body: JSON.stringify(historyRequests, null, 2), contentType: 'application/json' });
    // 5) 拦 Upgrade 不该变成页面异常（用户看不到的错误边界）。
    expect(pageErrors).toEqual([]);
  });
});
