// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 资产页用户故事共用的点击动作与组合订阅替身。
 *
 * 这里只放「人真的会做的那几步」:进交易页建 Strategy/Executor Session、回到投资导航组点「资产」;
 * 以及需要固定组合数据时的 mux 替身 —— 资产页订阅 `portfolios` kind,不再有可拦的 HTTP 路由。
 *
 * @module e2e/packages/asset/helpers
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { openChart } from '../../support/trading.ts';

/** 资产页根节点。 */
export function assetsSurface(page: Page): Locator {
  return page.locator('.dsh-invest-asset-root');
}

/**
 * 从任意投资页回到资产页:先保证投资 tab 在前台,再点一级导航的「资产」。
 * @param page - Playwright 页面。
 * @param options - `retryOnError:false` 时保留失败态给故事自己断言。
 * @returns 资产页根节点。
 */
export async function openAssets(
  page: Page,
  options: { readonly retryOnError?: boolean } = {},
): Promise<Locator> {
  await openChart(page);
  const nav = page.locator('.dsh-invest-nav-item[data-nav-id="assets"]');
  await expect(nav).toBeVisible({ timeout: 20_000 });
  await nav.click();
  const root = assetsSurface(page);
  await expect(root).toBeVisible({ timeout: 20_000 });
  const retry = root.getByRole('button', { name: /Retry|重试/ });
  const loading = root.locator('.dsh-invest-asset-status');
  await expect.poll(async () => {
    if (await retry.isVisible().catch(() => false)) return true;
    return (await loading.count()) === 0;
  }, { timeout: 30_000 }).toBe(true);
  if (await retry.isVisible().catch(() => false) && options.retryOnError !== false) {
    await retry.click();
  }
  return root;
}

/** 一次错误：与宿主 `err` 帧同形的码与文案。 */
export interface PortfoliosMockError {
  readonly code: string;
  readonly message: string;
}

/** 组合订阅替身。 */
export interface PortfoliosMock {
  /** 换下一帧的数据；已订阅的页面在 refresh 时收到它。 */
  set(frame: unknown): void;
  /** 下一次 `sub`/`refresh` 回一条可重试错误，之后恢复推 `set()` 的数据。 */
  fail(error: PortfoliosMockError): void;
  /** 立刻给所有活着的订阅推一帧 `set()` 的数据（模拟宿主侧变更）。 */
  push(): void;
  /** 已接住的 `sub` 条数。 */
  subscribes(): number;
}

/**
 * 拦 `/dsh-invest/mux`，只替 `portfolios` 这条订阅：其余帧原样转发给真实宿主。
 *
 * 不能整条 socket 假掉 —— 图表、动作通道、数据集都走同一条连接。
 * @param page - Playwright 页面。
 * @param initial - 首帧数据（与 HTTP `/trading/portfolios` 的响应同形）。
 * @returns 替身控制面。
 */
export async function mockPortfolios(
  page: Page,
  initial: unknown,
  options: { readonly pushOnSubscribe?: boolean } = {},
): Promise<PortfoliosMock> {
  let frame = initial;
  let failure: PortfoliosMockError | undefined;
  let subscribes = 0;
  const ids = new Set<string>();
  let pushTo: ((id: string) => void) | undefined;
  await page.routeWebSocket(/\/dsh-invest\/mux(?:\?|$)/, (ws) => {
    const server = ws.connectToServer();
    let seq = 0;
    const push = (id: string): void => {
      const error = failure;
      failure = undefined;
      if (error !== undefined) {
        ws.send(JSON.stringify({ ch: 'err', id, code: error.code, message: error.message, retryable: true }));
        return;
      }
      seq += 1;
      ws.send(JSON.stringify({ ch: 'frame', id, seq, payload: frame, asOf: Date.now() }));
    };
    pushTo = push;
    ws.onMessage((message) => {
      const text = typeof message === 'string' ? message : message.toString();
      let decoded: { ch?: string; id?: unknown; kind?: string } | undefined;
      try {
        decoded = JSON.parse(text) as typeof decoded;
      } catch {
        server.send(message);
        return;
      }
      const id = typeof decoded?.id === 'string' ? decoded.id : undefined;
      if (decoded?.ch === 'sub' && decoded.kind === 'portfolios' && id !== undefined) {
        if (!ids.has(id)) {
          ids.add(id);
          subscribes += 1;
          ws.send(JSON.stringify({ ch: 'ack', id, mode: 'stream' }));
        }
        if (options.pushOnSubscribe !== false) push(id);
        return;
      }
      if (decoded?.ch === 'unsub' && id !== undefined && ids.delete(id)) return;
      if (decoded?.ch === 'refresh' && id !== undefined && ids.has(id)) {
        push(id);
        return;
      }
      server.send(message);
    });
    server.onMessage((message) => { ws.send(message); });
  });
  return {
    set(next) { frame = next; },
    fail(error) { failure = error; },
    push() {
      for (const id of ids) pushTo?.(id);
    },
    subscribes: () => subscribes,
  };
}
