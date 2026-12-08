// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：行情页的十个分类 tab、全球/A 股两页、手势、粘滞视差、分类索引、
 * 详情页与窄栏/深色主题。
 *
 * 真实 DSH 页面 + 真实公开行情：断言只看「出现/消失/顺序/几何」，不绑具体数字。
 */

import { expect, test } from '@playwright/test';
import { selectAcross, touchDrag } from '../../support/touch.ts';
import { marketPanel, marketTab, openMarket, openMarketTab, waitForRows } from '../../support/market.ts';

test.describe('US-17 行情页的分类版式', () => {
  test('十个分类 tab，默认落在全球，三区域指数有真实报价', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const panel = await openMarket(page);

    const tabs = panel.getByRole('tab');
    await expect(tabs).toHaveCount(10, { timeout: 20_000 });
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    // 默认是「全球」页：九格指数（三个区域）+ 八格股指期货 + 资讯。
    const indices = panel.locator('section[data-section="global-indices"]');
    const regions = indices.locator('.dsh-invest-market-quote-region');
    await expect(regions).toHaveCount(3, { timeout: 20_000 });
    await expect(regions.nth(0)).toContainText(/亚太市场|Asia-Pacific/);
    await expect(indices.locator('.dsh-invest-market-quote-item')).toHaveCount(9, { timeout: 20_000 });
    await expect(indices.locator('.dsh-invest-market-quote-price').first()).toContainText(/\d/, { timeout: 90_000 });
    // 跨资产条在首位：六格；至少一格有报价。
    const crossAsset = panel.locator('section[data-section="cross-asset"]');
    await expect(crossAsset.locator('.dsh-invest-market-cross-asset-cell')).toHaveCount(6, { timeout: 20_000 });
    await expect(crossAsset).toContainText(/\d+\.\d+/, { timeout: 90_000 });
    const futures = panel.locator('section[data-section="index-futures"]');
    await expect(futures.locator('.dsh-invest-market-quote-item')).toHaveCount(8, { timeout: 20_000 });
    await expect(futures).toContainText(/股指期货|Index futures/);
    // 已挂载的页都离开 loading（数据 / 空 / 可重试失败之一）；不允许永恒转圈。
    // 只看当前页：相邻页在不可见时不订阅，骨架是预期状态。
    const globalPanel = panel.locator('[role="tabpanel"][data-category="global"]');
    await expect(globalPanel.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
    await expect(panel).toHaveAttribute('data-scrolled', 'false');

    await page.screenshot({ path: testInfo.outputPath('market-global.png'), fullPage: true });

    // 要闻/快讯在下方，滚到位再拍一张。
    await panel.locator('section[data-section="news"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('market-news.png'), fullPage: true });
    await panel.evaluate((element) => { element.scrollTop = 0; });
  });

  test('A 股页：大盘/板块/个股三段，各自的分区与数据都可断言', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openMarket(page);
    const aShare = await openMarketTab(page, 'a-share');
    const segments = aShare.locator('.dsh-invest-market-segment');

    await expect(segments).toHaveCount(3, { timeout: 20_000 });
    // 默认「大盘」：指数 / 脉搏 / 估值（有候选就画）/ 主力资金。
    const sectionIds = await aShare.locator('section[data-section]').evaluateAll(
      (nodes) => nodes.map((node) => node.getAttribute('data-section')),
    );
    expect(sectionIds).toEqual(expect.arrayContaining([
      'indices', 'pulse', 'distribution', 'size-style', 'sentiment', 'limit-review', 'capital-flow',
    ]));
    expect(sectionIds.length).toBeGreaterThanOrEqual(8);
    // 三块新卡片各自独立：东财 push2 限流时它们出可重试的失败，不能因此判整页失败。
    const distribution = aShare.locator('section[data-section="distribution"]');
    await expect(distribution.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
    const bars = await distribution.locator('.dsh-invest-market-distribution-bar').count();
    if (bars > 0) expect(bars).toBe(13);
    else await expect(distribution).toContainText(/重试|Retry/);

    const sizeStyle = aShare.locator('section[data-section="size-style"]');
    await expect(sizeStyle.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
    const sizeCells = await sizeStyle.locator('.dsh-invest-market-size-cell').count();
    if (sizeCells > 0) expect(sizeCells).toBe(4);
    else await expect(sizeStyle).toContainText(/重试|Retry/);

    const limitReview = aShare.locator('section[data-section="limit-review"]');
    await expect(limitReview.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
    await expect(limitReview).toContainText(/昨日涨停|Yesterday|重试|Retry/);
    await limitReview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('market-limit-review.png'), fullPage: true });
    await expect(aShare.locator('section[data-section="sentiment"]')).toContainText(/涨停|Limit-up/);
    await expect(aShare.locator('.dsh-invest-market-index-price').first()).toContainText(/\d/, { timeout: 90_000 });
    await expect(aShare.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
    await page.screenshot({ path: testInfo.outputPath('market-a-share.png'), fullPage: true });
    await aShare.locator('section[data-section="capital-flow"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('market-capital.png'), fullPage: true });

    // 「板块」：板块热点 + 热门板块。
    await segments.nth(1).click();
    await expect(segments.nth(1)).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
    await expect(aShare.locator('section[data-section]')).toHaveCount(3, { timeout: 20_000 });
    await expect(aShare).toContainText(/板块热力|Sector heat/);
    // 热力网格在打开这一页时才订阅：等它离开骨架（数据或可重试的失败）。
    await expect(aShare.locator('section[data-section="sector-heat"] .dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
    await expect(aShare).toContainText(/板块热点|Sector hotspots/);
    await expect(aShare).toContainText(/热门板块|Hot sectors/);
    await page.screenshot({ path: testInfo.outputPath('market-sectors.png'), fullPage: true });

    // 「个股」：涨停池 + 龙虎榜 + 四张排行榜。
    await segments.nth(2).click();
    await expect(segments.nth(2)).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
    await expect(aShare.locator('section[data-section]')).toHaveCount(3, { timeout: 20_000 });
    await expect(aShare).toContainText(/涨停池|Limit-up pool/);
    await expect(aShare).toContainText(/龙虎榜|Billboard/);
    await expect(aShare).toContainText(/个股排行|Stock movers/);
    await aShare.locator('section[data-section="limit-up"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('market-limit-up.png'), fullPage: true });
    await aShare.locator('section[data-section="movers"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('market-movers.png'), fullPage: true });
  });

  test('滑动手势：拖拽 / 触控板 / 键盘都能翻页', async ({ page }) => {
    test.setTimeout(180_000);
    const panel = await openMarket(page);
    const tabs = panel.getByRole('tab');
    const pager = panel.locator('.dsh-invest-market-pager-viewport');

    // ── 鼠标横拖只选文字、不翻页 ──────────────────────────────────
    // 报价格是 <button>（浏览器不允许拖选按钮文字），拿分区标题做选字目标。
    const sectionTitle = panel.locator('section[data-section="global-indices"] .dsh-invest-market-section-title').first();
    await expect(sectionTitle).toBeVisible({ timeout: 20_000 });
    const selected = await selectAcross(page, sectionTitle);
    expect(selected.trim().length).toBeGreaterThan(0);
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-dsh-invest-page-stack]')).toHaveCount(0);
    await page.evaluate(() => { window.getSelection()?.removeAllRanges(); });

    // ── 触摸拖拽仍翻页 ────────────────────────────────────────────
    const box = await pager.boundingBox();
    expect(box).not.toBeNull();
    await touchDrag(page, box!, { from: 0.82, to: 0.18, y: box!.y + 60 });
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
    await page.waitForTimeout(350);

    // ── 触控板横滑：一次手势只翻一页 ──
    await pager.hover();
    await page.mouse.wheel(120, 0);
    await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
    await page.waitForTimeout(350);

    // ── 键盘 Home 回第一项 ──
    await panel.getByRole('tablist').press('Home');
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
  });

  test('滚动后分类条粘在顶部，页头位移并淡出（视差）', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    // 用矮视口 + 内容最多的「个股」段，保证一定滚得动：视差/粘滞要的是几何，
    // 不是某个高度下的版式。涨停池来自 push2ex（与 push2 的横截面数据不同源）。
    await page.setViewportSize({ width: 1440, height: 520 });
    const panel = await openMarket(page);
    const aShare = await openMarketTab(page, 'a-share');
    await aShare.locator('[data-segment="stocks"]').click();
    await expect(aShare.locator('.dsh-invest-market-limit-up-row').first()).toBeVisible({ timeout: 90_000 });
    await expect.poll(
      () => panel.evaluate((element) => element.scrollHeight - element.clientHeight),
      { timeout: 20_000 },
    ).toBeGreaterThan(100);
    await panel.evaluate((element) => {
      element.scrollTop = Math.min(element.scrollHeight - element.clientHeight, 240);
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    await page.waitForTimeout(350);
    const geometry = await panel.evaluate((element) => {
      const stick = element.querySelector('.dsh-invest-market-stick');
      const hero = element.querySelector('.dsh-invest-market-hero-inner');
      if (stick === null || hero === null) return null;
      const rootBox = element.getBoundingClientRect();
      const stickBox = stick.getBoundingClientRect();
      const style = getComputedStyle(hero);
      return {
        scrolled: element.getAttribute('data-scrolled'),
        offset: stickBox.top - rootBox.top,
        transform: style.transform,
        opacity: Number(style.opacity),
        scrollTop: element.scrollTop,
      };
    });
    expect(geometry).not.toBeNull();
    expect(geometry!.scrollTop).toBeGreaterThan(100);
    expect(geometry!.scrolled).toBe('true');
    // 分类条粘在顶部（允许 1px 亚像素差）。
    expect(Math.abs(geometry!.offset)).toBeLessThanOrEqual(1);
    // 页头按滚动距离位移，并且已经淡出到看不见。
    expect(geometry!.transform).not.toBe('none');
    expect(geometry!.opacity).toBeLessThan(0.2);
    await page.screenshot({ path: testInfo.outputPath('market-scrolled.png') });
  });
});

test.describe('US-17b 其余分类与缺口', () => {
  test('港股 / 美股 / 期货 / 黄金：每条分类都有自己的报价板', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await openMarket(page);

    const cases = [
      ['hk', /恒生|Hang Seng/, /蓝筹|Blue chips/, /港股科技|HK tech/, 'market-hk.png'],
      ['us', /道琼斯|Dow Jones/, /科技龙头|Mega caps/, /中概股|China ADRs/, 'market-us.png'],
      ['futures', /沪金|Shanghai gold/, /外盘|Overseas futures/, /国债期货|Treasury futures/, 'market-futures.png'],
      ['gold', /伦敦金|London gold/, /现货|Spot/, /黄金 ETF|Gold ETFs/, 'market-gold.png'],
    ] as const;
    let checked = 0;
    for (const [id, text, group, extra, shot] of cases) {
      const tab = await openMarketTab(page, id);
      // 新浪 hq 会限速：先等（并点页面自己的重试），拿不到就截图后跳过这一页，
      // 不把整条故事判死 —— 上游限速不是界面的缺陷。
      if (!await waitForRows(page, tab)) {
        console.log(`SKIP ${id}: 上游暂时不可达`);
        await page.screenshot({ path: testInfo.outputPath(`${shot}-unavailable.png`), fullPage: true });
        continue;
      }
      await expect(tab).toContainText(text, { timeout: 60_000 });
      await expect(tab).toContainText(group, { timeout: 20_000 });
      await expect(tab).toContainText(extra, { timeout: 20_000 });
      await expect(tab.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
      await page.screenshot({ path: testInfo.outputPath(shot), fullPage: true });
      checked += 1;
    }
    if (checked === 0) test.skip(true, '四个报价页的上游都暂时不可达');
  });

  test('ETF / 可转债 / 加密货币：榜单各有真实行与数据源说明', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await openMarket(page);

    const etf = await openMarketTab(page, 'etf');
    if (!await waitForRows(page, etf)) test.skip(true, '东财 ETF 榜单上游暂时不可达');
    await expect(etf).toContainText(/成交额|turnover/, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('market-etf.png'), fullPage: true });

    const convertible = await openMarketTab(page, 'convertible');
    if (!await waitForRows(page, convertible)) test.skip(true, '新浪可转债榜单上游暂时不可达');
    await expect(convertible).toContainText(/可转债|Convertible bonds/, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('market-convertible.png'), fullPage: true });

    const crypto = await openMarketTab(page, 'crypto');
    if (!await waitForRows(page, crypto)) test.skip(true, 'CoinGecko 市值榜上游暂时不可达');
    await expect(crypto).toContainText(/CoinGecko/, { timeout: 20_000 });
    await expect(crypto).toContainText(/BTC 占比|BTC dominance/, { timeout: 20_000 });
    await expect(crypto.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 60_000 });
    await page.screenshot({ path: testInfo.outputPath('market-crypto.png'), fullPage: true });
  });

  test('ETF 榜单点行打开行情页自带的 ETF 详情：持仓优先、K 线可用', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await openMarket(page);
    const etf = await openMarketTab(page, 'etf');
    if (!await waitForRows(page, etf, 90_000)) test.skip(true, '东财 ETF 榜单上游暂时不可达');

    // 窄栏一次只看一张榜；默认榜没有行时用页面自己的分段控件切到有行的那张。
    const activeRow = etf.locator('.dsh-invest-market-etf-lane[data-active="true"] .dsh-invest-market-etf-row.is-clickable');
    const segments = etf.locator('.dsh-invest-market-etf-switch .dsh-invest-market-segment');
    for (let index = 0; index < await segments.count() && await activeRow.count() === 0; index += 1) {
      await segments.nth(index).click();
    }
    if (await activeRow.count() === 0) test.skip(true, 'ETF 榜单没有可点的行');
    await activeRow.first().click();
    const detail = page.getByTestId('instrument-detail-page').last();
    await expect(detail).toBeVisible({ timeout: 20_000 });
    // 行情页给 ETF 用自家模板（基金报价带 + 持仓优先），不是核心的通用 etf 模板。
    await expect(detail).toHaveAttribute('data-template', 'market:etf');
    await expect(detail.locator('.dsh-invest-market-etf-hero')).toBeVisible();

    // 持仓排第一并默认选中；载荷由东财 F10 提供，成功/空/失败都算接对。
    const holdings = detail.locator('[data-testid="instrument-detail-tab-market:etf-holdings-view"]');
    await expect(holdings).toBeVisible({ timeout: 10_000 });
    await expect(holdings).toHaveAttribute('aria-selected', 'true');
    await expect(detail.getByTestId('market-etf-holdings')).toContainText(
      /持仓|Holdings|暂无数据|No data|加载失败|Failed to load|正在加载|Loading/i,
      { timeout: 30_000 },
    );
    await expect(detail.getByTestId('instrument-detail-chart')).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
    await page.screenshot({ path: testInfo.outputPath('market-etf-detail.png'), fullPage: true });

    await page.getByTestId('instrument-detail-back').last().click();
    await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 20_000 });
  });

  test('加密货币点行打开 Binance 详情，K 线能出数', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openMarket(page);
    const crypto = await openMarketTab(page, 'crypto');
    if (!await waitForRows(page, crypto, 120_000)) test.skip(true, 'CoinGecko 上游暂时不可达');

    await crypto.locator('[data-module="coin-cap"] .dsh-invest-market-row.is-clickable').first().click();
    await expect(page.locator('.dsh-invest-page-stack')).toBeVisible({ timeout: 20_000 });
    // 装 Binance 时 stock 模板会画 K 线；chart 的 ready 是这条故事的核心断言。
    await expect(page.getByTestId('instrument-detail-chart')).toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
    await page.screenshot({ path: testInfo.outputPath('market-crypto-detail.png'), fullPage: true });
    await page.getByTestId('instrument-detail-back').last().click();
    await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 20_000 });
  });

  test('行情页详情页的盘口 tab：与面板同一套五档 + 逐笔', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await openMarket(page);
    const crypto = await openMarketTab(page, 'crypto');
    if (!await waitForRows(page, crypto, 120_000)) test.skip(true, 'CoinGecko 上游暂时不可达');

    await crypto.locator('[data-module="coin-cap"] .dsh-invest-market-row.is-clickable').first().click();
    // 图表区里还挂着 dock 实例（同样是 instrument-detail-page），按 data-variant 收窄到整页。
    const detail = page.locator('[data-testid="instrument-detail-page"][data-variant="page"]').last();
    await expect(detail).toBeVisible({ timeout: 20_000 });
    // 页面变体必须自己把详情实例标成可见；否则 tab 的数据永远停在 loading。
    // 图表区里 dock 实例的 tab 条也 portal 在这棵树里；整页的 tab 条在后面。
    await detail.getByTestId('instrument-detail-tab-core:depth').last().click();
    await expect(detail.getByTestId('stock-detail-depth')).toBeVisible({ timeout: 60_000 });
    await expect(detail.getByTestId('stock-detail-bid-1')).toContainText('.');
    await expect(detail.getByTestId('stock-detail-trades')).toBeVisible();
    await expect(detail.getByTestId('stock-detail-trade').first()).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('market-page-depth.png'), fullPage: true });
    await page.getByTestId('instrument-detail-back').last().click();
  });

  test('行情设置：隐藏模块后不画，刷新后仍生效，恢复默认可逆', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openMarket(page);
    const global = await openMarketTab(page, 'global');
    await expect(global.locator('section[data-section="global-indices"]')).toHaveCount(1);

    await global.getByTestId('market-customize').click();
    const dialog = page.getByTestId('market-settings-dialog');
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-settings-toggle="global.indices"]').click();
    await page.getByTestId('market-settings-close').click();
    await expect(dialog).toHaveCount(0);
    await expect(global.locator('section[data-section="global-indices"]')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('market-settings.png'), fullPage: true });

    // 设置存 localStorage：刷新后仍然生效。
    await page.reload();
    await openMarket(page);
    const again = await openMarketTab(page, 'global');
    await expect(again.locator('section[data-section="global-indices"]')).toHaveCount(0);

    // 恢复默认。
    await again.getByTestId('market-customize').click();
    await dialog.getByRole('button', { name: /恢复默认|Reset/ }).click();
    await page.getByTestId('market-settings-close').click();
    await expect(again.locator('section[data-section="global-indices"]')).toHaveCount(1);
  });

  test('全球指数详情：恒生有 K 线，日经只有报价', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openMarket(page);
    const global = await openMarketTab(page, 'global');
    if (!await waitForRows(page, global, 90_000)) test.skip(true, '新浪全球指数上游暂时不可达');

    await global.locator('[data-quote-id="hsi"]').click();
    await expect(page.locator('.dsh-invest-page-stack')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('instrument-detail-chart').last())
      .toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
    await expect(page.locator('[data-testid="instrument-detail-tab-market:world-quote"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('market-world-quote').last()).toContainText(/新浪|Sina/, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('market-global-index-detail.png'), fullPage: true });
    await page.getByTestId('instrument-detail-back').last().click();
    await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 20_000 });

    // 日经：腾讯没有可用 K 线，走 quote-only 模板，但仍有报价 tab。
    await global.locator('[data-quote-id="nikkei"]').click();
    await expect(page.locator('.dsh-invest-page-stack')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('instrument-detail-chart')).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator('[data-testid="instrument-detail-tab-market:world-quote"]')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('market-world-quote').last()).toContainText(/没有可用的 K 线|No candles/, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('market-global-index-quote-only.png'), fullPage: true });
    await page.getByTestId('instrument-detail-back').last().click();
    await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 20_000 });
  });

  test('全部分类：九行索引、覆盖度徽标，点一行切过去', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openMarket(page);
    const all = await openMarketTab(page, 'all');

    await expect(all.locator('.dsh-invest-market-category-row')).toHaveCount(9, { timeout: 20_000 });
    await expect(all.locator('.dsh-invest-market-category-badge.is-full').first()).toBeVisible();
    await expect(all.locator('.dsh-invest-market-category-badge.is-partial').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('market-all.png'), fullPage: true });

    await all.locator('.dsh-invest-market-category-row[data-category="a-share"]').click();
    await expect(marketTab(page, 'a-share')).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
    await expect(marketPanel(page, 'a-share').locator('section[data-section="indices"]')).toBeVisible();
  });
});

