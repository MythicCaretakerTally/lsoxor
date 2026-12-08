/**
 * 用户故事 MUX-8：图表通过 mux 的 `bars` kind **真的**拿到实时推送（T3）。
 *
 * 这条代替了原先的"诊断"版本 —— 诊断抓到并修掉了两个真 bug：
 *  1. 端口把页面查询原样当 key（`ticker`）送到宿主，而契约层身份字段是 `symbol`
 *     → `err(bad-args: symbol 必须是非空字符串)`，于是**图表一条 bars 订阅都建不起来**；
 *  2. Vela 的周期键（`60`）没有换成契约层的 resolution（`1h`）→ `err(not-covered: 不覆盖周期 60)`。
 * 两个都修掉之后：`logical === 1`、`bars` 的 `sub` 被 ack、`frame` 一帧帧进来、且**没有** 3s 轮询。
 *
 * 这正是 T3「行情页连接数 −1」缺失的那一半证据：不只 socket 少了，推送真的在走。
 */
/*
 * 诊断（历史）：图表为什么在真页面里**既不订阅也不轮询**。
 *
 * 背景：图表页打开后 `/health.mux.logical === 0`、`/router/history` 也只有首屏两次。
 * Vela 的契约是「`provider.subscribe` 存在就订阅、缺席才退回 `getBars` 轮询」，而我们两样都没有，
 * 所以只有一个解释：**Vela 没调到 `provider.subscribe`**（它的 feed 先按 symbol 的 provider 段查注册表，
 * 查不到就返回空函数 —— 既不报错也不轮询）。
 *
 * 这条故事用三个可观测量把剩下两种可能分开，不依赖任何内部状态：
 *  1. mux 上有没有发出 `{"ch":"sub","kind":"bars"}` → 订阅被调了，且 `live` 存在（注册表没问题）；
 *  2. `/router/history` 是否每 3 秒增长 → 订阅被调了，但 `live === undefined`（能力声明为假）；
 *  3. 两者都没有 → Vela 的 feed 根本没调 `provider.subscribe`（注册表拿不到 provider，或 feed 没启动）。
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../../../support/trading.ts';
import { appUrl, dismissOnboarding, openPanel } from './helpers.ts';
import { passStartupGates } from '../../../support/watchlist.ts';

async function muxTrace(page: import('@playwright/test').Page): Promise<{ sent: string[]; received: string[]; sockets: number }> {
  return page.evaluate(() => {
    const scope = window as unknown as { __liveTrace?: { sent: string[]; received: string[]; sockets: number } };
    return scope.__liveTrace ?? { sent: [], received: [], sockets: 0 };
  });
}

test.describe('诊断：图表的实时数据路径', () => {
  test('bars 走 mux：订阅被 ack、帧在进、且没有 3s 轮询', async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      const scope = window as unknown as { __liveTrace?: { sent: string[]; received: string[]; sockets: number } };
      scope.__liveTrace = { sent: [], received: [], sockets: 0 };
      const Real = window.WebSocket;
      class Traced extends Real {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (!String(url).includes('/dsh-invest/mux')) return;
          scope.__liveTrace!.sockets += 1;
          this.addEventListener('message', (event) => {
            scope.__liveTrace!.received.push(String((event as MessageEvent).data).slice(0, 200));
          });
          const send = this.send.bind(this);
          this.send = (data: string | ArrayBufferLike | Blob | ArrayBufferView) => {
            scope.__liveTrace!.sent.push(String(data).slice(0, 200));
            send(data as string);
          };
        }
      }
      Object.defineProperty(window, 'WebSocket', { value: Traced, configurable: true });
    });

    const historyUrls: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/dsh-invest/router/history')) historyUrls.push(request.url());
    });

    await openPanel(page);
    /*
     * **必须先把标的钉死**：套件共用同一个工作区，前面的故事会改 chart.json 的 symbol
     * （详情故事会把它切到 A 股）。不钉的话这条会随执行顺序时绿时红 —— 全量跑时它就没发过 bars 订阅。
     *
     * 直接写文档而不是用 `seedChartSymbol`：那个 helper 要求 symbol 里带 provider 段并且
     * 会去等「标题包含 ticker」，而图表标题只显示 `BTC/USDT`，带 `spot:` 前缀会一直等不到。
     */
    const pinned = await page.evaluate(async () => {
      const list = await (await fetch('/dsh-invest/charts')).json() as { active?: string | null; charts?: Array<{ slug: string }> };
      const slug = list.active ?? list.charts?.[0]?.slug;
      if (slug === undefined || slug === null) return false;
      const doc = await (await fetch(`/dsh-invest/charts/${encodeURIComponent(slug)}`)).json() as { revision?: number };
      if (typeof doc.revision !== 'number') return false;
      const response = await fetch(`/dsh-invest/charts/${encodeURIComponent(slug)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ patch: { symbol: 'binance:BTC/USDT' }, baseRevision: doc.revision }),
      });
      return response.ok;
    });
    if (pinned) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await passStartupGates(page);
    }
    await openChart(page);
    await dismissOnboarding(page);
    await expect(page.locator('.vela-widget-symbol')).toContainText('BTC/USDT', { timeout: 30_000 });
    await expect(page.locator('.dsh-invest-chart-root')).toBeVisible({ timeout: 30_000 });

    /*
     * 先等它**真的进入 live**（订阅被 ack、且已经来过帧），再开观察窗。
     * 否则窗口里会混进"首屏/重载期间的回退轮询"——那些不是"退回轮询"。
     */
    await expect.poll(async () => (await muxTrace(page)).received.filter((one) => one.includes('"ch":"frame"')).length, {
      timeout: 60_000,
    }).toBeGreaterThan(0);
    /*
     * 稳态窗口：进入 live 之后**清零**再数 8 秒。
     * 首屏/重连瞬间的轮询不算"退回轮询"；3 秒一拍的轮询在 8 秒里会出现 2–3 次，
     * 所以 0 是真判据。
     */
    historyUrls.length = 0;
    await page.waitForTimeout(8_000);
    const before = 0;
    const after = historyUrls.length;

    const health = await page.evaluate(async () => {
      const response = await fetch('/dsh-invest/health');
      return response.ok ? await response.json() as { mux?: { logical?: number; sockets?: number } } : undefined;
    });
    const trace = await muxTrace(page);
    const settings = await page.evaluate(async () => {
      const response = await fetch('/dsh-invest/settings');
      return response.ok ? await response.json() : undefined;
    });
    const symbolText = await page.locator('.vela-widget-symbol').first().textContent().catch(() => '');

    const barsSubs = trace.sent.filter((one) => one.includes('"ch":"sub"') && one.includes('"bars"'));
    const diagnosis = {
      symbol: (symbolText ?? '').trim(),
      muxSockets: trace.sockets,
      logical: health?.mux?.logical ?? -1,
      barsSubFrames: barsSubs.length,
      historyRequests: { before, after, delta: after - before },
      sentSample: trace.sent.slice(0, 6),
      receivedSample: trace.received.slice(0, 6),
      enabledProviders: (() => {
        const value = settings as {
          builtins?: readonly { id: string; enabled?: boolean }[];
          custom?: readonly { id: string; enabled?: boolean }[];
          exchangeSources?: readonly { id: string; enabled?: boolean }[];
        } | undefined;
        if (value === undefined) return undefined;
        return {
          builtins: (value.builtins ?? []).filter((one) => one.enabled !== false).map((one) => one.id),
          custom: (value.custom ?? []).filter((one) => one.enabled !== false).map((one) => one.id),
          exchangeSources: (value.exchangeSources ?? []).filter((one) => one.enabled !== false).map((one) => one.id),
        };
      })(),
    };
    // eslint-disable-next-line no-console
    console.log('[live-diag]', JSON.stringify(diagnosis, null, 2));

    // eslint-disable-next-line no-console
    console.log('[live-diag]', JSON.stringify(diagnosis, null, 2));

    // 1) 一条订阅、被宿主接住（不再是被 reject 的 err）。
    expect(diagnosis.barsSubFrames).toBeGreaterThanOrEqual(1);
    expect(diagnosis.logical).toBeGreaterThanOrEqual(1);
    // 2) 周期已按契约层归一（`60` → `1h`），所以宿主不会回 not-covered。
    expect(trace.sent.some((one) => one.includes('"timeframe":"1h"'))).toBe(true);
    // 3) 真的在推：至少两帧（`seq` 递增），而不是只有 ack。
    const frames = trace.received.filter((one) => one.includes('"ch":"frame"'));
    expect(frames.length).toBeGreaterThanOrEqual(2);
    // 4) 有推送就不该再退回 3 秒轮询。
    expect(diagnosis.historyRequests.delta).toBe(0);
  });
});
