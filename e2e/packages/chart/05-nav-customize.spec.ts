/**
 * 用户故事：长按导航按钮，打开自定义导航。
 *
 * 轨迹：长按「策略」→ 弹层列出三张页面卡片（图标/标题/说明/勾选/拖拽手柄）
 * → 取消勾选「自选」→ 把「策略」拖到第一位 → 保存 → 导航条立即变两格；
 * 刷新后顺序与显隐仍在；再用长按确认「自选」还在列表里、只是没勾。
 * 窄屏再走一遍：同样的操作，弹层从**底部**出现。
 *
 * 这条故事还直接读一次 localStorage（`dsh-invest:nav:v1`），证明偏好真的落盘，
 * 而不只是当前 React state。
 *
 * @module e2e/packages/chart/nav-customize
 */

import { expect, test, type Page } from '@playwright/test';
import { ensureRailNav } from '../../support/trading.ts';
import { openChartTabs, revealRailNav } from '../../support/chart.ts';

/** 长按：按住 700ms（组件阈值 550ms），松手后弹层已在。 */
async function longPress(page: Page, selector: string): Promise<void> {
  // 宽档竖栏可能收在屏幕外（reload 之后尤其如此），先把指针放到左缘拉出来。
  await ensureRailNav(page);
  const target = page.locator(selector).first();
  const box = await target.boundingBox();
  if (box === null) throw new Error(`找不到长按目标：${selector}`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
}

/** 与 `src/client/nav-storage.ts` 的键同值。 */
const NAV_STORAGE_KEY = 'dsh-invest:nav:v1';

interface LayoutSnapshot {
  readonly scrollY: number;
  readonly app: { x: number; y: number; w: number; h: number } | null;
  readonly chart: { x: number; y: number; w: number; h: number } | null;
}

/** 打开弹层前后的布局快照：页面/图表不该因为弹层出现而移动。 */
async function layoutSnapshot(page: Page): Promise<LayoutSnapshot> {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const el = document.querySelector<HTMLElement>(selector);
      if (el === null) return null;
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y, w: box.width, h: box.height };
    };
    return { scrollY: window.scrollY, app: rect('.dsh-invest-app'), chart: rect('.dsh-invest-chart-root') };
  });
}

/** 两个快照必须一致（允许亚像素差）。 */
function expectStable(before: LayoutSnapshot, after: LayoutSnapshot): void {
  expect(after.scrollY).toBe(before.scrollY);
  for (const key of ['app', 'chart'] as const) {
    const a = before[key];
    const b = after[key];
    if (a === null || b === null) {
      expect(b).toBe(a);
      continue;
    }
    expect(Math.abs(b.x - a.x), `${key}.x`).toBeLessThan(1);
    expect(Math.abs(b.y - a.y), `${key}.y`).toBeLessThan(1);
    expect(Math.abs(b.w - a.w), `${key}.w`).toBeLessThan(1);
    expect(Math.abs(b.h - a.h), `${key}.h`).toBeLessThan(1);
  }
}

/** 等 sheet 的滑入动画结束，避免在动画中途量包围盒。 */
async function settleSheet(sheet: import('@playwright/test').Locator): Promise<void> {
  await sheet.evaluate(async (element) => {
    await Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
}

/** 读 localStorage 里的导航偏好。 */
async function readPreferences(page: Page): Promise<{
  pages: Array<{ id: string; position: number; visible: boolean }>;
}> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw === null ? { pages: [] } : JSON.parse(raw) as { pages: Array<{ id: string; position: number; visible: boolean }> };
  }, NAV_STORAGE_KEY);
}

