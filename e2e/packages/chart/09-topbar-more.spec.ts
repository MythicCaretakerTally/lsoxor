// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：窄档顶栏把次要按钮收进「面板」菜单。
 *
 * 轨迹：打开图表 → 全屏（宽档：面板开关都在顶栏，「标的详情」在指标右边）→
 * 点详情开/关面板 → 收到 900（面板开关收进带
 * 面板图标与「面板」文字的入口，菜单顺序固定）→ 打开菜单点「交易」→ 面板从底部
 * 抽屉打开 → 收到 660（截图 / 画线工具 / 回放 / 布局也收进去）→ 点「布局」打开
 * 布局弹层 → 回到 1440（按钮全部回来）。
 *
 * 这条钉的是**溢出**这件事本身：只看可见性不够，还得量最右一个按钮有没有越过
 * 画布右边界（Vela 的顶栏在装不下时是裁剪，不会报错）。
 *
 * @module e2e/packages/chart/topbar-more
 */

import { expect, test, type Page } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

interface BarFacts {
  readonly canvasRight: number;
  readonly overflow: readonly string[];
  readonly panelsVisible: boolean;
  readonly moreVisible: boolean;
}

async function barFacts(page: Page): Promise<BarFacts> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLElement>('.dsh-invest-chart-canvas')!;
    const bar = canvas.querySelector<HTMLElement>('.vela-widget-topbar')!;
    const canvasBox = canvas.getBoundingClientRect();
    const overflow = [...bar.querySelectorAll<HTMLElement>('button')]
      .filter((el) => el.getBoundingClientRect().width > 0 && !el.hidden)
      .filter((el) => el.getBoundingClientRect().right > canvasBox.right + 1)
      .map((el) => el.dataset['actionId'] ?? String(el.className).split(' ')[1] ?? '?');
    return {
      canvasRight: Math.round(canvasBox.right),
      overflow,
      panelsVisible: [...bar.querySelectorAll<HTMLElement>('.vela-widget-panels')]
        .some((el) => el.getBoundingClientRect().width > 0),
      moreVisible: [...bar.querySelectorAll<HTMLElement>('[data-action-id^="dsh-invest.chart-more-"]')]
        .some((el) => el.getBoundingClientRect().width > 0),
    };
  });
}

async function moreButton(page: Page) {
  return page.locator('.dsh-invest-chart-canvas [data-action-id^="dsh-invest.chart-more-"]').first();
}

async function openMoreMenu(page: Page) {
  await (await moreButton(page)).click();
  const menu = page.locator('.vela-menu').last();
  await expect(menu).toBeVisible({ timeout: 15_000 });
  return menu;
}

