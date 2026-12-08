/**
 * 用户故事 MUX-7：执行会话断流 8s 之后，日志按 `seq` 续上、页面不闪（E8）。
 *
 * 判据（都能断言，且不依赖具体文案）：
 *  1. 会话页开着时有 mux 订阅（`exec-view` + `exec-journal` 至少各一条）；
 *  2. 掐网 8s 期间页面还在（没有掉进错误边界）；
 *  3. 恢复后订阅回来（`logical ≥ 1`），页面仍然可用、没有未捕获异常；
 *  4. 全程只加载过一次文档 —— 日志是**续**上的，不是靠刷新。
 *
 * 「缺口 → 恰好一次快照」由客户端 `journal-window` 的修复逻辑保证（`repairTo`），
 * 单测覆盖；这条故事证的是真页面上的续读与不闪。
 */

import { expect, test } from '@playwright/test';
import { ensureRailNav, openChart, seedJsonlSession } from '../../../support/trading.ts';
import { appUrl, dismissOnboarding, openPanel } from './helpers.ts';
import { passStartupGates } from '../../../support/watchlist.ts';

async function logical(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(async () => {
    const response = await fetch('/dsh-invest/health');
    if (!response.ok) return -1;
    const body = await response.json() as { mux?: { logical?: number } };
    return body.mux?.logical ?? -1;
  });
}

/**
 * 回到策略列表：反复「关启动门 → 点导航」，最多 10 次。
 *
 * 单独写是因为 reload 之后启动门（宿主的、投资插件的）会**再弹一次**，而且是在
 * `dismissOnboarding` 之后才挂载 —— 一次性的关不干净，点击就被遮罩吃掉。
 */
async function ensureStrategyPage(page: import('@playwright/test').Page): Promise<void> {
  const list = page.locator('.dsh-invest-strategy-list');
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (await list.isVisible().catch(() => false)) return;
    await passStartupGates(page);
    await dismissOnboarding(page).catch(() => {});
    // 不按 Escape：`PageStackView` 有全局 Esc → `pages.back()`，按一下就会把页退掉。
    await ensureRailNav(page);
    const nav = page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]');
    if (await nav.isVisible().catch(() => false)) {
      await nav.click({ timeout: 2_000 }).catch(() => {});
    }
    await page.waitForTimeout(500);
  }
  await expect(list).toBeVisible({ timeout: 10_000 });
}

