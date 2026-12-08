// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 20：手机上的自选主表。
 *
 * 行为轨迹：390×844 的触屏上下文打开自选 → seed 两只 → 量工具栏、搜索、行高与
 * 横向溢出 → 长按一行开行菜单 → 缩到 320 回归档再看一眼。
 * 另有一条桌面回归：同一份样式在鼠标下不能变成触屏尺寸。
 *
 * 只开 hasTouch，不开 isMobile：后者会启用 meta-viewport 模拟，页面没有 viewport meta
 * 时 innerWidth 变成 980，量到的就不是手机宽度。
 */

import { expect, test, type Page } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import { canvasBox, dataRowCount, openWatchlist, seedWatchlist } from '../../support/watchlist.ts';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

/** 主表上真正会被手指点到的那些尺寸。 */
async function measure(page: Page): Promise<{
  toolbarButtons: Array<{ w: number; h: number }>;
  toolbarWrap: string;
  search: { w: number; h: number };
  searchFont: string;
  groupTab: { w: number; h: number };
  row: { w: number; h: number };
  pageOverflowX: number;
  panelOverflowX: number;
}> {
  return page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('[data-testid="watchlist-surface"]');
    const toolbar = panel?.querySelector<HTMLElement>('[data-testid="watchlist-toolbar"]');
    const search = toolbar?.querySelector<HTMLElement>('input[type="search"]');
    const groupTab = panel?.querySelector<HTMLElement>('.dsh-invest-watchlist-group-tab');
    const grid = panel?.querySelector<HTMLElement>('[data-testid="watchlist-grid"]');
    const layout = JSON.parse(grid?.getAttribute('data-grid') ?? '{}') as { rowHeight?: number };
    const box = (node: HTMLElement | null | undefined): { w: number; h: number } => {
      const rect = node?.getBoundingClientRect();
      return { w: Math.round(rect?.width ?? 0), h: Math.round(rect?.height ?? 0) };
    };
    return {
      // 收进「更多」的按钮仍留在 DOM 里但尺寸为 0；它们不是手指能点到的东西。
      toolbarButtons: [...(toolbar?.querySelectorAll<HTMLElement>('button') ?? [])]
        .map((node) => box(node))
        .filter((one) => one.w > 0 || one.h > 0),
      toolbarWrap: toolbar === null || toolbar === undefined ? '' : getComputedStyle(toolbar).flexWrap,
      search: box(search),
      searchFont: search === null || search === undefined ? '' : getComputedStyle(search).fontSize,
      groupTab: box(groupTab),
      // canvas 的行没有 DOM:行高取 data-grid 的投影。
      row: { w: Math.round(grid?.getBoundingClientRect().width ?? 0), h: Math.round(layout.rowHeight ?? 0) },
      pageOverflowX: document.documentElement.scrollWidth - window.innerWidth,
      panelOverflowX: panel === null ? 0 : panel.scrollWidth - panel.clientWidth,
    };
  });
}

