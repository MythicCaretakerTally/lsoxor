// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：标的详情的宽屏状态。
 *
 * 从行情页全屏（约 1380px）打开一只标的，详情应变成两栏：左边图表占满剩余高度，
 * 右边是 tab 条与正文，中间一条分隔条，把手垂直居中；header 把名称、价格与
 * 报价 facts 收成两行。把同一页缩回 900 以下，应回到原来的单列：图表在上、
 * tab 条在下，分隔条隐藏。
 *
 * 只断言几何与可见性，不绑价格数字。
 */

import { expect, test, type Page } from '@playwright/test';
import { openMarket, openMarketTab } from '../../support/market.ts';

/** 打开/收起右栏全屏（宽度跟着视口走，是宽栏的真实路径）。 */
async function setFullscreen(page: Page, open: boolean): Promise<void> {
  const label = open ? /^(Fullscreen|全屏)$/u : /^(Exit fullscreen|退出全屏)$/u;
  await page.getByRole('button', { name: label }).first().click();
  await page.waitForTimeout(400);
}

test.describe('US-17i 标的详情的宽屏状态', () => {
  test('全屏宽度：左图右 tab、可拖分隔条、header 收紧；缩窄回到单列', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const panel = await openMarket(page);
    await setFullscreen(page, true);
    // 全屏是这条故事的被测前提：详情容器必须过 900px 才进两栏。
    await expect.poll(async () => (await panel.boundingBox())?.width ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(900);

    // A 股指数卡走核心的 index 模板（标准布局），不是行情插件的自定义模板。
    const aShare = await openMarketTab(page, 'a-share');
    const card = aShare.locator('.dsh-invest-market-index.is-clickable').first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.click();
    const detail = page.locator('[data-testid="instrument-detail-page"][data-variant="page"]').last();
    await expect(detail).toBeVisible({ timeout: 25_000 });
    const detailBox = await detail.boundingBox();
    expect(detailBox).not.toBeNull();
    expect(detailBox!.width).toBeGreaterThan(900);
    /*
     * 详情页的图表槽里还挂着 Vela 自己的 dock 详情（同样是 instrument-detail-page），
     * 所以所有结构选择器都从页面根的直接子节点取，不能按 testid 全局找。
     */
    const scroll = detail.locator(':scope > [data-testid="instrument-detail-scroll"]');
    const chartBlock = scroll.locator(':scope > .dsh-invest-instrument-chart-block');
    const tabs = scroll.locator(':scope > .dsh-invest-instrument-tabs');
    const splitter = scroll.locator(':scope > .dsh-invest-instrument-splitter');
    await expect(scroll.locator('[data-testid="instrument-detail-chart"]').first())
      .toHaveAttribute('data-status', 'ready', { timeout: 60_000 });

    // ── 两栏几何：tab 条在图的右侧，图一直铺到详情页底边 ──
    await expect(splitter).toBeVisible();
    const chartBox = await chartBlock.boundingBox();
    const tabsBox = await tabs.boundingBox();
    const splitterBox = await splitter.boundingBox();
    expect(chartBox).not.toBeNull();
    expect(tabsBox).not.toBeNull();
    expect(splitterBox).not.toBeNull();
    expect(tabsBox!.x).toBeGreaterThan(chartBox!.x + chartBox!.width - 1);
    expect(Math.abs(tabsBox!.y - chartBox!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs((chartBox!.y + chartBox!.height) - (detailBox!.y + detailBox!.height))).toBeLessThanOrEqual(2);
    // 把手垂直居中在这条分隔线上，而不是顶在某一端。
    const gripBox = await splitter.locator('.dsh-invest-instrument-splitter-grip').boundingBox();
    expect(gripBox).not.toBeNull();
    expect(Math.abs((gripBox!.y + gripBox!.height / 2) - (splitterBox!.y + splitterBox!.height / 2))).toBeLessThanOrEqual(2);

    // ── header 收紧：价格进 header，大报价块的价格让位；facts 变成一条横带 ──
    const header = detail.locator(':scope > [data-testid="instrument-detail-header"]');
    const headerBox = await header.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(headerBox!.height).toBeLessThan(60);
    await expect(header.getByTestId('instrument-detail-header-price')).toBeVisible();
    const quotePrice = scroll.locator(':scope > .dsh-invest-instrument-quote .dsh-invest-instrument-price');
    expect(await quotePrice.evaluate((element) => getComputedStyle(element).display)).toBe('none');
    const factsBox = await scroll.locator(':scope > .dsh-invest-instrument-quote [data-testid="instrument-detail-facts"]').boundingBox();
    expect(factsBox).not.toBeNull();
    expect(factsBox!.width).toBeGreaterThan(400);
    expect(factsBox!.height).toBeLessThan(40);
    await page.screenshot({ path: testInfo.outputPath('market-detail-wide.png'), fullPage: true });

    // ── 拖动分隔条：图表变窄，占比落进本地存储 ──
    await page.mouse.move(splitterBox!.x + splitterBox!.width / 2, splitterBox!.y + splitterBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(splitterBox!.x - 160, splitterBox!.y + splitterBox!.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const afterChart = await chartBlock.boundingBox();
    expect(afterChart).not.toBeNull();
    expect(afterChart!.width).toBeLessThan(chartBox!.width - 80);
    const stored = await page.evaluate(() => localStorage.getItem('dsh-invest:detail-split:v1'));
    expect(Number(stored)).toBeLessThan(60);

    // ── 缩回 900 以下：分隔条隐藏，tab 条回到图表下方 ──
    await page.setViewportSize({ width: 840, height: 900 });
    await page.waitForTimeout(500);
    const narrowBox = await detail.boundingBox();
    expect(narrowBox).not.toBeNull();
    expect(narrowBox!.width).toBeLessThan(900);
    await expect(splitter).toBeHidden();
    const narrowChart = await chartBlock.boundingBox();
    const narrowTabs = await tabs.boundingBox();
    expect(narrowChart).not.toBeNull();
    expect(narrowTabs).not.toBeNull();
    expect(narrowTabs!.y).toBeGreaterThan(narrowChart!.y + narrowChart!.height - 1);
    await page.screenshot({ path: testInfo.outputPath('market-detail-narrow-again.png'), fullPage: true });

    await setFullscreen(page, false).catch(() => undefined);
  });

  test('行情插件的指数模板也走同一套宽屏两栏', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const panel = await openMarket(page);
    await setFullscreen(page, true);
    await expect.poll(async () => (await panel.boundingBox())?.width ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(900);

    await panel.locator('[data-quote-id="hsi"]').click();
    // 行情插件的模板不写 data-variant（core 标准布局才有），按自己的模板 id 取。
    const detail = page.locator('[data-testid="instrument-detail-page"][data-template="market:index"]').last();
    await expect(detail).toBeVisible({ timeout: 25_000 });
    expect((await detail.boundingBox())!.width).toBeGreaterThan(900);

    const scroll = detail.locator(':scope > [data-testid="instrument-detail-scroll"]');
    const chartBlock = scroll.locator(':scope > .dsh-invest-instrument-chart-block');
    const tabs = scroll.locator(':scope > .dsh-invest-instrument-tabs');
    const splitter = scroll.locator(':scope > .dsh-invest-instrument-splitter');
    await expect(scroll.locator('[data-testid="instrument-detail-chart"]').first())
      .toHaveAttribute('data-status', 'ready', { timeout: 60_000 });
    await expect(splitter).toBeVisible();
    const chartBox = await chartBlock.boundingBox();
    const tabsBox = await tabs.boundingBox();
    expect(chartBox).not.toBeNull();
    expect(tabsBox).not.toBeNull();
    expect(tabsBox!.x).toBeGreaterThan(chartBox!.x + chartBox!.width - 1);
    const header = detail.locator(':scope > [data-testid="instrument-detail-header"]');
    await expect(header.getByTestId('instrument-detail-header-price')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('market-detail-wide-plugin-template.png'), fullPage: true });

    // 拖动也走同一份落盘键：两个模板不会各记一套宽度。
    const splitterBox = (await splitter.boundingBox())!;
    await page.mouse.move(splitterBox.x + splitterBox.width / 2, splitterBox.y + splitterBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(splitterBox.x - 120, splitterBox.y + splitterBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const stored = await page.evaluate(() => localStorage.getItem('dsh-invest:detail-split:v1'));
    expect(Number(stored)).toBeLessThan(60);
    expect((await chartBlock.boundingBox())!.width).toBeLessThan(chartBox!.width - 60);
    await setFullscreen(page, false).catch(() => undefined);
  });

});