test.describe('US 图表顶栏窄档折叠', () => {
  test('宽档按钮全在；窄档收进面板菜单且不越界，菜单项真能开面板/弹层', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await openChartTabs(page);
    await page.waitForTimeout(2_000);
    const fullscreen = page.getByRole('button', { name: /^(Fullscreen|全屏)$/ }).first();
    await expect(fullscreen).toBeVisible({ timeout: 10_000 });
    await fullscreen.click();
    await page.waitForTimeout(800);

    // 宽档：面板开关在顶栏，面板入口不上场。
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.waitForTimeout(500);
    const wide = await barFacts(page);
    expect(wide.panelsVisible).toBe(true);
    expect(wide.moreVisible).toBe(false);
    expect(wide.overflow).toEqual([]);

    // 详情在指标右边、undo 左边；回放还在指标左边（没动）。
    const topbar = page.locator('.vela-widget-topbar').first();
    const detailAction = topbar.locator('[data-action-id="dsh-invest.detail"]');
    // 贡献 id 进 DOM 时冒号被派生成 `--`（见 shared/chart-contributions/ids.ts）。
    const indicatorsAction = topbar.locator('[data-action-id="dsh-invest-indicator--picker"]');
    const replayAction = topbar.locator('[data-action-id="dsh-invest.replay"]');
    await expect(detailAction).toBeVisible();
    await expect(indicatorsAction).toBeVisible();
    await expect(replayAction).toBeVisible();
    const detailBox = await detailAction.boundingBox();
    const indicatorsBox = await indicatorsAction.boundingBox();
    const replayBox = await replayAction.boundingBox();
    expect(indicatorsBox!.x + indicatorsBox!.width).toBeLessThanOrEqual(detailBox!.x + 1);
    expect(replayBox!.x).toBeLessThan(indicatorsBox!.x);
    // 右侧面板组里不再有重复的详情开关。
    await expect(page.locator('.vela-widget-panels .vela-widget-panel-dsh-invest-stock-detail')).toBeHidden();

    // 点左侧入口开/关详情面板，按钮的按下态跟着面板走。
    await detailAction.click();
    const detailPanel = page.locator('.dsh-invest-chart-canvas .vela-panel.vela-panel-dsh-invest-stock-detail');
    await expect(detailPanel).toBeVisible({ timeout: 15_000 });
    await expect(detailAction).toHaveAttribute('data-active', '1');
    await page.screenshot({ path: testInfo.outputPath('topbar-detail-right-of-indicators.png'), clip: { x: 0, y: 0, width: 1200, height: 120 } });
    await detailAction.click();
    await expect(detailPanel).toBeHidden({ timeout: 15_000 });
    await expect(detailAction).toHaveAttribute('data-active', '');

    await page.screenshot({ path: testInfo.outputPath('topbar-wide.png'), clip: { x: 0, y: 0, width: 1200, height: 120 } });

    // 窄档第一级：面板开关收进「面板」菜单，按钮显示面板图标 + 文字，不再越过画布右边界。
    await page.setViewportSize({ width: 900, height: 800 });
    await page.waitForTimeout(500);
    const narrow = await barFacts(page);
    expect(narrow.panelsVisible).toBe(false);
    expect(narrow.moreVisible).toBe(true);
    expect(narrow.overflow).toEqual([]);
    const trigger = await moreButton(page);
    await expect(trigger).toContainText(/面板|Panels/);
    expect(await trigger.locator('svg').count()).toBeGreaterThan(0);

    const menu = await openMoreMenu(page);
    const rows = menu.locator('.vela-menu-item');
    await expect(rows.filter({ hasText: /Trade|交易/ })).toHaveCount(1);
    await expect(menu.locator('.vela-menu-item')).not.toHaveCount(0);
    // 面板顺序是用户可见的约定：核心四个在前，数据窗口/对象树收在后面。
    const labels = await rows.locator('.vela-menu-label').allTextContents();
    const expected = [
      /^(Details|标的详情)$/,
      /^(Watchlist|自选)$/,
      /^(Trade|交易)$/,
      /^(Code editor|代码编辑器)$/,
      /^(Overlay|叠加)$/,
      /^(Data window|数据窗口)$/,
      /^(Object tree|对象树)$/,
    ];
    expect(labels).toHaveLength(expected.length);
    expected.forEach((pattern, index) => expect(labels[index]).toMatch(pattern));
    const menuBox = await menu.boundingBox();
    expect(menuBox).not.toBeNull();
    expect(menuBox!.x).toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(901);
    await page.screenshot({ path: testInfo.outputPath('topbar-more-open.png') });

    // 菜单项真能开面板：订单面板从底部抽屉出现（窄档几何由 US-17 钉住）。
    await rows.filter({ hasText: /Trade|交易/ }).click();
    const orders = page.locator('.dsh-invest-chart-canvas .vela-panel.vela-panel-dsh-invest-orders');
    await expect(orders).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: testInfo.outputPath('topbar-more-orders.png') });

    // 再收到 660：截图 / 画线工具 / 回放 / 布局也让位给「更多」，顶栏仍不越界。
    await page.setViewportSize({ width: 660, height: 800 });
    await page.waitForTimeout(600);
    const tight = await barFacts(page);
    expect(tight.overflow).toEqual([]);
    const tightMenu = await openMoreMenu(page);
    await expect(tightMenu.locator('.vela-menu-item').filter({ hasText: /Replay|回放/ })).toHaveCount(1);
    await expect(tightMenu.locator('.vela-menu-item').filter({ hasText: /Layout|布局/ })).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('topbar-more-tight.png') });

    // 布局项接到页面自己的布局弹层上。
    await tightMenu.locator('.vela-menu-item').filter({ hasText: /Layout|布局/ }).click();
    await expect(page.locator('.dsh-invest-layout-popover')).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');

    // 手机档（Vela 切 mobile chrome）→ 回到桌面档：动作要重新投影出来。
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(700);
    await page.setViewportSize({ width: 900, height: 800 });
    await page.waitForTimeout(700);
    const revived = await barFacts(page);
    expect(revived.moreVisible).toBe(true);
    expect(revived.overflow).toEqual([]);

    // 回到宽档：面板开关回来，「更多」退场。
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(600);
    const back = await barFacts(page);
    expect(back.panelsVisible).toBe(true);
    expect(back.moreVisible).toBe(false);
    expect(back.overflow).toEqual([]);

    const exit = page.getByRole('button', { name: /^(Exit fullscreen|退出全屏)$/ }).first();
    if (await exit.isVisible().catch(() => false)) {
      await exit.click();
      await page.waitForTimeout(400);
    }
  });
});