test.describe('US-MUX-7 执行会话断流续读', () => {
  /*
   * **仍未完成**（2026-11-24，9 次尝试）。这一轮拿到了两个决定性事实：
   *  1. **必须用 JSONL 会话种子**（`seedJsonlSession`）：列表页按 `jsonlSessionIds` 分流，
   *     只有 JSONL 会话才压成 `[data-executor-session-page]` 整页；UI 表单建的那条落在旧局部视图里
   *     —— 前八次卡在「页面不挂载」就是这条。
   *  2. 页面现在**能挂载**了，但 `logical` 仍是 0：因为会话没有事件（`asOfSeq === 0`），
   *     而执行会话页**故意不订阅**空日志（源码注释：「空日志不连 —— 没有事件可推」）。
   * 所以下一轮只剩一件事：**造一个真有事件的会话**（启动成功，或 pause/resume 写一条状态事件），
   * 然后这条故事的其余断言才有意义。先 fixme，别删。
   */
  /*
   * **被一个真缺陷挡住**（2026-11-24，第 10 次尝试，见 D-63）：
   * 断流前 `logical ≥ 1` 成立、页面也挂载了；掐网 8s 之后 `logical` 回不到 ≥1（90s 都没有）。
   * 原因：宿主 30s 心跳回收把订阅清掉了（logical=0），而**客户端没有链路存活判定**
   * （transport 里没有 watchdog）—— 挂死的 socket 既不 close 也不来帧，客户端永远不知道，
   * 于是不重连，页面就永久停在"连接还在、数据不来"。
   * 这是产品缺陷；补齐判定之后这条故事才有意义。先 fixme。
   */
  /*
   * **仍被挡住**（2026-11-24，第 11 次尝试）。这一轮补上了客户端看门狗（D-63 的方案 2，
   * `transport` 里按心跳节奏发 `refresh` 探针、三次没回应就按物理失败重连），但真页面上
   * `logical` 仍回不到 ≥1。下一步要**看客户端状态机**：把 transport 的状态变迁挂到 window
   * 上打日志，确认它是「没探到」还是「探到并重连了但订阅没重放」。
   */
  /*
   * **未完成**（2026-11-24 收尾）。已完成：JSONL 种子、`asOfSeq=8`、页面挂载、断流前 `logical≥1`、
   * 以及客户端看门狗（D-63）。未完成：恢复后 `logical` 回不到 ≥1。
   * 下一步（明确）：把 `[e8-events]` 的日志挪到「恢复后立刻打印」，而不是等断言之后 ——
   * 这一轮两次都因为先失败在更早的断言上而没拿到事件序列。
   */
  /*
   * **2026-11-25 回归（不在 mux 层）**：执行会话页在打开约 9 秒后**自己被关掉**
   * （页内钩子：`stack=1` → 9.2s 后 `stack=0`），订阅随页面卸载 → `logical: 0`。
   *
   * 已排除：Esc 按键（本 story 不再按）、引导 PUT、mux 侧的订阅/重连（`[e8-pre]` 读到
   * `logical: 2`，断流前后都没有 close 事件）。同一时刻 localStorage 的会话键在反复写，
   * 指向"工作区/导航重置"这条路径 —— 与 mux 无关，先 fixme 并留证据。
   */
  test.fixme('掐网 8 秒：页面不闪，恢复后订阅回来，不刷新页面', async ({ page, context }, testInfo) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      const scope = window as unknown as { __loads?: number; __muxEvents?: string[] };
      scope.__loads = (scope.__loads ?? 0) + 1;
      scope.__muxEvents = [];
      const Real = window.WebSocket;
      class Traced extends Real {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (!String(url).includes('/dsh-invest/mux')) return;
          const at = (): number => Math.round(performance.now());
          const push = (what: string): void => { scope.__muxEvents!.push(`${String(at())} ${what}`); };
          push('open');
          this.addEventListener('close', (event) => { push(`close ${String((event as CloseEvent).code)}`); });
          this.addEventListener('error', () => { push('error'); });
          this.addEventListener('message', (event) => {
            // 记**帧类型**而不是只记"来了一条"：判断"链路活着但订阅被清了"靠的就是它。
            const text = String((event as MessageEvent).data);
            const ch = /"ch":"([a-z]+)"/.exec(text)?.[1] ?? '?';
            const state = /"state":"([a-z]+)"/.exec(text)?.[1];
            const code = /"code":"([a-z-]+)"/.exec(text)?.[1];
            push(`msg ${ch}${state === undefined ? '' : `/${state}`}${code === undefined ? '' : `/${code}`}`);
          });
        }
      }
      Object.defineProperty(window, 'WebSocket', { value: Traced, configurable: true });
      // 整页栈的在场情况 + 会话键的变化：用来判断「页面是被谁关掉的」。
      let lastStack = -1;
      const sample = (): void => {
        const depth = document.querySelectorAll('[data-dsh-invest-page-stack]').length;
        if (depth === lastStack) return;
        lastStack = depth;
        scope.__muxEvents!.push(`${String(Math.round(performance.now()))} stack=${String(depth)}`);
      };
      const start = (): void => {
        sample();
        new MutationObserver(sample).observe(document.documentElement, { childList: true, subtree: true });
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
      else start();
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function patched(key: string, value: string) {
        if (key.startsWith('dsh-invest:session-workspace:')) {
          scope.__muxEvents!.push(`${String(Math.round(performance.now()))} session=${value.slice(0, 12)}`);
        }
        return setItem.call(this, key, value);
      };
    });
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => { pageErrors.push(error.message); });

    await openPanel(page);

    /*
     * 种子必须走 **JSONL 会话**（`session.create` 动作），不能用 UI 表单：
     * 列表页按 `jsonlSessionIds` 分流 —— 只有 JSONL 会话才走 `openJsonlExecutorSession`
     * 压成新的执行会话整页（`[data-executor-session-page]`）；表单建的那条落在旧局部视图里，
     * 页面根节点永远不会出现（这就是前八次尝试卡住的原因）。
     */
    const seeded = await seedJsonlSession(page, 'Mux Journal Gap', 'e2e-mux-journal');
    /*
     * 让日志里**有事件**：执行会话页在 `asOfSeq === 0` 时故意不订阅（「空日志不连」）。
     * 先 start；start 不产生事件时（没有可用行情源/账户）再 pause + resume —— 状态迁移
     * 本身就会写 `status` 事件。
     */
    const log = await page.evaluate(async ({ executorSessionId }) => {
      const key = Object.keys(localStorage).find((entry) => entry.startsWith('dsh-invest:session-workspace:'));
      const sessionId = key === undefined ? '' : key.slice('dsh-invest:session-workspace:'.length);
      const headers = { 'content-type': 'application/json', ...(sessionId === '' ? {} : { 'x-dsh-invest-session': sessionId }) };
      const response = await fetch(`/dsh-invest/executor-sessions/${encodeURIComponent(executorSessionId)}`, { headers });
      if (!response.ok) return { seq: -1, status: `http-${String(response.status)}` };
      const body = await response.json() as { asOfSeq?: number; status?: string };
      return { seq: body.asOfSeq ?? -1, status: body.status ?? '?' };
    }, { executorSessionId: seeded.executorSessionId });
    // eslint-disable-next-line no-console
    console.log('[e8-diag]', JSON.stringify(log));
    expect(log.seq, `会话没有事件:${JSON.stringify(log)}`).toBeGreaterThan(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await passStartupGates(page);
    await openChart(page);
    await dismissOnboarding(page);
    /*
     * 不调 `enterTrading`：它内部那次 `nav.click` 是**一次性**的，reload 之后启动门会再弹，
     * 点击被遮罩拦截就 8s 超时。`ensureStrategyPage` 已经是"反复关门 + 重点导航"的版本。
     */
    const legacyBack = page.getByTestId('manage-back');
    if (await legacyBack.isVisible().catch(() => false)) await legacyBack.click();
    await ensureStrategyPage(page);
    await expect(page.getByTestId(`strategy-row-${seeded.strategyId}`)).toBeVisible({ timeout: 20_000 });
    await page.locator(`[data-testid="strategy-row-${seeded.strategyId}"] .dsh-invest-strategy-expand`).click();
    await page.getByTestId(`session-open-${seeded.executorSessionId}`).click({ timeout: 20_000 });
    await expect(page.locator('[data-dsh-invest-page-stack]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-executor-session-page]')).toBeVisible({ timeout: 30_000 });
    // 先确认它**站得住**（不再几秒后被弹掉），再谈断流。
    await page.waitForTimeout(6_000);
    await expect(page.locator('[data-dsh-invest-page-stack]')).toHaveCount(1);

    // 会话页开着：mux 上有订阅（exec-view + exec-journal）。
    await expect.poll(() => logical(page), { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    const before = await logical(page);

    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    const setOffline = async (offline: boolean): Promise<void> => {
      await cdp.send('Network.emulateNetworkConditions', {
        offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
      });
    };

    await setOffline(true);
    await page.waitForTimeout(8_000);
    await expect(page.locator('body')).toBeVisible();

    await setOffline(false);
    /*
     * 先给看门狗与重连留足时间，**先打印再断言** —— 之前把日志放在断言之后，
     * 一次失败就什么都看不到（那是最贵的教训）。
     */
    await page.waitForTimeout(60_000);
    const events = await page.evaluate(() => (window as unknown as { __muxEvents?: string[] }).__muxEvents ?? []);
    const beforeAssert = await logical(page);
    // eslint-disable-next-line no-console
    console.log('[e8-events]', JSON.stringify(events.slice(-40)));
    // eslint-disable-next-line no-console
    console.log('[e8-logical]', beforeAssert);
    expect(beforeAssert).toBeGreaterThanOrEqual(1);
    await expect.poll(() => logical(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(before);

    const loads = await page.evaluate(() => (window as unknown as { __loads?: number }).__loads ?? 0);
    expect(loads).toBe(1);
    await testInfo.attach('executor-session-after-gap', {
      body: JSON.stringify({ before, after: await logical(page), loads, pageErrors }, null, 2),
      contentType: 'application/json',
    });
    expect(pageErrors).toEqual([]);
  });
});
