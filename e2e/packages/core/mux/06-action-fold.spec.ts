/**
 * 用户故事 MUX-6：宿主发起的**浏览器执行类**动作经 mux 控制车道到达页面（E5）。
 *
 * 观测方式：在**页面里**给 `/dsh-invest/mux` 的 WebSocket 实例挂钩子（`addInitScript`），
 * 直接读它收发的文本。Playwright 的 `framereceived` 在 1.59 给的载荷是跨 realm 的对象，
 * 解码不可靠（本项目为此白跑了好几轮），页面内的钩子拿到的就是浏览器原样的字符串。
 *
 * 触发方式：脚本化模型（`DSH_E2E_SCRIPTED_MODEL=1`）看到 `mux-e5` 标记就只发一条
 * `invest_action chart.screenshot` —— `side: 'client'`，宿主必须把请求发到页面并等回执。
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../../../support/trading.ts';
import { appUrl, dismissOnboarding, openPanel } from './helpers.ts';
import { passStartupGates } from '../../../support/watchlist.ts';

interface MuxTrace {
  readonly received: string[];
  readonly sent: string[];
  readonly sockets: number;
}

/** 读页面内钩子记下的帧。 */
async function muxTrace(page: import('@playwright/test').Page): Promise<MuxTrace> {
  return page.evaluate(() => {
    const scope = window as unknown as { __muxTrace?: { received: string[]; sent: string[]; sockets: number } };
    return scope.__muxTrace ?? { received: [], sent: [], sockets: 0 };
  });
}

test.describe('US-MUX-6 动作走 mux 控制车道', () => {
  const scripted = process.env.DSH_E2E_SCRIPTED_MODEL === '1';
  test.skip(!scripted, '需要脚本化模型（DSH_E2E_SCRIPTED_MODEL=1）；真模型要凭据');

  test('agent 截图：mux 上出现 req，浏览器回 res', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await page.addInitScript(() => {
      const scope = window as unknown as { __muxTrace?: { received: string[]; sent: string[]; sockets: number } };
      scope.__muxTrace = { received: [], sent: [], sockets: 0 };
      const Real = window.WebSocket;
      class Traced extends Real {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (!String(url).includes('/dsh-invest/mux')) return;
          scope.__muxTrace!.sockets += 1;
          this.addEventListener('message', (event) => {
            const data = (event as MessageEvent).data;
            scope.__muxTrace!.received.push(String(data).slice(0, 300));
          });
          const send = this.send.bind(this);
          this.send = (data: string | ArrayBufferLike | Blob | ArrayBufferView) => {
            scope.__muxTrace!.sent.push(String(data).slice(0, 300));
            send(data as string);
          };
        }
      }
      Object.defineProperty(window, 'WebSocket', { value: Traced, configurable: true });
    });

    await openPanel(page);
    await expect(page.locator('.dsh-invest-chart-root')).toBeVisible({ timeout: 30_000 });

    const composer = page.locator('[data-input-scroll] [contenteditable="true"]').first();
    await expect(composer).toBeVisible({ timeout: 30_000 });
    await composer.click();
    await page.keyboard.insertText('mux-e5 请用 invest_action 截一张当前图表给我看。');
    await composer.press('Enter');

    await expect.poll(async () => (await muxTrace(page)).received.filter((one) => one.includes('"ch":"req"')).length, {
      timeout: 150_000,
    }).toBeGreaterThan(0);
    await expect.poll(async () => (await muxTrace(page)).sent.filter((one) => one.includes('"ch":"res"')).length, {
      timeout: 60_000,
    }).toBeGreaterThan(0);

    const trace = await muxTrace(page);
    // 全程只有一条 mux（页内钩子自己的计数）。
    expect(trace.sockets).toBe(1);
    await testInfo.attach('mux-action-frames', {
      body: JSON.stringify(trace, null, 2),
      contentType: 'application/json',
    });
  });
});