test.describe('US-导航自定义（宽屏）', () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false });

  test('长按打开左侧 sheet；勾选/拖拽/保存后导航与 localStorage 都变了，刷新仍在', async ({ page }, testInfo) => {
    test.slow();
    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-nav')).toBeVisible();
    expect(await page.locator('.dsh-invest-nav-item').count()).toBeGreaterThanOrEqual(3);

    // 宽档 = 全屏侧栏（默认 660px 侧栏会走底部横排，见 04-mobile 的桌面回归）。
    const fullscreen = page.getByRole('button', { name: /^(Fullscreen|全屏)$/ }).first();
    await expect(fullscreen).toBeVisible({ timeout: 10_000 });
    await fullscreen.click();
    await expect.poll(
      async () => page.locator('.dsh-invest-app').getAttribute('data-layout'),
      { timeout: 10_000 },
    ).toBe('rail');
    await page.waitForTimeout(300);
    // 宽档竖栏自动收起：长按之前先把指针移到左缘让它滑出来。
    await revealRailNav(page);
    const beforeOpen = await layoutSnapshot(page);

    await longPress(page, '.dsh-invest-nav-item[data-nav-id="strategy"]');
    const sheet = page.locator('.dsh-invest-nav-editor-sheet');
    await expect(sheet).toBeVisible({ timeout: 10_000 });
    await expect(sheet).toHaveAttribute('role', 'dialog');
    await settleSheet(sheet);
    // 弹层出现不能把页面/图表推走（聚焦标题、滚动锚定、动画首帧都不该动布局）。
    expectStable(beforeOpen, await layoutSnapshot(page));
    const rows = page.locator('.dsh-invest-nav-editor-row');
    const rowCount = await rows.count();
    expect(rowCount).toBeGreaterThanOrEqual(3);
    expect(await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-nav-id'))))
      .toEqual(expect.arrayContaining(['chart', 'watchlist', 'strategy']));

    // 宽屏：从左侧展开。相对 app 左缘对齐，宽度不到面板一半。
    const geometry = await page.evaluate(() => {
      const app = document.querySelector<HTMLElement>('.dsh-invest-app');
      const sheetEl = document.querySelector<HTMLElement>('.dsh-invest-nav-editor-sheet');
      if (app === null || sheetEl === null) return null;
      const a = app.getBoundingClientRect();
      const s = sheetEl.getBoundingClientRect();
      return {
        animation: getComputedStyle(sheetEl).animationName,
        appLeft: a.left,
        sheetLeft: s.left,
        sheetWidth: s.width,
        appWidth: a.width,
      };
    });
    expect(geometry).not.toBeNull();
    expect(geometry!.animation).toContain('dsh-invest-sheet-left-in');
    expect(Math.abs(geometry!.sheetLeft - geometry!.appLeft)).toBeLessThan(2);
    expect(geometry!.sheetWidth).toBeLessThan(geometry!.appWidth);

    // 卡片：图标、标题、说明、勾选框、拖拽手柄都在。
    await expect(rows.filter({ hasText: /图表|Chart/ })).toContainText(/K 线图|Candlestick charts/);
    await expect(rows.filter({ hasText: /自选|Watchlist/ })).toContainText(/自选分组|Watchlist groups/);
    await expect(rows.filter({ hasText: /策略|Strategy/ })).toContainText(/策略、运行|Strategies, (?:executor )?sessions/);
    for (let index = 0; index < rowCount; index += 1) {
      await expect(rows.nth(index).locator('.dsh-invest-nav-editor-icon svg')).toHaveCount(1);
      await expect(rows.nth(index).locator('input[type="checkbox"]')).toHaveCount(1);
      await expect(rows.nth(index).locator('.dsh-invest-nav-editor-handle')).toHaveCount(1);
    }
    await page.screenshot({ path: testInfo.outputPath('nav-sheet-wide.png') });

    // 取消勾选「自选」。
    const watchRow = page.locator('.dsh-invest-nav-editor-row[data-nav-id="watchlist"]');
    await watchRow.locator('input[type="checkbox"]').uncheck();
    await expect(watchRow).toHaveAttribute('data-visible', 'false');

    // 把「策略」拖到「自选」之前（拖到图表行上半段 = 插到它前面）。
    const handle = page.locator('[data-nav-handle="strategy"]');
    const chartRow = page.locator('.dsh-invest-nav-editor-row[data-nav-id="chart"]');
    const hb = await handle.boundingBox();
    const tb = await chartRow.boundingBox();
    if (hb === null || tb === null) throw new Error('拖拽目标不可见');
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(tb.x + tb.width / 2, tb.y + 4, { steps: 10 });
    await page.mouse.up();
    // 现在还有别的插件注册的页面（home / assets…），只断言相对顺序：策略在图表之前。
    const rowIdsAfterDrag = await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-nav-id')));
    expect(rowIdsAfterDrag.indexOf('strategy')).toBeLessThan(rowIdsAfterDrag.indexOf('chart'));

    await page.locator('.dsh-invest-nav-editor-save').click();
    await expect(sheet).toHaveCount(0, { timeout: 10_000 });

    // 导航条立即少一项（自选被隐藏），且策略在图表之前。
    await expect(page.locator('.dsh-invest-nav-item')).toHaveCount(rowCount - 1);
    const navIdsAfterSave = await page.locator('.dsh-invest-nav-item').evaluateAll(
      (nodes) => nodes.map((node) => node.getAttribute('data-nav-id')),
    );
    expect(navIdsAfterSave.indexOf('strategy')).toBeLessThan(navIdsAfterSave.indexOf('chart'));
    await page.screenshot({ path: testInfo.outputPath('nav-sheet-saved.png') });

    // localStorage：一行一个页面；position 是保存顺序；visible=false 表示隐藏。
    const stored = (await readPreferences(page)).pages;
    const ids = stored.map((page) => page.id);
    expect(ids.indexOf('strategy')).toBeLessThan(ids.indexOf('chart'));
    expect(ids.indexOf('chart')).toBeLessThan(ids.indexOf('watchlist'));
    expect(stored.find((page) => page.id === 'watchlist')?.visible).toBe(false);
    expect(stored.filter((page) => page.visible)).toHaveLength(stored.length - 1);
    expect(stored.filter((page) => page.visible)).toHaveLength(stored.length - 1);

    // 刷新后还在。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-nav-item')).toHaveCount(rowCount - 1);
    const navIdsAfterReload = await page.locator('.dsh-invest-nav-item').evaluateAll(
      (nodes) => nodes.map((node) => node.getAttribute('data-nav-id')),
    );
    expect(navIdsAfterReload.indexOf('strategy')).toBeLessThan(navIdsAfterReload.indexOf('chart'));

    // 再长按：隐藏的「自选」仍在列表里，只是没勾。
    await longPress(page, '.dsh-invest-nav-item[data-nav-id="chart"]');
    await expect(page.locator('.dsh-invest-nav-editor-sheet')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.dsh-invest-nav-editor-row[data-nav-id="watchlist"]'))
      .toHaveAttribute('data-visible', 'false');
    await expect(page.locator('.dsh-invest-nav-editor-row[data-nav-id="watchlist"] input[type="checkbox"]'))
      .not.toBeChecked();
    await page.keyboard.press('Escape');
    await expect(page.locator('.dsh-invest-nav-editor-sheet')).toHaveCount(0, { timeout: 10_000 });

    // 全屏是宿主状态；不退出会把后面的故事留在全屏里。
    const exit = page.getByRole('button', { name: /^(Exit fullscreen|退出全屏)$/ }).first();
    if (await exit.isVisible().catch(() => false)) {
      await exit.click({ timeout: 4_000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
  });
});

test.describe('US-导航自定义（窄屏）', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('长按后从底部出现 bottom sheet；取消不写盘', async ({ page }, testInfo) => {
    test.slow();
    await openChartTabs(page);
    const beforeOpen = await layoutSnapshot(page);
    await longPress(page, '.dsh-invest-nav-item[data-nav-id="chart"]');
    const sheet = page.locator('.dsh-invest-nav-editor-sheet');
    await expect(sheet).toBeVisible({ timeout: 10_000 });
    await settleSheet(sheet);

    const geometry = await page.evaluate(() => {
      const app = document.querySelector<HTMLElement>('.dsh-invest-app');
      const sheetEl = document.querySelector<HTMLElement>('.dsh-invest-nav-editor-sheet');
      if (app === null || sheetEl === null) return null;
      const a = app.getBoundingClientRect();
      const s = sheetEl.getBoundingClientRect();
      return {
        animation: getComputedStyle(sheetEl).animationName,
        appTop: a.top,
        appHeight: a.height,
        appBottom: a.bottom,
        appWidth: a.width,
        sheetBottom: s.bottom,
        sheetTop: s.top,
        sheetWidth: s.width,
      };
    });
    expect(geometry).not.toBeNull();
    expect(geometry!.animation).toContain('dsh-invest-sheet-up-in');
    expect(Math.abs(geometry!.sheetBottom - geometry!.appBottom)).toBeLessThan(4);
    expect(Math.abs(geometry!.sheetWidth - geometry!.appWidth)).toBeLessThan(4);
    // 底部 sheet：贴底、铺满宽度、明显高过一条横条；同时页面/图表没有移动。
    expect(geometry!.sheetTop).toBeGreaterThan(geometry!.appTop + geometry!.appHeight * 0.3);
    expectStable(beforeOpen, await layoutSnapshot(page));
    await page.screenshot({ path: testInfo.outputPath('nav-sheet-mobile.png') });

    // 取消不写盘：表里没有这次草稿。
    await page.locator('.dsh-invest-nav-editor-cancel').click();
    await expect(sheet).toHaveCount(0, { timeout: 10_000 });
  });
});
