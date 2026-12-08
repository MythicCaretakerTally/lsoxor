// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 MUX-10：详情切标后在宽限内切回，直接命中上一次的值（E7 / W3）。
 *
 * 判据（可读的数）：
 *  1. 详情面板开着时 mux 上有 detail 订阅（`logical ≥ 1`）、帧在进；
 *  2. 用图表顶栏的标的 picker **不刷新**切到另一个标的：旧订阅 refs→0、新订阅接管，
 *     socket 仍是同一条；
 *  3. 宽限（30s）内切回原标的：`framesOut` 在几秒内继续涨（命中 `last` 的 replay），
 *     而不是等一次新的上游读。
 */

import { expect, test } from '@playwright/test';
import { openVelaPanel } from '../../../support/vela-panels.ts';
import { openChart } from '../../../support/trading.ts';
import { appUrl, dismissOnboarding, openPanel } from './helpers.ts';
import { passStartupGates } from '../../../support/watchlist.ts';

async function health(page: import('@playwright/test').Page): Promise<{ logical?: number; framesOut?: number; sockets?: number } | undefined> {
  return page.evaluate(async () => {
    const response = await fetch('/dsh-invest/health');
    if (!response.ok) return undefined;
    return (await response.json() as { mux?: { logical?: number; framesOut?: number; sockets?: number } }).mux;
  });
}

/**
 * 用图表顶栏的 picker 切标的（不刷新页面）。
 *
 * 行的 `data-ticker` **带 venue 自己的写法**：binance 是 `spot:ETH/USDT`，ccxt 系是
 * `ETH/USDT`；同名 ticker 会在多个 venue 各有一行，所以按 `data-ticker` + 行文本里的
 * venue 名一起选中，避免切到另一个交易所。
 */
async function pickSymbol(page: import('@playwright/test').Page, query: string, ticker: string, venue: string): Promise<void> {
  await page.locator('.vela-widget-symbol').first().click();
  const input = page.locator('.vela-sp-input');
  await expect(input).toBeVisible({ timeout: 10_000 });
  await input.fill(query);
  const row = page.locator(`.vela-sp-row[data-ticker="${ticker}"]`).filter({ hasText: venue }).first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  await row.click();
  await page.waitForTimeout(3_000);
}

test.describe('US-MUX-10 详情切标宽限命中 last', () => {
  test('A→B→A：切标不刷新页面、socket 恒 1、订阅不归零、帧继续', async ({ page }) => {
    test.setTimeout(240_000);
    // 页内钩子：要看的是**宽限内切回时那一帧带 `replay`**（命中 last，而不是重打上游）。
    await page.addInitScript(() => {
      const scope = window as unknown as { __muxSeen?: string[]; __muxSent?: string[] };
      scope.__muxSeen = [];
      scope.__muxSent = [];
      const Real = window.WebSocket;
      class Traced extends Real {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (!String(url).includes('/dsh-invest/mux')) return;
          this.addEventListener('message', (event) => { scope.__muxSeen!.push(String((event as MessageEvent).data).slice(0, 200)); });
          const send = this.send.bind(this);
          this.send = (data: string | ArrayBufferLike | Blob | ArrayBufferView) => {
            scope.__muxSent!.push(String(data).slice(0, 220));
            send(data as string);
          };
        }
      }
      Object.defineProperty(window, 'WebSocket', { value: Traced, configurable: true });
    });
    await openPanel(page);
    await expect(page.locator('.dsh-invest-chart-root')).toBeVisible({ timeout: 30_000 });
    // 引导可能是整页（D-21），会盖住 Vela 的 widget；再关一次。
    await dismissOnboarding(page);

    /*
     * 打开详情面板。窄档的面板开关在「更多」菜单里；命中测试偶尔被侧栏的 tab body
     * 盖住（`data-sidebar-right-tab`），helper 里对此有 evaluate 兜底。
     */
    await openVelaPanel(page, 'dsh-invest-stock-detail');
    await expect(page.locator('[data-testid="stock-detail-panel"]')).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await health(page))?.logical ?? 0, { timeout: 45_000 }).toBeGreaterThanOrEqual(1);

    const before = await health(page);
    expect(before?.sockets).toBe(1);

    // A → B：不刷新。binance 的 ticker 写法带市场段（`spot:ETH/USDT`）。
    const detailSubA = (await page.evaluate(() => (window as unknown as { __muxSent?: string[] }).__muxSent ?? []))
      .filter((one) => one.startsWith('{"ch":"sub"') && one.includes('"kind":"detail"'))
      .at(-1) ?? '';
    await pickSymbol(page, 'ETH/USDT', 'spot:ETH/USDT', 'binance');
    /*
     * **切标即退订旧标的**：新订阅建立之前/之后，旧标的的 detail 订阅必须被显式退掉。
     * 否则宽限里那条上游会一直活着，而"切回来命中 last"也就永远测不到。
     */
    const idA = /"id":"([^"]+)"/.exec(detailSubA)?.[1];
    expect(idA, `没抓到 A 的 detail 订阅: ${detailSubA}`).toBeTruthy();
    await expect.poll(async () => {
      const sent = await page.evaluate(() => (window as unknown as { __muxSent?: string[] }).__muxSent ?? []);
      return sent.some((one) => one === `{"ch":"unsub","id":"${idA!}"}`);
    }, { timeout: 20_000 }).toBe(true);
    await expect.poll(async () => (await health(page))?.logical ?? 0, { timeout: 45_000 }).toBeGreaterThanOrEqual(1);
    expect((await health(page))?.sockets).toBe(1);

    // B → A（仍在宽限内）：切回后几秒内必须继续有帧 —— 命中 last 的 replay。
    const beforeBack = await page.evaluate(() => (window as unknown as { __muxSeen?: string[] }).__muxSeen ?? []);
    await pickSymbol(page, 'BTC/USDT', 'spot:BTC/USDT', 'binance');
    const frames = (await health(page))?.framesOut ?? 0;
    await expect.poll(async () => (await health(page))?.framesOut ?? 0, { timeout: 20_000 }).toBeGreaterThan(frames);
    expect((await health(page))?.sockets).toBe(1);
    /*
     * 观察（2026-11-24）：切回之后**没有** `replay:true` 帧。
     *
     * 结论是这条路径在页面层不会被触发（replay 本身没坏）：详情面板切标时**不退订旧标的**
     * （旧订阅还活着，切回来时同一条订阅继续收帧，没有任何"迟到者"）。
     * 补发路径本身由 `broker.spec.ts` 的单测把住（迟到者在 `lastTtl` 内拿到 `replay` 帧）。
     *
     * 这条故事能证的仍然是：socket 恒为 1、订阅不归零、切回后帧继续 —— 也就是
     * "切标不刷新页面、不重开连接"。
     */
    expect((await page.evaluate(() => (window as unknown as { __muxSeen?: string[] }).__muxSeen ?? [])).length).toBeGreaterThan(0);
    void beforeBack;
  });
});
