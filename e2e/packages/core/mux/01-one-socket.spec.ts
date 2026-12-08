// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 MUX-1：一个页面只维护一条 `/dsh-invest/mux`。
 *
 * 这是整个订阅平面的头号判据：页面只有一条 mux，动作通道租用它的控制车道。
 *
 * 所以断言分两层：
 *  1. mux **恰好一条**，且它真的在推帧（不是开了没用的空连接）；
 */

import { expect, test } from '@playwright/test';
import { enterInvest, traceSockets } from './helpers.ts';

test.describe('US-MUX-1 一个页面只维护一条 mux socket', () => {
  test('打开面板、切页之后仍然只有一条 /dsh-invest/mux', async ({ page }) => {
    const sockets = traceSockets(page);

    await enterInvest(page);

    // 切一次页：订阅集合变了，但不该开第二条 socket。
    await page.locator('.dsh-invest-nav-item[data-nav-id="watchlist"]').click();
    await expect(page.getByTestId('watchlist-surface').last()).toBeVisible({ timeout: 20_000 });

    /*
     * 只数**还活着**的：DSH 启动时会重载一次页面，上一份文档的 socket 会带着 close
     * 事件留在列表里（close 事件也可能比新文档的 open 晚到）。所以判据是**稳态**：
     * 轮询到「活着的 mux 恰好一条」，再断言这一条确实是唯一的 dsh-invest socket。
     * 宿主自己的 `/api/remote.mux` 不算 —— 那是 DSH 的会话通道，与插件无关。
     */
    const liveMux = (): number => sockets.mux().filter((one) => !one.closed).length;
    await expect.poll(liveMux, { timeout: 15_000 }).toBe(1);

    const liveDshInvest = sockets.all
      .filter((one) => !one.closed && one.url.includes('/dsh-invest'))
      .map((one) => one.url);
    expect(liveDshInvest, `live dsh-invest sockets: ${JSON.stringify(liveDshInvest)}`)
      .toHaveLength(1);
    expect(liveDshInvest[0]).toContain('/dsh-invest/mux');
    /*
     * 长连接必须真的在推：至少收到宿主的一条帧。`ready` 就够证明「握手完成、session 建立」；
     * 「有订阅在收数据」由下面的 `/health.mux.logical` 证明 —— 用帧数代替它会随页面停在哪
     * 一页而抖（空自选页确实只有 ready 一帧）。
     */
    await expect.poll(() => sockets.mux().filter((one) => !one.closed)[0]?.frames ?? 0, { timeout: 30_000 })
      .toBeGreaterThanOrEqual(1);

    /*
     * `/health.mux`（next.html §21.4）：判据是可读的数。宿主侧自己的账本必须在真页面上
     * 说「此刻有一条 socket、若干逻辑订阅、若干被复用的身份」，而不是只在单测里成立。
     * 从页面里读：它带着宿主的 token 与同源身份。
     */
    const health = await page.evaluate(async () => {
      const response = await fetch('/dsh-invest/health');
      return response.ok ? await response.json() : { status: response.status };
    }) as { mux?: { sockets?: number; logical?: number; framesOut?: number; kinds?: number; kindIds?: readonly string[] } };
    expect(health.mux?.sockets).toBe(1);
    /*
     * 逻辑订阅数**不**断言 >0：这条故事停在空自选页（没有可见行 → 没有 quotes 订阅），
     * 图表页已卸载，so 0 是正确值。换成 `framesOut`：宿主只要写过一帧（`ready` 就是一帧）
     * 就说明这条路真的在跑，而且它不随页面停在哪一页抖。
     */
    expect(typeof health.mux?.logical).toBe('number');
    expect(health.mux?.framesOut ?? 0).toBeGreaterThan(0);
    /*
     * 目录的**完整 id 表**（顺带修掉一条自查：这里曾经写 `kinds === 9`，而实际是 17
     * —— 行情面除了四个基础通道还有 markPrice/fundingRate/liquidations/bidsAsks，
     * 另有四个私有通道 balance/orders/positions/myTrades。写死整张表比写个数字有信息量：
     * 少一个、多一个都会红，而数字只会让人去猜少了谁。
     */
    expect(health.mux?.kindIds).toEqual([
      'bars', 'orderbook', 'ticker', 'trades',
      'markPrice', 'fundingRate', 'liquidations', 'bidsAsks',
      'balance', 'orders', 'positions', 'myTrades',
      'dataset', 'detail', 'exec-view', 'exec-journal', 'quotes',
    ]);
    expect(health.mux?.kinds).toBe(17);
    /*
     * `/health.channel`：动作通道此刻的账本 —— 「这一页自报了哪个会话、带多少动作」。
     * `invest_action` 说「动作不存在」时，第一个要看的就是这里（动作表是空的，
     * 工具就一条请求都不发）。这条故事只钉**结构**：有页面、有会话、有动作。
     */
    const face = await page.evaluate(async () => {
      const response = await fetch('/dsh-invest/health');
      if (!response.ok) return undefined;
      return (await response.json() as {
        channel?: { clients?: number; sessions?: readonly { sessionId?: string; actions?: number }[] };
      }).channel;
    });
    expect(face?.clients).toBe(1);
    expect(face?.sessions?.length ?? 0).toBeGreaterThanOrEqual(1);
    // 页面自报了真实会话（不是「还没自报」），并且动作表非空 —— 这两条同时成立，
    // 宿主发起的动作才会被路由到这一页。
    expect(face?.sessions?.every((one) => typeof one.sessionId === 'string' && one.sessionId !== '')).toBe(true);
    expect(Math.max(...(face?.sessions ?? []).map((one) => one.actions ?? 0))).toBeGreaterThan(0);
  });

  test('页面重新可见之后也不重开 socket（订阅按身份重放，不是重建连接）', async ({ page }) => {
    const sockets = traceSockets(page);
    await enterInvest(page);
    const liveMux = (): number => sockets.mux().filter((one) => !one.closed).length;
    await expect.poll(liveMux, { timeout: 15_000 }).toBe(1);

    // 切到别的宿主 tab 再回来：面板会先隐藏再可见。
    const nav = page.locator('.dsh-invest-nav-item[data-nav-id="chart"]');
    await nav.click();
    await expect(page.locator('.dsh-invest-nav-item[data-nav-id="watchlist"]')).toBeVisible();
    await page.locator('.dsh-invest-nav-item[data-nav-id="watchlist"]').click();
    await expect(page.getByTestId('watchlist-surface').last()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1_500);

    expect(liveMux()).toBe(1);
  });
});
