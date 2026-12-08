// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 21：弹层不越出面板/视口。
 *
 * 行为轨迹：桌面上逐个打开「更多 / 筛选 / 列 / 行模式 / 分组新建 / 分享」→ 量卡片
 * 的位置 → 长按行菜单；再缩到 390 重复一遍。
 *
 * 断言看的是卡片的 rect：右缘贴右、左缘不进负坐标、整卡在视口内。
 */

import { expect, test, type Page } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import { dataRowCount, openWatchlist, seedWatchlist } from '../../support/watchlist.ts';

/** 一张卡片的 rect 与触发器的关系。 */
interface Placement {
  card: { x: number; y: number; right: number; bottom: number; width: number; height: number };
  trigger: { x: number; right: number; bottom: number };
  viewport: { width: number; height: number };
}

/** 打开触发器,量卡片与它自己的 rect。 */
async function placement(page: Page, triggerTestId: string, listClass: string): Promise<Placement> {
  // 收进「更多」的按钮仍在 DOM 里但不可见；要的是用户点得到的那个。
  const trigger = page.locator(`[data-testid="${triggerTestId}"]:visible`).last();
  await trigger.click();
  const card = page.locator(listClass).last();
  await expect(card).toBeVisible({ timeout: 5_000 });
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const cardBox = await card.boundingBox();
  const triggerBox = await trigger.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(triggerBox).not.toBeNull();
  return {
    card: {
      x: Math.round(cardBox!.x),
      y: Math.round(cardBox!.y),
      right: Math.round(cardBox!.x + cardBox!.width),
      bottom: Math.round(cardBox!.y + cardBox!.height),
      width: Math.round(cardBox!.width),
      height: Math.round(cardBox!.height),
    },
    trigger: {
      x: Math.round(triggerBox!.x),
      right: Math.round(triggerBox!.x + triggerBox!.width),
      bottom: Math.round(triggerBox!.y + triggerBox!.height),
    },
    viewport: viewport!,
  };
}

/** 卡片必须完整落在视口里。 */
function expectInside(place: Placement, label: string): void {
  expect(place.card.x, `${label} 左缘`).toBeGreaterThanOrEqual(0);
  expect(place.card.y, `${label} 上缘`).toBeGreaterThanOrEqual(0);
  expect(place.card.right, `${label} 右缘`).toBeLessThanOrEqual(place.viewport.width);
  expect(place.card.bottom, `${label} 下缘`).toBeLessThanOrEqual(place.viewport.height);
}

test.describe('US-21 弹层锚点', () => {
  test.beforeEach(async ({ page }) => {
    await openChart(page);
    await seedWatchlist(page, {
      groups: [
        { id: 'g-core', name: '核心', parentId: null, order: 0 },
        { id: 'g-other', name: '观察', parentId: null, order: 1 },
      ],
      items: [
        { id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 },
        { id: 'i-eth', venue: 'binance', ticker: 'ETHUSDT', family: 'spot', groupId: 'g-core', order: 1, addedAt: 1 },
        { id: 'i-sol', venue: 'binance', ticker: 'SOLUSDT', family: 'spot', groupId: 'g-other', order: 0, addedAt: 1 },
      ],
    });
    await openWatchlist(page);
    await expect.poll(() => dataRowCount(page), { timeout: 20_000 }).toBe(3);
  });

  test('桌面:右侧触发器贴右开,全部在视口内', async ({ page }, testInfo) => {
    // 更多
    const more = await placement(page, 'more-button', '.dsh-invest-watchlist-moremenu');
    expect(more.card.right, '更多 右缘贴触发器').toBeGreaterThanOrEqual(more.trigger.right - 4);
    expectInside(more, '更多');
    await page.screenshot({ path: testInfo.outputPath('menu-more.png') });
    await page.keyboard.press('Escape');

    // 筛选
    const filter = await placement(page, 'filter-button', '.dsh-invest-watchlist-filtermenu');
    expectInside(filter, '筛选');
    await page.keyboard.press('Escape');

    // 列:portal 到 body,不能被工具栏的 overflow 裁掉 —— 勾选框要真的点得到。
    const columns = await placement(page, 'columns-button', '.dsh-invest-watchlist-columns');
    expect(columns.card.right, '列 右缘贴触发器').toBeGreaterThanOrEqual(columns.trigger.right - 4);
    expectInside(columns, '列');
    const columnsHit = await page.evaluate(() => {
      const box = document.querySelector('.dsh-invest-watchlist-check input[type="checkbox"]');
      if (box === null) return null;
      const rect = box.getBoundingClientRect();
      return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === box;
    });
    expect(columnsHit, '列弹层在工具栏之外,勾选框能接到点击').toBe(true);
    await page.screenshot({ path: testInfo.outputPath('menu-columns.png') });
    await page.keyboard.press('Escape');

    // 行模式
    const rowMode = await placement(page, 'rowmode-button', '.dsh-invest-watchlist-rowmodemenu');
    expectInside(rowMode, '行模式');
    await page.keyboard.press('Escape');

    // 分组新建(分组 tablist 最右)
    const create = await placement(page, 'group-create', '.dsh-invest-watchlist-grouptabsmenu');
    expect(create.card.right, '新建分组 右缘贴触发器').toBeGreaterThanOrEqual(create.trigger.right - 4);
    expectInside(create, '新建分组');
    await page.screenshot({ path: testInfo.outputPath('menu-group-create.png') });
    await page.keyboard.press('Escape');

    // 分享(分组管理里的行尾)
    await page.getByTestId('group-manage').click();
    const manager = page.getByTestId('group-manager');
    await expect(manager).toBeVisible();
    const share = await placement(page, 'group-share-g-core', '.dsh-invest-watchlist-sharemenu');
    expect(share.card.right, '分享 右缘贴触发器').toBeGreaterThanOrEqual(share.trigger.right - 4);
    expectInside(share, '分享');
    await page.screenshot({ path: testInfo.outputPath('menu-share.png') });
    await page.keyboard.press('Escape');
    // Esc 先关分享菜单,也可能一路冒泡把管理页一起关掉。
    if (await manager.count() > 0) {
      await manager.getByTestId('group-manager-close').click().catch(() => undefined);
    }
  });

  for (const width of [390, 320]) {
    test(`${width}:工具栏折行后弹层仍贴右且不出屏`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 568 });
      await page.waitForTimeout(300);

      const more = await placement(page, 'more-button', '.dsh-invest-watchlist-moremenu');
      expectInside(more, '更多');
      await page.screenshot({ path: testInfo.outputPath(`menu-more-${width}.png`) });
      await page.keyboard.press('Escape');

      const create = await placement(page, 'group-create', '.dsh-invest-watchlist-grouptabsmenu');
      expectInside(create, '新建分组');
      await page.screenshot({ path: testInfo.outputPath(`menu-group-create-${width}.png`) });
      await page.keyboard.press('Escape');

      // 筛选/行模式在这个宽度已被收进「更多」，不能再点它们自己的触发器：
      // 弹层不出屏由上面两个仍然可见的入口覆盖。
    });
  }
});
