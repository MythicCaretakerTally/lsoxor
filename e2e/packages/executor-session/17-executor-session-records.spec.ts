// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * US-EXEC-RECORDS：执行会话里的订单历史 / 成交历史。
 *
 * 行为轨迹：建一个 paper 执行会话 → 打开「订单历史」→ 首屏一页 20 笔 →
 * 下滑自动加载 → 按方向过滤 → 清除 → 切「成交历史」→ 按标的过滤。
 *
 * `/dsh-invest/executor-sessions/:id` 的快照用 `page.route` 换成 45 笔订单 /
 * 30 笔成交：这条故事证明的是**记录页的分页、预加载、自动加载、无限加载与过滤**，
 * 不是交易所今天有没有成交。真实快照先由 `route.fetch()` 取一次，只换
 * orders / fills 两个字段，executor / account / action 目录都还是真的。
 */
import { expect, test, type Page } from '@playwright/test';
import { openTrading, persistWorkspaceView, seedJsonlSession, unique } from '../../support/trading.ts';

interface ExecutorRef {
  readonly executorId: string;
  readonly accountId: string;
}

interface SessionViewLike {
  readonly executors: readonly ExecutorRef[];
  readonly orders: readonly Record<string, unknown>[];
  readonly fills: readonly Record<string, unknown>[];
  readonly [key: string]: unknown;
}

const ORDER_COUNT = 45;
const FILL_COUNT = 30;
const HOUR = 3_600_000;

/** 一条真实纸面会话的快照，只把 orders / fills 换成确定性记录。 */
function withSyntheticRecords(view: SessionViewLike, now: number): SessionViewLike {
  const primary = view.executors[0];
  if (primary === undefined) throw new Error('seeded session has no executor');
  const secondary = view.executors[1] ?? primary;
  const ownerOf = (index: number, stride: number): ExecutorRef => (index % stride === 0 ? secondary : primary);

  const orders = Array.from({ length: ORDER_COUNT }, (_, index) => {
    const owner = ownerOf(index, 3);
    const side = index % 2 === 0 ? 'buy' : 'sell';
    return {
      clientOrderId: `e2e-order-${String(index + 1).padStart(3, '0')}`,
      executorId: owner.executorId,
      accountId: owner.accountId,
      mode: 'paper',
      status: index % 7 === 0 ? 'canceled' : index % 4 === 0 ? 'filled' : 'ack',
      side,
      qty: '0.001',
      price: String(60_000 + index * 10),
      instrument: side === 'buy' ? 'BTC/USDT' : 'ETH/USDT',
      // 新到旧：第一行永远是最新那笔。
      time: now - index * HOUR,
    };
  });

  const fills = Array.from({ length: FILL_COUNT }, (_, index) => {
    const owner = ownerOf(index, 2);
    const side = index % 2 === 0 ? 'buy' : 'sell';
    return {
      fillId: `e2e-fill-${String(index + 1).padStart(3, '0')}`,
      orderId: orders[index % orders.length]!.clientOrderId,
      executorId: owner.executorId,
      accountId: owner.accountId,
      mode: 'paper',
      qty: '0.001',
      price: String(60_000 + index * 10),
      fee: '0.01',
      instrument: side === 'buy' ? 'BTC/USDT' : 'ETH/USDT',
      side,
      source: index % 5 === 0 ? 'external' : 'session',
      time: now - index * (HOUR / 2),
    };
  });

  return { ...view, orders, fills };
}

/** 只匹配 `GET /dsh-invest/executor-sessions/:id`，不碰 /pause、/actions 等子路由。 */
function isSessionSnapshot(url: URL): boolean {
  const parts = url.pathname.split('/').filter((part) => part !== '');
  return parts.length === 3 && parts[0] === 'dsh-invest' && parts[1] === 'executor-sessions';
}

/** 装快照替身；第一次请求拿真快照，之后一直回同一份。 */
async function mockRecords(page: Page, now: number): Promise<void> {
  let mocked: SessionViewLike | undefined;
  await page.route(isSessionSnapshot, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    if (mocked === undefined) {
      const response = await route.fetch();
      mocked = withSyntheticRecords(await response.json() as SessionViewLike, now);
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(mocked),
    });
  });
}

