// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 首页的跨套件点击动作（support）。
 *
 * 首页是投资 tab 的默认落点(order 0),所以从别的页面回来时只要点一级导航的
 * 「首页」;从冷启动进来则先借 `openChart` 把投资 tab 打开。
 *
 * @module e2e/support/home
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { dismissStartupGates } from './gates.ts';
import { openChart } from './trading.ts';

/** 首页根节点。 */
export function homeRoot(page: Page): Locator {
  return page.locator('.dsh-invest-home-root');
}

/**
 * 打开首页。
 * @param page - Playwright 页面。
 * @returns 首页根节点。
 */
export async function openHome(page: Page): Promise<Locator> {
  await openChart(page);
  const nav = page.locator('.dsh-invest-nav-item[data-nav-id="home"]');
  await expect(nav).toBeVisible({ timeout: 20_000 });
  /*
   * `openChart` 在图表已经可见时会提前返回,不会走它自己的启动门流程;而页面刚
   * reload 完时 Get started / 首启引导会在之后才挂上来,遮罩会吃掉这一次点击。
   * 所以每次点击前清一遍,被拦住就等下一帧再清、再点。
   */
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await dismissStartupGates(page);
    try {
      await nav.click({ timeout: 5_000 });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      await page.waitForTimeout(600);
    }
  }
  await dismissStartupGates(page);
  const root = homeRoot(page);
  await expect(root).toBeVisible({ timeout: 20_000 });
  return root;
}

/**
 * 打开首页并停在「发现」页,等到布局首帧与卡片网格出现。
 *
 * 布局走核心的控制 dataset(WS 推送),所以「网格出现」比「首页根可见」晚一步:
 * 首帧之前外壳只画占位。这里把「点发现 tab + 等 ready」收成一处,三个发现页故事
 * 用同一条轨迹。
 * @param page - Playwright 页面。
 * @returns 首页根节点。
 */
export async function openDiscover(page: Page): Promise<Locator> {
  const root = await openHome(page);
  const tab = root.getByRole('tab', { name: /发现|Discover/ }).first();
  await expect(tab).toBeVisible({ timeout: 20_000 });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  await expect(root.locator('.dsh-invest-home-discover'))
    .toHaveAttribute('data-layout-status', 'ready', { timeout: 30_000 });
  await expect(root.locator('.dsh-invest-home-masonry')).toBeVisible({ timeout: 20_000 });
  return root;
}

/** 热榜根节点选择器。 */
export const RANKING = '.dsh-invest-home-ranking';

/**
 * 打开首页并停在「热榜」。
 * @param page - Playwright 页面。
 * @returns 首页根与热榜根。
 */
export async function openRanking(page: Page): Promise<{ root: Locator; ranking: Locator }> {
  const root = await openHome(page);
  const tab = root.getByRole('tab', { name: /热榜|Hot list/ }).first();
  await expect(tab).toBeVisible({ timeout: 20_000 });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  const ranking = root.locator(RANKING);
  await expect(ranking).toBeVisible({ timeout: 20_000 });
  return { root, ranking };
}
