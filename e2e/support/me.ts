// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「我的」收口页的跨套件点击动作（support）。
 *
 * 这里只放「人真的会做的几步」:打开投资 → 点一级导航「我的」→ 点某个条目。
 * 断言留在故事里。
 *
 * @module e2e/support/me
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { openChart } from './trading.ts';
import { dismissStartupGates } from './gates.ts';

export { appUrl } from './env.ts';

/** 「我的」列表页根节点。 */
export function meSurface(page: Page): Locator {
  return page.locator('.dsh-invest-me-root');
}

/**
 * 打开「我的」收口页。
 * @param page - Playwright 页面。
 * @returns 列表页根节点。
 */
export async function openMe(page: Page): Promise<Locator> {
  await openChart(page);
  // 首启/登录门可能比图表晚挂上来，遮罩会吃掉「我的」这一次点击。
  await dismissStartupGates(page);
  const nav = page.locator('.dsh-invest-nav-item[data-nav-id="me"]');
  await expect(nav).toBeVisible({ timeout: 20_000 });
  await nav.click();
  const root = meSurface(page);
  await expect(root).toBeVisible({ timeout: 20_000 });
  return root;
}

/**
 * 从列表点开一个条目,等二级页出现。
 * @param page - Playwright 页面。
 * @param entryId - 条目 id(行上的 `data-entry-id`)。
 * @returns 页面栈里当前这一页。
 */
export async function openMeEntry(page: Page, entryId: string): Promise<Locator> {
  const row = meSurface(page).locator(`.dsh-invest-me-row[data-entry-id="${entryId}"]`);
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  const stack = page.locator('.dsh-invest-page-stack').last();
  await expect(stack).toBeVisible({ timeout: 20_000 });
  return stack;
}
