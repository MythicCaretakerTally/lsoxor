// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：多张 chart.json 的标签页。
 *
 * 行为轨迹：打开图表 → `+` 新建 → 切回第一张 → 右键改名 → 关掉一个 tab（文件还在）
 * → 「我的全部布局」里重新打开 → 导入朋友发的 chart.json → 看到确认页 → 导入
 * → 删除它（进回收站）→ 刷新，上次看的那张还在。
 *
 * 这条故事回答单元测试回答不了的问题：**在真的 DSH 页面里点，磁盘真的变了吗。**
 * 所以除了界面断言，还用 `DSH_E2E_WORKSPACE` 直接读 `.dsh/invest/charts/`。
 *
 * @module e2e/packages/chart/tabs
 */

import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ensureRailNav } from '../../support/trading.ts';
import { dismissStartupGates, layoutRowAction, openAllLayouts, openChartTabs, openMenu, tabs } from '../../support/chart.ts';

/** 这次运行的工作区（由 scripts/e2e.mjs 注入）。 */
function workspace(): string {
  const dir = process.env.DSH_E2E_WORKSPACE;
  if (dir === undefined || dir === '') throw new Error('DSH_E2E_WORKSPACE is not set');
  return dir;
}

/** `charts/` 下的 slug 目录（点开头跳过）。 */
async function chartSlugs(): Promise<string[]> {
  const entries = await readdir(join(workspace(), '.dsh', 'invest', 'charts'), { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name);
}

test.describe('US 图表标签页', () => {
  test('建/切/改/关/重开/导入/删除，刷新后 active 还在', async ({ page }, testInfo) => {
    await openChartTabs(page);
    const before = await tabs(page).count();
    expect(before).toBeGreaterThanOrEqual(1);
    const firstSlug = await tabs(page).first().getAttribute('data-slug');
    expect(firstSlug).not.toBeNull();
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: testInfo.outputPath('charts-tabs.png'), fullPage: true });

    /*
     * × 的悬停底色和图标必须同心：宿主的按钮重置带 1px 6px 内边距，16px 的框里
     * 内容区只剩 4px，12px 的图标会溢出并贴右，看起来像没对齐。
     */
    const closeOffsets = await page.evaluate(() => (
      [...document.querySelectorAll<HTMLElement>('.dsh-invest-chart-tab-close')].map((button) => {
        const icon = button.querySelector('svg')!;
        const box = button.getBoundingClientRect();
        const glyph = icon.getBoundingClientRect();
        return Math.max(
          Math.abs((box.x + box.width / 2) - (glyph.x + glyph.width / 2)),
          Math.abs((box.y + box.height / 2) - (glyph.y + glyph.height / 2)),
        );
      })
    ));
    expect(closeOffsets.length).toBeGreaterThan(0);
    expect(closeOffsets.every((offset) => offset <= 0.5)).toBe(true);

    // 新建：多一个 tab，且它成为当前。
    await page.locator('.dsh-invest-chart-tabs-new').click();
    await expect(tabs(page)).toHaveCount(before + 1, { timeout: 20_000 });
    await expect(tabs(page).last()).toHaveAttribute('aria-selected', 'true');
    const newSlug = await tabs(page).last().getAttribute('data-slug');
    expect(newSlug).not.toBeNull();
    await page.screenshot({ path: testInfo.outputPath('charts-tabs-created.png'), fullPage: true });

    // 切回第一张：aria-selected 跟着走，图表标题回到它自己的标的。
    await tabs(page).first().click();
    await expect(tabs(page).first()).toHaveAttribute('aria-selected', 'true');

    // 改名：右键 tab → 重命名 → 输入 → 保存。
    await tabs(page).first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: /重命名|Rename/ }).click();
    const rename = page.getByTestId('chart-tab-rename-input');
    await expect(rename).toBeVisible({ timeout: 10_000 });
    await rename.fill('E2E 改名后的图');
    await page.screenshot({ path: testInfo.outputPath('charts-tab-rename.png'), fullPage: true });
    await page.getByTestId('chart-tab-rename-save').click();
    await expect(tabs(page).first()).toContainText('E2E 改名后的图', { timeout: 15_000 });
    // 悬停 tab 出宿主的 tooltip（名字 + ticker · 周期）。
    await tabs(page).first().hover();
    await expect(page.getByRole('tooltip')).toContainText('E2E 改名后的图', { timeout: 10_000 });
    // 气泡有 150ms 的淡入：等它稳定再截，否则截到半透明的「裸文字」。
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('charts-tab-tooltip.png'), fullPage: true });

    // 关 tab ≠ 删文件：目录还在。
    const renamedSlug = await tabs(page).first().getAttribute('data-slug');
    await tabs(page).first().locator('.dsh-invest-chart-tab-close').click();
    await expect(tabs(page)).toHaveCount(before, { timeout: 15_000 });
    expect(await chartSlugs()).toContain(renamedSlug);

    // 「我的全部布局」里重新打开：它回到标签条上。
    const dialog = await openAllLayouts(page);
    await layoutRowAction(page, dialog, renamedSlug!, /打开|Open/);
    await expect(tabs(page)).toHaveCount(before + 1, { timeout: 15_000 });

    // 导入朋友的 chart.json：确认页必须先说清会跑几个脚本。
    const menu2 = await openMenu(page);
    await menu2.locator('[data-role="import"]').click();
    const importDialog = page.locator('.dsh-invest-charts-import');
    await expect(importDialog).toBeVisible();
    await importDialog.locator('.dsh-invest-charts-import-input').setInputFiles(
      join(process.cwd(), 'e2e', 'packages', 'chart', 'fixtures', 'friend-chart.json'),
    );
    await expect(importDialog).toContainText('friend chart', { timeout: 15_000 });
    await expect(importDialog).toContainText(/脚本指标|Script indicators/);
    await expect(importDialog).toContainText(/会在你的浏览器里运行|run in your browser/);
    await page.screenshot({ path: testInfo.outputPath('charts-import-confirm.png'), fullPage: true });
    await importDialog.locator('.dsh-invest-charts-import-confirm').click();
    await expect(tabs(page)).toHaveCount(before + 2, { timeout: 20_000 });
    expect(await chartSlugs()).toContain('friend-chart');

    // 删除导入的那张：进回收站，标签条上消失。
    const dialog2 = await openAllLayouts(page);
    await layoutRowAction(page, dialog2, 'friend-chart', /删除|Delete/);
    await expect(dialog2.locator('.dsh-invest-all-charts-confirm')).toContainText(/\.trash/);
    await dialog2.locator('.dsh-invest-all-charts-confirmed').click();
    await expect(page.locator('.dsh-invest-all-charts-row[data-slug="friend-chart"]')).toHaveCount(0, { timeout: 20_000 });
    const trash = await readdir(join(workspace(), '.dsh', 'invest', 'charts', '.trash'));
    expect(trash.some((name) => name.startsWith('friend-chart-'))).toBe(true);

    // 刷新：上次看的那张（改名后重新打开的那张）仍是 active。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await dismissStartupGates(page);
    await openChartTabs(page);
    await expect(tabs(page)).not.toHaveCount(0, { timeout: 20_000 });
    // aria-selected 在 tab 自己身上，所以必须直接选它（filter({ has }) 只找后代）。
    await expect(page.locator(`.dsh-invest-chart-tabs [role="tab"][data-slug="${renamedSlug}"]`))
      .toHaveAttribute('aria-selected', 'true', { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('charts-after-reload.png'), fullPage: true });
  });
});