test.describe('US-17c 详情与重开', () => {
  test('A 股点指数卡进详情：面板内整页，返回仍停在 A 股', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openMarket(page);
    const aShare = await openMarketTab(page, 'a-share');
    await expect(aShare.locator('.dsh-invest-market-index-price').first()).toContainText(/\d/, { timeout: 90_000 });

    const card = aShare.locator('.dsh-invest-market-index.is-clickable').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();

    // 详情是面板里的整页（核心页面栈），不是盖住整个应用的窗口级浮层。
    await expect(page.locator('.dsh-invest-page-stack')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.dsh-invest-instrument-overlay')).toHaveCount(0);
    const price = page.getByTestId('instrument-detail-price').last();
    await expect(price).not.toHaveText('—', { timeout: 20_000 });
    // 指数 K 线由腾讯 venue 提供；这里钉住「不是永远 Loading candles」。
    await expect(page.getByTestId('instrument-detail-chart').last())
      .toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
    await expect(page.locator('.dsh-invest-instrument-fact').first()).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('market-index-detail.png'), fullPage: true });

    // 返回：页面栈弹出，回到 A 股 tab（不是被重置回全球）。
    await page.getByTestId('instrument-detail-back').last().click();
    await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 20_000 });
    await expect(marketTab(page, 'a-share')).toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    await expect(aShare.locator('section[data-section="indices"]')).toBeVisible({ timeout: 20_000 });
  });

  test('整页刷新后再开 A 股：第一帧先画缓存，不闪骨架', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const panel = await openMarket(page);
    await openMarketTab(page, 'a-share');
    await expect(panel.locator('.dsh-invest-market-index-price').first()).toContainText(/\d/, { timeout: 90_000 });
    // 同步镜像真的落了盘（浏览器层），宿主 SQLite 那一层由更早的用例覆盖。
    // 镜像上限 32 条：先访问过的分类多，最早的那条可能被 LRU 挤掉；断言「A 股自己的
    // 数据集确实在镜像里」，而不是钉死某一条。
    await expect.poll(async () => page.evaluate(
      () => localStorage.getItem('dsh-invest-market:datasets:v1') ?? '',
    ), { timeout: 20_000 }).toContain('market:a-share-indices');

    await page.reload();
    await openMarket(page);
    const again = await openMarketTab(page, 'a-share');
    await expect(again.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 5_000 });
    await expect(again.locator('.dsh-invest-market-index-price').first()).toContainText(/\d/, { timeout: 5_000 });
    await page.screenshot({ path: testInfo.outputPath('market-reload.png'), fullPage: true });
  });

  test('指数卡 → 相关 ETF tab（需要 LIXINGER_TOKEN）', async ({ page }, testInfo) => {
    test.skip((process.env.LIXINGER_TOKEN ?? '') === '', '没有 LIXINGER_TOKEN，跳过相关 ETF 故事');
    test.setTimeout(180_000);
    await openMarket(page);
    const aShare = await openMarketTab(page, 'a-share');
    await expect(aShare.locator('.dsh-invest-market-index-price').first()).toContainText(/\d/, { timeout: 90_000 });
    await aShare.locator('.dsh-invest-market-index.is-clickable').first().click();

    const tab = page.locator('[data-testid="instrument-detail-tab-market:related-etfs"]').last();
    await expect(tab).toBeVisible({ timeout: 20_000 });
    await tab.click();
    const body = page.getByTestId('market-related-etfs').last();
    await expect(body).toBeVisible({ timeout: 20_000 });
    await expect(body).toContainText(/ETF|暂无数据|No data|加载失败|Failed to load/, { timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('market-related-etfs.png'), fullPage: true });
  });
});

