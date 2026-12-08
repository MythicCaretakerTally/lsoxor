// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表标签页的跨套件点击动作（support）。
 *
 * 复用交易故事里的「打开图表」：两个故事面对的是同一个右侧栏、同一份恢复逻辑，
 * 各写一份只会让其中一份先烂掉。这里只补标签条自己的定位器。
 *
 * @module e2e/support/chart
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { dismissStartupGates } from './gates.ts';
import { openChart, revealRailNav } from './trading.ts';

export { revealRailNav };

export { dismissStartupGates };

/**
 * 这条 URL 是不是一次 K 线读取。
 *
 * 图表常规时段走 `/router/history`，扩展时段/未映射周期仍走 `/data/:venue/bars`；
 * e2e 不应该再只认后者。
 * @param url - 响应/请求 URL。
 * @returns 是 K 线路径时为 true。
 */
export function isBarsUrl(url: string): boolean {
  return /\/dsh-invest\/(?:router\/history|data\/[^/]+\/bars)(?:[?#]|$)/u.test(url);
}

export async function openChartTabs(page: Page): Promise<Locator> {
  /*
   * 宿主偶尔会把已注册的 tab 渲染成「Nothing here can view this kind of content」
   * （一次性加载失败）。刷新一次能自愈，所以这里最多重试一次；仍失败就把原错误抛出去。
   */
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await openChart(page);
    } catch {
      /* 落到下面的兜底：DSH 恢复到了策略页/其它 tab 时，openChart 找不到「投资」指南入口 */
    }
    await dismissStartupGates(page);
    const strip = page.locator('.dsh-invest-chart-tabs');
    if (await strip.isVisible().catch(() => false)) return strip;
    if (attempt === 0 && await page.getByText(/Nothing here can view this kind of content/).count() > 0) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      continue;
    }
    // 已在图表/策略 tab 之间恢复时，指南入口不存在；直接点右侧栏的「投资」tab。
    const investTab = page.getByRole('tab', { name: /^(投资|Invest)(\s|$)/ }).first();
    if (await investTab.count()) await investTab.click().catch(() => {});
    await expect(strip).toBeVisible({ timeout: 20_000 });
    return strip;
  }
  return expect(page.locator('.dsh-invest-chart-tabs')).toBeVisible({ timeout: 20_000 });
}

/** 标签条上「打开着的」tab。 */
export function tabs(page: Page): Locator {
  return page.locator('.dsh-invest-chart-tabs [role="tab"]');
}

/** 打开布局菜单（标签条最左的触发器）。 */
export async function openMenu(page: Page): Promise<Locator> {
  await page.locator('.dsh-invest-chart-tabs-menu').click();
  const menu = page.locator('.dsh-invest-workspace-popover');
  await expect(menu).toBeVisible({ timeout: 10_000 });
  return menu;
}

/** 布局菜单 →「我的布局」→ 管理弹窗。 */
export async function openAllLayouts(page: Page): Promise<Locator> {
  const menu = await openMenu(page);
  await menu.locator('[data-role="all"]').click();
  const dialog = page.locator('.dsh-invest-layouts');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  return dialog;
}

/**
 * 在「我的布局」弹窗里点某一行行尾 `…` 菜单里的一项。
 *
 * 菜单由宿主 `Menu` portal 到 `document.body`，所以 locator 必须从 `page` 取，
 * 不能从 `dialog` 里找。
 */
export async function layoutRowAction(
  page: Page,
  dialog: Locator,
  slug: string,
  label: RegExp,
): Promise<void> {
  const row = dialog.locator(`.dsh-invest-all-charts-row[data-slug="${slug}"]`);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.locator('.dsh-invest-layouts-more').click();
  await page.getByRole('menuitem', { name: label }).click();
}