test.describe('US-20 手机上的自选主表', () => {
  test('390 下工具栏可点、搜索 16px、长按/右键开行菜单', async ({ page }, testInfo) => {
    // 行情与列表都靠这份 membership,不依赖目录索引(catalog 冷启动时添加弹窗是空的)。
    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-touch', name: '触屏', parentId: null, order: 0 }],
      items: [
        { id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-touch', order: 0, addedAt: 1 },
        { id: 'i-eth', venue: 'binance', ticker: 'ETHUSDT', family: 'spot', groupId: 'g-touch', order: 1, addedAt: 1 },
      ],
    });
    await openWatchlist(page);
    await expect.poll(() => dataRowCount(page), { timeout: 20_000 }).toBe(2);

    const metrics = await measure(page);
    // 粗指针下工具栏必须折行:一排 40px 的按钮在 390 里放不下。
    expect(metrics.toolbarWrap).toBe('wrap');
    expect(metrics.toolbarButtons.length).toBeGreaterThanOrEqual(3);
    for (const button of metrics.toolbarButtons) {
      expect(button.h).toBeGreaterThanOrEqual(40);
      expect(button.w).toBeGreaterThanOrEqual(40);
    }
    expect(metrics.search.h).toBeGreaterThanOrEqual(40);
    // iOS 聚焦更小的输入框会把整页放大,而且没有 JS 能还原。
    expect(metrics.searchFont).toBe('16px');
    expect(metrics.groupTab.h).toBeGreaterThanOrEqual(40);
    expect(metrics.row.h).toBeGreaterThanOrEqual(40);
    expect(metrics.pageOverflowX).toBe(0);
    expect(metrics.panelOverflowX).toBe(0);
    // 「更多」是图标按钮,不是文字省略号。
    await expect(page.getByTestId('more-button').locator('svg')).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('us20-mobile-table.png'), fullPage: true });

    /*
     * 行菜单的入口：触屏长按、鼠标右键，产品两条路打开的是同一张菜单。
     * 600ms 的计时逻辑由 `tests/client/grid-table.spec.tsx` 钉住；这里验的是真实
     * 触屏布局里菜单的可见性、内容与几何。无头 Chrome 的合成触摸会退化成一次
     * tap，把详情页压进来、网格随之卸载，所以页面级只走右键。
     */
    const gridBox = await canvasBox(page);
    const layout = await page.getByTestId('watchlist-grid').last().getAttribute('data-grid');
    expect(layout).not.toBeNull();
    const { rowHeight } = JSON.parse(layout!) as { rowHeight: number };
    const x = gridBox.x + Math.min(60, gridBox.width / 2);
    const y = gridBox.y + 32 + rowHeight / 2;
    await page.mouse.click(x, y, { button: 'right' });

    const menu = page.locator('[role="menu"]:visible').last();
    await expect(menu).toBeVisible({ timeout: 10_000 });
    await expect(menu).toContainText(/移除|Remove/i);
    const itemBox = await menu.locator('[role="menuitem"]').first().boundingBox();
    expect(itemBox).not.toBeNull();
    expect(itemBox!.height).toBeGreaterThanOrEqual(40);
    // 四个内建动作都带图标。
    await expect(menu.locator('[role="menuitem"] svg')).toHaveCount(4);
    // 长按不该顺带把详情页压进去:菜单是这一行的动作面,不是「看详情」。
    await page.waitForTimeout(400);
    await expect(page.getByTestId('instrument-detail-page')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('us20-mobile-row-menu.png'), fullPage: true });
    await page.keyboard.press('Escape');

    // 320 回归档:工具栏折行,整页与面板都没有横向溢出。
    await page.setViewportSize({ width: 320, height: 568 });
    await page.waitForTimeout(400);
    const narrow = await measure(page);
    expect(narrow.toolbarWrap).toBe('wrap');
    expect(narrow.pageOverflowX).toBe(0);
    expect(narrow.panelOverflowX).toBe(0);
    for (const button of narrow.toolbarButtons) expect(button.w).toBeGreaterThanOrEqual(40);
    await page.screenshot({ path: testInfo.outputPath('us20-mobile-320.png'), fullPage: true });
  });
});

test.describe('US-20 桌面回归', () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false });

  test('桌面工具栏仍是 32px 一行、28px 图标', async ({ page }) => {
    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-touch', name: '触屏', parentId: null, order: 0 }],
      items: [{ id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-touch', order: 0, addedAt: 1 }],
    });
    await openWatchlist(page);
    await expect.poll(() => dataRowCount(page), { timeout: 20_000 }).toBe(1);

    const desktop = await page.evaluate(() => {
      const panel = document.querySelector<HTMLElement>('[data-testid="watchlist-surface"]');
      const toolbar = panel?.querySelector<HTMLElement>('[data-testid="watchlist-toolbar"]');
      const button = toolbar?.querySelector<HTMLElement>('button');
      const search = toolbar?.querySelector<HTMLElement>('input[type="search"]');
      const size = (node: HTMLElement | null | undefined): { w: number; h: number } => {
        const rect = node?.getBoundingClientRect();
        return { w: Math.round(rect?.width ?? 0), h: Math.round(rect?.height ?? 0) };
      };
      return {
        toolbarHeight: Math.round(toolbar?.getBoundingClientRect().height ?? 0),
        toolbarWrap: toolbar === null || toolbar === undefined ? '' : getComputedStyle(toolbar).flexWrap,
        button: size(button),
        searchHeight: Math.round(search?.getBoundingClientRect().height ?? 0),
      };
    });
    // 触屏档只在 (pointer: coarse) 下生效:桌面仍是原来的一行矮工具条。
    // 精确像素由 styles.spec 钉住;这里证明的是「粗指针规则没有漏到桌面」。
    expect(desktop.toolbarWrap).toBe('nowrap');
    expect(desktop.toolbarHeight).toBeLessThan(36);
    expect(desktop.button.w).toBeLessThan(36);
    expect(desktop.button.h).toBeLessThan(36);
    expect(desktop.searchHeight).toBeLessThan(36);
  });
});