test.describe('US-EXEC-RECORDS 订单历史 / 成交历史的分页、预加载与过滤', () => {
  test('首屏一页，下滑自动加载，过滤器把两个历史页都收窄', async ({ page }, testInfo) => {
    page.on('console', (message) => { if (message.type() === 'error') console.log('CONSOLE_ERROR', message.text()); });
    page.on('pageerror', (error) => { console.log('PAGEERROR', error.stack ?? error.message); });
    test.setTimeout(180_000);
    await openTrading(page);
    const seeded = await seedJsonlSession(page, unique('e2e-records'), 'e2e-records');
    expect(seeded.executorSessionId).not.toBe('');
    await persistWorkspaceView(page, seeded);

    // 先触发一次迁移，避免 mock 在 session 还没能打开时抓到 404 并缓存。
    await page.evaluate(async () => { await fetch('/dsh-invest/executor-sessions'); });
    await mockRecords(page, Date.now());
    await page.reload();
    await openTrading(page);

    const shell = page.locator('[data-executor-session-page]');
    await expect(shell).toBeVisible({ timeout: 25_000 });
    await expect(shell.locator('[data-session-status="running"]')).toBeVisible({ timeout: 20_000 });

    await shell.locator('[data-view-tab="history"]').click();
    const orders = shell.locator('[data-records="orders"]');
    await expect(orders).toBeVisible();
    await expect(orders).toHaveAttribute('data-page-size', '20');
    await expect(orders.locator('[data-record-count]')).toHaveText(new RegExp(String(ORDER_COUNT)));
    await expect(orders.locator('[data-record-row]')).toHaveCount(20);
    await expect(orders.locator('[data-record-row]').first()).toContainText('e2e-order-001');
    await expect(orders.locator('[data-record-row]').first()).toContainText(/买入|Buy/i);
    await expect(orders.locator('[data-record-progress]')).toHaveText(/已加载 20|Loaded 20/i);
    await page.screenshot({ path: testInfo.outputPath('us-records-orders-top.png'), fullPage: true });

    // 滚到底：预加载区先追加，继续下滑就是无限加载。这里只证明它真的长了。
    await orders.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect.poll(async () => orders.locator('[data-record-row]').count(), { timeout: 10_000 }).toBeGreaterThan(20);
    await expect(orders.locator('[data-record-more]')).toContainText(/更早|earlier/i);

    // 手动补到「已加载全部」，顺带证明末尾有终止状态，不会无限追加。
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const button = orders.locator('[data-load-more]');
      if (await button.count() === 0) break;
      await button.click();
    }
    await expect(orders.locator('[data-record-row]')).toHaveCount(ORDER_COUNT);
    const end = orders.locator('[data-record-end]');
    await expect(end).toHaveText(new RegExp(`(已加载全部|Loaded all|All) ${String(ORDER_COUNT)}`, 'i'));
    await end.scrollIntoViewIfNeeded();
    await expect(end).toBeVisible();
    await page.waitForTimeout(150);
    await page.screenshot({ path: testInfo.outputPath('us-records-orders-end.png'), fullPage: true });

    // 方向过滤：45 笔里 22 笔卖出，窗口回到第一页。
    await orders.locator('[data-filter="side"]').click();
    await page.locator('[data-filter-option="sell"]').click();
    await expect(orders.locator('[data-record-count]')).toHaveText(/22/);
    await expect(orders.locator('[data-record-row]')).toHaveCount(20);
    await expect(orders.locator('[data-record-row]').first()).toContainText(/卖出|Sell/i);
    await expect(orders.locator('[data-filter="side"]')).toHaveAttribute('data-filter-active', 'true');
    await page.screenshot({ path: testInfo.outputPath('us-records-orders-filtered.png'), fullPage: true });

    await orders.locator('[data-filter-clear]').click();
    await expect(orders.locator('[data-record-count]')).toHaveText(new RegExp(String(ORDER_COUNT)));

    // 成交历史走同一套窗口，但过滤字段是标的。
    await shell.locator('[data-view-tab="fills"]').click();
    const fills = shell.locator('[data-records="fills"]');
    await expect(fills.locator('[data-record-count]')).toHaveText(new RegExp(String(FILL_COUNT)));
    await expect(fills.locator('[data-record-row]')).toHaveCount(20);
    await fills.locator('[data-filter="symbol"]').click();
    await page.locator('[data-filter-option="ETH/USDT"]').click();
    await expect(fills.locator('[data-record-count]')).toHaveText(/15/);
    for (const row of await fills.locator('[data-record-row]').all()) {
      await expect(row).toContainText('ETH/USDT');
      await expect(row).not.toContainText('BTC/USDT');
    }
    await page.screenshot({ path: testInfo.outputPath('us-records-fills-filtered.png'), fullPage: true });
  });
});
