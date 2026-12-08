// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Vela 侧栏面板的开关:宽档点顶栏那一排,窄档从「面板」菜单里点,手机档走底栏抽屉。
 *
 * 图表页的容器 ≤1000px 时,顶栏那一排面板开关会被收进「面板」菜单 —— 顶栏在
 * 装不下时只裁剪、不报错,所以入口会真的消失。故事要开的还是同一个面板,只是路径
 * 变了,这里把它包成一条:「已经开着就返回,否则按当前宽度走对应的入口」。
 *
 * ⚠️ 不按容器类名定位:同一个页面里可能同时有主图与详情图两套 Vela 实例(自选/详情
 * 页),面板和开关都是全局唯一的 id。找按钮时挑**可见**的那一个。
 *
 * @module e2e/support/vela-panels
 */

import { expect, type Locator, type Page } from '@playwright/test';

/** 面板根节点(`.vela-panel.vela-panel-<id>`)。 */
function surfaceOf(page: Page, panelId: string): Locator {
  return page.locator(`.vela-panel.vela-panel-${panelId}`);
}

/** 第一个可见的匹配项(没有就是 undefined)。 */
async function firstVisible(locator: Locator): Promise<Locator | undefined> {
  const count = await locator.count();
  for (let index = 0; index < count; index += 1) {
    const one = locator.nth(index);
    if (await one.isVisible().catch(() => false)) return one;
  }
  return undefined;
}

/** 点一次「这个面板的开关」。 */
async function clickToggle(page: Page, panelId: string): Promise<void> {
  const toggle = page.locator(`button.vela-widget-panel-${panelId}`);
  const label = (await toggle.count()) > 0 ? await toggle.first().getAttribute('aria-label') : null;
  const direct = await firstVisible(toggle);
  if (direct !== undefined) {
    await direct.click().catch(async () => {
      // 侧栏的 tab body 有时盖在 widget 上,命中测试会判它不可点;事件本身仍然有效。
      await direct.evaluate((node) => { (node as HTMLElement).click(); });
    });
    return;
  }

  // 窄档:顶栏「面板」菜单。
  const more = await firstVisible(page.locator('[data-action-id^="dsh-invest.chart-more-"]'));
  if (more !== undefined) {
    await more.click();
    const menu = page.locator('.vela-menu').last();
    await expect(menu).toBeVisible({ timeout: 10_000 });
    const row = (label === null ? menu.locator('.vela-menu-item') : menu.locator('.vela-menu-item').filter({ hasText: label })).first();
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.click().catch(async () => {
      await row.evaluate((node) => { (node as HTMLElement).click(); });
    });
    return;
  }

  // 手机档:Vela 自己的底栏抽屉里列着面板。host 的版本没有这个入口时再退回按名字找。
  const barMore = await firstVisible(page.locator('.vela-mobilebar').getByRole('button', { name: /更多|More/ }));
  if (barMore !== undefined && label !== null) {
    await barMore.click();
    const row = page.locator('.vela-md-row').filter({ hasText: label }).first();
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.click();
    return;
  }

  const named = page.getByRole('button', { name: label ?? panelId }).filter({ visible: true }).first();
  await named.click();
}

/**
 * 打开 Vela 的侧栏面板(已经开着就返回)。
 * @param page - 页面。
 * @param panelId - Vela 面板 id,如 `dsh-invest-orders`。
 * @returns 面板根节点。
 */
export async function openVelaPanel(page: Page, panelId: string): Promise<Locator> {
  const surface = surfaceOf(page, panelId);
  if (await firstVisible(surface) !== undefined) return surface.first();
  await clickToggle(page, panelId);
  await expect(surface.first()).toBeVisible({ timeout: 20_000 });
  return surface.first();
}

/**
 * 关掉 Vela 的侧栏面板(没开就是空操作)。
 * @param page - 页面。
 * @param panelId - Vela 面板 id。
 */
export async function closeVelaPanel(page: Page, panelId: string): Promise<void> {
  const surface = surfaceOf(page, panelId);
  if (await firstVisible(surface) === undefined) return;
  await clickToggle(page, panelId);
  await expect(surface.first()).toBeHidden({ timeout: 15_000 });
}
