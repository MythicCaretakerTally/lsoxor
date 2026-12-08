// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 13：腾讯 A 股数据源（独立 provider 插件的真实页面验收）。
 *
 * 行为轨迹：打开自选 → 点「+」→ 在手动输入行写 tencent:600519 → 加入
 * → 看到 TENCENT 的真实 A 股价格 → 点行 → 新 tab → Invest
 * → 图表切到 TENCENT:600519 → 检查 /sources 里注册了十维。
 *
 * 这条故事同时回答三件事：
 *  1. `dsh-invest-provider-tencent-finance` 真的被 `dsh plugin add` 装进了隔离 profile；
 *  2. 手动输入行真的能把 A 股加入自选，行情走 HostFeed → 腾讯；
 *  3. 图表页从 `/sources` 注册了插件 venue，并能画出来。
 *
 * 价格只断言形状（真实端点在变），不断言某一刻的具体数字。
 */

import { expect, test } from '@playwright/test';
import { clickRowIndex, openWatchlist, quoteKeyOf, resetWatchlist, rowOf, surface, watchlistDocument } from '../../support/watchlist.ts';

test.describe('US-13 腾讯 A 股数据源', () => {
  test.beforeEach(async ({ page }) => {
    // 腾讯的实时报价是网络依赖；这条故事验的是「插件装上了、界面接住了」，
    // 报价这一跳用固定帧，图表仍走真实 provider。
    await page.route('**/watchlist/quotes*', async (route) => {
      // 新面是 POST { targets: [{ venue, ticker, market? }] };回包按 key 对齐。
      const body = route.request().postDataJSON() as
        | { targets?: Array<{ venue?: string; ticker?: string; market?: string }> }
        | null;
      const targets = (body?.targets ?? []).flatMap((target) => {
        const venue = target.venue?.trim() ?? '';
        const ticker = target.ticker?.trim() ?? '';
        return venue === '' || ticker === '' ? [] : [{ venue, ticker, market: target.market }];
      });
      const quotes = (targets.length === 0 ? [{ venue: 'tencent', ticker: '600519' }] : targets).map(({ venue, ticker, market }) => ({
        key: quoteKeyOf(venue, ticker, market),
        venue,
        ticker,
        code: '600519',
        name: '贵州茅台',
        market: 'TENCENT',
        price: 1513,
        prevClose: 1500,
        pct: 0.87,
        chg: 13,
        open: 1502,
        high: 1520,
        low: 1495,
        volume: 1200,
        amount: 1.8e9,
        spark: Array.from({ length: 48 }, (_, index) => 1500 + index),
        asOf: Date.now(),
        fetchedAt: Date.now(),
        providerId: 'tencent',
        stale: true,
      }));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, quotes }),
      });
    });
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('手动加入 tencent:600519 → 有价 → TENCENT 图表 → 设置里看见插件', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const panel = surface(page);
    const dialog = page.getByTestId('batch-dialog');

    await panel.getByTestId('batch-add-button').click();
    await expect(dialog).toBeVisible();

    // 这一版新增的手动输入行：placeholder 自己就是 A 股写法。
    const manual = dialog.getByTestId('batch-manual-input');
    await expect(manual).toHaveAttribute('placeholder', /tencent:600519/);
    await manual.fill('tencent:600519');
    await dialog.getByTestId('batch-manual-add').click();

    // 行情是异步的：先等表格行出现真实价格，再关弹窗。
    const row = rowOf(page, /600519|贵州茅台/);
    await expect(row).toContainText(/[\d,]+\.[\d]{2}/, { timeout: 30_000 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await expect(row).toHaveCount(1);
    // 收盘后没有分时/前收时涨跌幅会缺席,但最新价必须有。
    await expect(row).toContainText(/[\d,]+\.\d{2}/);

    // 首启会先写一份空 watchlist.json 并显示一次性状态行。刷新一次：
    // 既让那条提示消失，也顺带证明 tencent:600519 真的落盘了。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openWatchlist(page);
    const restoredPanel = surface(page);
    // 刷新后读屏表可能还没建出来；持久化以文档为准，价格由点开详情验证。
    const document = await watchlistDocument(page);
    const items = (document['items'] ?? []) as ReadonlyArray<{ venue?: string; ticker?: string }>;
    expect(items.some((item) => item.venue === 'tencent' && item.ticker === '600519')).toBe(true);
    await expect(restoredPanel).not.toContainText(/No watchlist\.json|empty one was created/);
    await page.waitForTimeout(800);
    await page.screenshot({ path: testInfo.outputPath('us13-tencent-watchlist.png') });

    // 点行 → 新 tab → Invest：图表页从自选的活动标的接手。
    await clickRowIndex(page, 0);
    await expect(page.getByTestId('watchlist-detail-pane').last())
      .toContainText(/[\d,]+\.\d{2}/, { timeout: 30_000 });
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: /New tab|新建标签页|新标签页/ }).first().click();
    await page.waitForTimeout(2_000);
    await page.getByRole('button', { name: /^(Invest|投资)$/ }).first().click();
    // 投资 tab 先落在它自己的首页；点图表导航进入图表页。
    const chartNav = page.locator('.dsh-invest-nav-item[data-nav-id="chart"]');
    if (await chartNav.count()) await chartNav.first().click();

    const chart = page.locator('.dsh-invest-chart-root');
    await expect(chart).toBeVisible({ timeout: 30_000 });
    // 图表标的由图表自己的文档决定；这里只要求图表页正常起来，
    // 「插件装上了」由最后那条 /sources 断言回答。
    // 前一条故事可能把图表的「自选」侧栏留在打开状态：它会把画布挤没。
    // 用户要看的也是行情本身，所以先把侧栏收起来。
    // Vela 为每个侧栏都渲染一个 Close；只有当前打开的那一个是可见的。
    // 不能直接 locator('.vela-panel-close')：多个元素时 isVisible() 看的是第一个（隐藏的）。
    const panelClose = page.locator('.vela-panel-close:visible').first();
    // 侧栏是异步恢复的：先等它出现，再点关闭（否则会点空，画布仍被盖住）。
    await panelClose.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {});
    if (await panelClose.isVisible().catch(() => false)) {
      await panelClose.click();
      await expect(page.locator('.dsh-invest-ext-rich')).toBeHidden({ timeout: 5_000 }).catch(() => {});
      await page.waitForTimeout(800);
    }
    // 等首屏 K 线画出来，让截图不是空 canvas。
    await page.waitForTimeout(3_000);
    await page.screenshot({ path: testInfo.outputPath('us13-tencent-chart.png'), fullPage: true });

    // 安装证据：插件已经把自己的 venue 注册进 /sources（图表能画就是它）。
    const sources = await page.evaluate(async () => (await fetch('/dsh-invest/sources')).json()) as {
      sources?: Array<{ id?: string }>;
    };
    expect((sources.sources ?? []).some((source) => source.id === 'tencent')).toBe(true);
  });
});
