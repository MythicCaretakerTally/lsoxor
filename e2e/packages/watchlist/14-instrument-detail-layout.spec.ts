/**
 * 用户故事 14：标的详情的主从布局。
 *
 * 三条真实路径：
 *  · 默认右侧栏（1440 视口下约 647）→ 右边就该常驻详情；
 *  · 工作台窗口（900×560 宽面）→ 分隔条可拖，拖动后详情变宽；
 *  · 390 视口（窄面）→ 点行开整页详情、tab 条吸在 header 下沿、可返回列表。
 */

import { expect, test, type Page } from '@playwright/test';
import { addSymbol, clickRow, clickRowIn, dataRowCount, openWatchlist, openWatchlistWindow, resetWatchlist, seedWatchlist, surface } from '../../support/watchlist.ts';
import { openChart } from '../../support/trading.ts';

/** 在最后一个自选面里执行添加（工作台窗口打开时它会排在 tab 后面）。 */
async function addInLastSurface(page: Page, symbol: string): Promise<void> {
  await addSymbol(page, symbol);
}

test.describe('US-14 标的详情主从布局', () => {
  test('默认右侧栏就够宽：右栏常驻详情', async ({ page }, testInfo) => {
    await openWatchlist(page);
    await resetWatchlist(page);
    await addSymbol(page, 'BTCUSDT');
    await clickRow(page, 'BTCUSDT');
    const pane = page.getByTestId('watchlist-detail-pane').last();
    await expect(pane).toBeVisible({ timeout: 20_000 });
    const detail = page.getByTestId('instrument-detail-page').last();
    await expect(detail).toHaveAttribute('data-variant', 'pane');
    await expect(page.getByTestId('watchlist-splitter').last()).toBeVisible();
    // 宽屏分栏的出口是「关闭详情」的 X，不是被隐藏的返回箭头。
    const close = page.getByTestId('instrument-detail-back').last();
    await expect(close).toBeVisible();
    await expect(close).toHaveAttribute('data-back-style', 'close');
    await expect(close).toHaveAttribute('aria-label', /关闭详情|Close details/);
    // Vela 真的画出来了(不是一块空容器)。
    const chart = page.getByTestId('instrument-detail-chart').last();
    await expect(chart).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    await expect(chart.locator('canvas').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us14-default-sidebar.png'), fullPage: true });

    // Vela 自己的顶栏:周期条 pin 了该 venue 支持的周期;symbol/layout 不在。
    const topbar = page.locator('.dsh-invest-instrument-chart-block .vela-widget-topbar').last();
    await expect(topbar).toBeVisible();
    await expect(topbar.locator('.vela-widget-tf').filter({ hasText: /^1D$/ }).first()).toBeVisible();
    await expect(topbar.locator('.vela-widget-tf').filter({ hasText: /^1M$/ }).first()).toBeVisible();
    await expect(topbar.locator('.vela-widget-symbol')).toHaveCount(0);
    await expect(topbar.locator('.vela-widget-indicators')).toBeVisible();
    await expect(topbar.locator('.vela-widget-style')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us14-default-sidebar.png'), fullPage: true });

    // 切周期:Vela 顶栏自己换市场;data-period 跟它走,状态回到 ready。
    await topbar.locator('.vela-widget-tf').filter({ hasText: /^1h$/ }).first().click();
    await expect(chart).toHaveAttribute('data-period', '60');
    await page.waitForTimeout(400);
    await expect(chart).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('us14-timeframe-1h.png'), fullPage: true });

    // Vela 自带的图表设置(gear)仍然可用。
    await page.getByRole('button', { name: /图表设置|Chart settings/ }).last().click();
    await expect(page.getByText(/Canvas|Scales and lines/).first()).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: testInfo.outputPath('us14-chart-settings.png'), fullPage: true });
    await page.keyboard.press('Escape');

    // 深色主题:K 线根背景必须跟着换,不能是白底(右轴/底部同色)。
    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', ''); });
    await page.waitForTimeout(700);
    const geometry = await chart.evaluate((el) => {
      const root = el.firstElementChild as HTMLElement;
      const stage = el.closest('.dsh-invest-instrument-chart-stage') as HTMLElement;
      const box = (node: HTMLElement) => {
        const rect = node.getBoundingClientRect();
        return { width: rect.width, height: rect.height, background: getComputedStyle(node).backgroundColor };
      };
      return { root: box(root), stage: box(stage) };
    });
    // Vela 根自己铺满 stage(右轴、底部时间轴都在里面),stage 只做透明容器。
    expect(geometry.root.width).toBeCloseTo(geometry.stage.width, 0);
    expect(geometry.root.height).toBeCloseTo(geometry.stage.height, 0);
    expect(geometry.root.background).not.toBe('rgb(255, 255, 255)');
    expect(geometry.stage.background).toBe('rgba(0, 0, 0, 0)');
    await page.screenshot({ path: testInfo.outputPath('us14-dark-chart.png'), fullPage: true });
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });

    // 关闭详情栏后列表占满，详情 pane 消失。
    await close.click();
    await expect(page.getByTestId('watchlist-detail-pane')).toHaveCount(0);
  });

  test('工作台窗口：分隔条拖动改变宽度', async ({ page }, testInfo) => {
    await openWatchlist(page);
    await resetWatchlist(page);
    await openWatchlistWindow(page);

    await addInLastSurface(page, 'BTCUSDT');
    await addInLastSurface(page, 'ETHUSDT');
    await clickRowIn(page, surface(page), 'BTCUSDT');

    const detail = page.getByTestId('instrument-detail-page').last();
    await expect(detail).toBeVisible({ timeout: 25_000 });
    await expect(detail).toHaveAttribute('data-variant', 'pane');
    const pane = page.getByTestId('watchlist-detail-pane').last();
    await expect(pane).toBeVisible();
    await expect(page.getByTestId('instrument-detail-search').last()).toBeVisible();
    // 详情数据读到之前不能截图;失败也会有可读说明,不会永远停在加载中。
    await expect(page.getByTestId('instrument-detail-body').last()).not.toContainText(/Loading|正在读取/, { timeout: 25_000 });

    const before = await pane.boundingBox();
    expect(before).not.toBeNull();
    const splitter = page.getByTestId('watchlist-splitter').last();
    const box = await splitter.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + 120);
    await page.mouse.down();
    await page.mouse.move(box!.x - 120, box!.y + 120, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const after = await pane.boundingBox();
    expect(after!.width).toBeGreaterThan(before!.width + 40);
    await page.screenshot({ path: testInfo.outputPath('us14-wide-split.png'), fullPage: true });
  });

  test('窄面：点行开整页详情，header 切标的、tab 条吸附、可返回', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-core', name: '核心', parentId: null, order: 0 }],
      items: [
        { id: 'i-btc', venue: 'binance', market: 'spot', ticker: 'BTC/USDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 },
        { id: 'i-eth', venue: 'binance', market: 'spot', ticker: 'ETH/USDT', family: 'spot', groupId: 'g-core', order: 1, addedAt: 1 },
      ],
    });
    await openWatchlist(page);

    await expect(page.getByTestId('watchlist-detail-pane')).toHaveCount(0);
    await clickRow(page, 'BTC/USDT');

    const detail = page.getByTestId('instrument-detail-page').last();
    await expect(detail).toHaveAttribute('data-variant', 'pane', { timeout: 25_000 });
    const back = page.getByTestId('instrument-detail-back').last();
    await expect(back).toBeVisible();
    await expect(back).toHaveAttribute('data-back-style', 'back');
    await expect(page.getByTestId('instrument-detail-search').last()).toBeVisible();
    const tabs = page.getByTestId('instrument-detail-tabs').last();
    await expect(tabs.getByRole('tab').nth(0)).toHaveText(/盘口|Depth/);
    await expect(tabs.getByRole('tab').nth(1)).toHaveText(/资讯|News/);
    await expect(tabs.getByRole('tab').nth(2)).toHaveText(/简况|Profile/);
    // 整页详情里没有列表。
    await expect(page.locator('tbody tr')).toHaveCount(0);
    await expect(page.getByTestId('instrument-detail-body').last()).not.toContainText(/Loading|正在读取/, { timeout: 25_000 });
    await expect(page.getByTestId('instrument-detail-chart').last()).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
    await expect(page.getByTestId('instrument-detail-chart').last().locator('canvas').first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us14-mobile-detail.png'), fullPage: true });

    // 手机上的图表设置:走 Vela 的 mobile 呈现,不能被 390 宽裁掉。
    await page.getByRole('button', { name: /图表设置|Chart settings/ }).last().click();
    await expect(page.getByText(/Canvas|Scales and lines/).first()).toBeVisible({ timeout: 10_000 });
    // 设置面板有淡入动画:等它落定再截图,否则会拍到半透明的一帧。
    await page.waitForTimeout(600);
    await page.screenshot({ path: testInfo.outputPath('us14-mobile-chart-settings.png'), fullPage: true });
    await page.keyboard.press('Escape');

    // 向下滚:header 第二行从代码/交易所变成最新价 + 涨跌幅。
    const scrollBox = page.getByTestId('instrument-detail-scroll').last();
    await scrollBox.evaluate((element) => {
      (element as HTMLElement).scrollTop = 140;
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    await expect(page.getByTestId('instrument-detail-identity').last()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us14-mobile-header-quote.png'), fullPage: true });
    await scrollBox.evaluate((element) => {
      (element as HTMLElement).scrollTop = 0;
      element.dispatchEvent(new Event('scroll', { bubbles: true }));
    });

    // 鼠标划词不能触发切 tab:横向拖动是选区手势。
    const body = page.getByTestId('instrument-detail-body').last();
    const bodyBox = await body.boundingBox();
    expect(bodyBox).not.toBeNull();
    await page.mouse.move(bodyBox!.x + bodyBox!.width * 0.8, bodyBox!.y + 80);
    await page.mouse.down();
    await page.mouse.move(bodyBox!.x + bodyBox!.width * 0.2, bodyBox!.y + 82, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByTestId('instrument-detail-page').last()).toHaveAttribute('data-tab', 'core:depth');
    expect(await page.evaluate(() => (globalThis.getSelection()?.toString() ?? '').length)).toBeGreaterThan(0);

    // tab 内容横向 swipe 只认触屏/手写笔:鼠标拖动留给选字。
    await body.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const fire = (type: string, x: number, y: number): void => {
        element.dispatchEvent(new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerType: 'touch',
          pointerId: 1,
          isPrimary: true,
          clientX: x,
          clientY: y,
        }));
      };
      fire('pointerdown', rect.left + rect.width * 0.8, rect.top + 80);
      fire('pointerup', rect.left + rect.width * 0.2, rect.top + 82);
    });
    await expect(page.getByTestId('instrument-detail-page').last()).toHaveAttribute('data-tab', 'core:news', { timeout: 10_000 });
    await page.screenshot({ path: testInfo.outputPath('us14-mobile-swipe-news.png'), fullPage: true });

    // header 的下一只:标的身份要换。
    const identity = page.getByTestId('instrument-detail-identity').last();
    const beforeName = await identity.innerText();
    await page.getByTestId('instrument-detail-next').last().click();
    await expect(identity).not.toHaveText(beforeName, { timeout: 15_000 });

    // 切到资讯:盘口只有几行,列表型内容才够高,才能验证吸附。
    await page.getByTestId('instrument-detail-tab-core:news').last().click();
    await expect(page.getByTestId('instrument-detail-body').last())
      .not.toContainText(/Loading|正在读取/, { timeout: 25_000 });

    // 矮一档让资讯列表真的溢出(844 高时三条资讯还装得下,没有滚动就不算验证吸附)。
    await page.setViewportSize({ width: 390, height: 560 });
    await page.waitForTimeout(400);
    const scrollTop = await page.getByTestId('instrument-detail-scroll').last().evaluate((element) => {
      // 滚到底:tab 条的原位置在图表之后,只有越过它才会吸顶。
      (element as HTMLElement).scrollTop = 10_000;
      return (element as HTMLElement).scrollTop;
    });
    expect(scrollTop).toBeGreaterThan(0);
    await page.waitForTimeout(250);
    const header = await page.getByTestId('instrument-detail-header').last().boundingBox();
    const sticky = await tabs.boundingBox();
    expect(header).not.toBeNull();
    expect(sticky).not.toBeNull();
    expect(sticky!.y).toBeGreaterThanOrEqual(header!.y);
    await page.screenshot({ path: testInfo.outputPath('us14-mobile-sticky.png'), fullPage: true });

    // 返回列表。
    await page.getByTestId('instrument-detail-back').last().click();
    await expect.poll(() => dataRowCount(page), { timeout: 15_000 }).toBeGreaterThan(0);
  });
});

test('深色首帧：页面在图表创建前就是深色时，K 线不会先画成白底', async ({ page }, testInfo) => {
  await openWatchlist(page);
  // 模拟桌面壳:主题先落到 body,详情页/图表随后才创建。
  await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', ''); });
  await resetWatchlist(page);
  await addSymbol(page, 'BTCUSDT');
  await clickRow(page, 'BTCUSDT');
  const chart = page.getByTestId('instrument-detail-chart').last();
  await expect(chart).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
  const backgrounds = await chart.evaluate((el) => ({
    root: getComputedStyle(el.firstElementChild as HTMLElement).backgroundColor,
    stage: getComputedStyle(el.closest('.dsh-invest-instrument-chart-stage') as HTMLElement).backgroundColor,
  }));
  expect(backgrounds.root).not.toBe('rgb(255, 255, 255)');
  expect(backgrounds.stage).toBe('rgba(0, 0, 0, 0)');
  await page.screenshot({ path: testInfo.outputPath('us14-dark-first-paint.png'), fullPage: true });
});