test.describe('US-17d 深色与窄栏', () => {
  test('深色主题下全球页与 A 股页都还分得清', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ colorScheme: 'dark' });
    const panel = await openMarket(page);
    await expect(panel.locator('section[data-section="global-indices"] .dsh-invest-market-quote-region')).toHaveCount(3, { timeout: 20_000 });
    await expect(panel.locator('section[data-section="global-indices"] .dsh-invest-market-quote-price').first()).toContainText(/\d/, { timeout: 90_000 });
    await expect(panel.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
    await page.screenshot({ path: testInfo.outputPath('market-dark-global.png'), fullPage: true });

    const aShare = await openMarketTab(page, 'a-share');
    await expect(aShare.locator('.dsh-invest-market-index-price').first()).toContainText(/\d/, { timeout: 90_000 });
    await page.screenshot({ path: testInfo.outputPath('market-dark-a-share.png'), fullPage: true });
    await aShare.locator('section[data-section="pulse"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('market-dark-pulse.png'), fullPage: true });
  });

  test('页头：搜索居中，右侧没有更新时间与刷新；分类页底部一个「自定义布局」', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const panel = await openMarket(page);
    const hero = panel.locator('.dsh-invest-market-hero');
    const trigger = panel.getByTestId('market-search-trigger');
    await expect(trigger).toBeVisible();
    await expect(trigger).toContainText(/输入代码或名称|Ticker or name/);
    // 搜索按钮在页头正中（含 8px 亚像素容差）。
    const heroBox = await hero.boundingBox();
    const triggerBox = await trigger.boundingBox();
    expect(heroBox).not.toBeNull();
    expect(triggerBox).not.toBeNull();
    const heroCenter = heroBox!.x + heroBox!.width / 2;
    const triggerCenter = triggerBox!.x + triggerBox!.width / 2;
    expect(Math.abs(heroCenter - triggerCenter)).toBeLessThanOrEqual(8);
    // 右侧不再有更新时间、刷新与设置图标。
    await expect(hero.locator('.dsh-invest-market-icon-button')).toHaveCount(0);
    await expect(hero).not.toContainText(/更新于|Updated/);
    await page.screenshot({ path: testInfo.outputPath('market-hero-search.png'), fullPage: true });

    // 点开搜索：核心 symbol search 弹窗。
    await trigger.click();
    const dialog = page.getByTestId('batch-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByTestId('batch-input')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('market-search-dialog.png'), fullPage: true });
    await dialog.locator('.dsh-invest-watchlist-add-close').click();
    await expect(dialog).toHaveCount(0);

    // 底部：本页唯一的设置入口（相邻页也挂载着，按面板收窄）。
    const global = panel.locator('[role="tabpanel"][data-category="global"]');
    const customize = global.getByTestId('market-customize');
    await customize.scrollIntoViewIfNeeded();
    await expect(customize).toBeVisible();
    await expect(customize).toContainText(/自定义布局|Customize layout/);
    await page.screenshot({ path: testInfo.outputPath('market-layout-footer.png'), fullPage: true });
    await customize.click();
    await expect(page.getByTestId('market-settings-dialog')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('market-layout-dialog.png'), fullPage: true });
    await page.getByTestId('market-settings-close').click();
  });

  test('窄栏（720px、390px）：分类条可横滑，搜索按钮在视口内', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    for (const [width, name] of [[720, 'narrow'], [390, 'phone']] as const) {
      await page.setViewportSize({ width, height: 900 });
      const panel = await openMarket(page);
      const tabs = panel.getByRole('tab');
      await expect(tabs).toHaveCount(10, { timeout: 20_000 });
      // 分类条自己横向滚动，而不是把页面撑宽（720px 时十项刚好放得下）。
      const strip = panel.locator('.dsh-invest-market-stick');
      const overflow = await strip.evaluate((element) => element.scrollWidth > element.clientWidth);
      if (width <= 390) expect(overflow).toBe(true);
      expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      const search = panel.getByTestId('market-search-trigger');
      await expect(search).toBeVisible();
      await expect(search).toBeInViewport();
      await expect(panel.locator('.dsh-invest-market-loading')).toHaveCount(0, { timeout: 90_000 });
      await page.screenshot({ path: testInfo.outputPath(`market-${name}.png`), fullPage: true });
    }
  });
});