test.describe('US 图表标签页 · 其余面板操作', () => {
  test('复制 / 搜索 / 关非当前 / header 按钮 / 坏图 / 关到空态', async ({ page }, testInfo) => {
    // 这条故事走完七八个面板操作，默认 90s 不够；slow 把它放宽到三倍。
    test.slow();
    await openChartTabs(page);
    const before = await tabs(page).count();

    // 复制当前布局：新 tab 名字带「副本」，slug 不同。
    const activeSlug = await page.locator('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]')
      .getAttribute('data-slug');
    const menu = await openMenu(page);
    await menu.locator('[data-role="duplicate"]').click();
    await expect(tabs(page)).toHaveCount(before + 1, { timeout: 20_000 });
    const copiedSlug = await page.locator('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]')
      .getAttribute('data-slug');
    expect(copiedSlug).not.toBe(activeSlug);
    await expect(page.locator('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]'))
      .toContainText(/副本|copy/i);

    // 搜索只留命中的那张。
    const searchMenu = await openMenu(page);
    await searchMenu.locator('.dsh-invest-workspace-search-input').fill('zzz-no-such-chart');
    await expect(searchMenu.locator('.dsh-invest-workspace-empty')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('charts-menu-search.png'), fullPage: true });
    await page.keyboard.press('Escape');

    // 点菜单外部（图表画布）也要关掉 —— 不能只认 Esc。
    const outsideMenu = await openMenu(page);
    await expect(outsideMenu).toBeVisible();
    // 点画布右下角（左上角被菜单盖住了，点它会落在菜单自己身上）。
    const canvas = page.locator('.dsh-invest-chart-canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box!.x + box!.width - 30, box!.y + box!.height - 30);
    await expect(page.locator('.dsh-invest-workspace-popover')).toHaveCount(0, { timeout: 10_000 });

    // 关掉一个**非当前** tab：active 不变，文件还在。
    const other = tabs(page).filter({ hasNot: page.locator('[aria-selected="true"]') }).first();
    const otherSlug = await other.getAttribute('data-slug');
    await other.locator('.dsh-invest-chart-tab-close').click();
    await expect(tabs(page)).toHaveCount(before, { timeout: 15_000 });
    await expect(page.locator('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]'))
      .toHaveAttribute('data-slug', copiedSlug!);
    expect(await chartSlugs()).toContain(otherSlug);

    // 一级导航：策略页 / 图表页在同一个 tab 内切换；设置仍开对话框。
    await ensureRailNav(page);
    await page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]').click();
    await expect(page.locator('.dsh-invest-trade-root')).toBeVisible({ timeout: 20_000 });
    // 导航组常驻：点「图表」就回到图表页，不需要切 DSH tab。
    await page.locator('.dsh-invest-nav-item[data-nav-id="chart"]').click();
    await expect(page.locator('.dsh-invest-chart-tabs')).toBeVisible({ timeout: 20_000 });

    await page.locator('.dsh-invest-chart-settings').click();
    const settings = page.locator('.dsh-invest-dialog');
    await expect(settings).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden({ timeout: 10_000 });

    // 坏图：直接在磁盘上放一份坏 chart.json，刷新后标签上必须有警告。
    const brokenDir = join(workspace(), '.dsh', 'invest', 'charts', 'e2e-broken');
    await mkdir(brokenDir, { recursive: true });
    await writeFile(join(brokenDir, 'chart.json'), '{ this is not json', 'utf8');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await dismissStartupGates(page);
    await openChartTabs(page);
    // 磁盘上出现、但没被打开过的图不会自动占一个 tab（tab = 打开集合）。
    // 它必须先出现在「我的全部布局」里，并且带 broken 说明。
    const allDialog = await openAllLayouts(page);
    const brokenRow = allDialog.locator('.dsh-invest-all-charts-row[data-slug="e2e-broken"]');
    await expect(brokenRow).toBeVisible({ timeout: 20_000 });
    await expect(brokenRow).toContainText(/读不出来|can't be read/);
    await layoutRowAction(page, allDialog, 'e2e-broken', /打开|Open/);
    const broken = page.locator('.dsh-invest-chart-tabs [role="tab"][data-slug="e2e-broken"]');
    await expect(broken).toHaveAttribute('data-broken', 'true', { timeout: 20_000 });
    await expect(broken.locator('.dsh-invest-chart-tab-dot')).toBeVisible();
    // 悬停出 tooltip（不再是原生 title）：坏图必须说清楚为什么。
    await broken.hover();
    await expect(page.getByRole('tooltip').filter({ hasText: /读不出来|can't be read/ }))
      .toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: testInfo.outputPath('charts-broken-tab.png'), fullPage: true });
    // 点开它仍然画得出图（降级成默认文档，而不是错误页）。
    await broken.click();
    await expect(page.locator('.dsh-invest-chart-canvas')).toBeVisible({ timeout: 20_000 });

    // 关到一张不剩 → 空态；空态里还能新建。
    for (let index = 0; index < 16; index += 1) {
      const count = await tabs(page).count();
      if (count === 0) break;
      await tabs(page).first().locator('.dsh-invest-chart-tab-close').click();
      await expect(tabs(page)).toHaveCount(count - 1, { timeout: 10_000 });
    }
    await expect(page.locator('.dsh-invest-chart-tabs-empty')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('charts-empty.png'), fullPage: true });
    await page.locator('.dsh-invest-chart-tabs-empty-new').click();
    await expect(tabs(page)).toHaveCount(1, { timeout: 20_000 });

    // 只有一张时：新建按钮紧跟在最后一张 tab 右边（不是钉在最右）。
    const adjacent = await page.evaluate(() => {
      const last = [...document.querySelectorAll<HTMLElement>('.dsh-invest-chart-tabs [role="tab"]')].at(-1)!;
      const plus = document.querySelector<HTMLElement>('.dsh-invest-chart-tabs-new')!;
      return plus.getBoundingClientRect().left - last.getBoundingClientRect().right;
    });
    expect(adjacent).toBeLessThan(12);

    // 建到排不下：tab 列表横向滚动，新建按钮被挤到右侧按钮的左边并停住。
    for (let index = 0; index < 6; index += 1) {
      const count = await tabs(page).count();
      await page.locator('.dsh-invest-chart-tabs-new').click();
      await expect(tabs(page)).toHaveCount(count + 1, { timeout: 20_000 });
    }
    const overflow = await page.evaluate(() => {
      const scroll = document.querySelector<HTMLElement>('.dsh-invest-chart-tabs-scroll')!;
      const plus = document.querySelector<HTMLElement>('.dsh-invest-chart-tabs-new')!;
      const settings = document.querySelector<HTMLElement>('.dsh-invest-chart-settings')!;
      return {
        scrolls: scroll.scrollWidth > scroll.clientWidth + 1,
        gapToSettings: settings.getBoundingClientRect().left - plus.getBoundingClientRect().right,
        plusLeftOfSettings: plus.getBoundingClientRect().left < settings.getBoundingClientRect().left,
      };
    });
    expect(overflow.scrolls).toBe(true);
    expect(overflow.plusLeftOfSettings).toBe(true);
    expect(overflow.gapToSettings).toBeGreaterThan(0);
    await page.screenshot({ path: testInfo.outputPath('charts-tabs-overflow.png'), fullPage: true });
  });
});
