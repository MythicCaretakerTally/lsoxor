// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：图表标签条的选中态。
 *
 * 选中标签要和下面的画布是同一张面（读起来连续），分隔线在它脚下断开，其余部分
 * 的线比原来的 4% 深一档。三条都是视觉契约，所以用计算样式与几何量断言；截图
 * 只作人工验收的产物。
 *
 * @module e2e/packages/chart/active-tab
 */

import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openChartTabs, tabs } from '../../support/chart.ts';

/** 一处背景色，逐通道比较。 */
interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/**
 * 把任意 CSS 颜色落到像素。`rgb()`、`color(srgb …)` 与宿主令牌里的 8 位十六进制
 * 都能读，逐通道比得动。
 * @param page - 页面。
 * @param value - 任意合法颜色字符串。
 */
async function resolveColor(page: Page, value: string): Promise<Rgba> {
  return page.evaluate((css) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('拿不到 2d 上下文');
    context.fillStyle = css;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return { r, g, b, a };
  }, value);
}

/**
 * 某元素的背景色。
 * @param page - 页面。
 * @param selector - 取色的元素。
 */
async function backgroundColor(page: Page, selector: string): Promise<Rgba> {
  const computed = await page.evaluate((target) => {
    const element = document.querySelector<HTMLElement>(target);
    if (element === null) throw new Error(`找不到 ${target}`);
    return getComputedStyle(element).backgroundColor;
  }, selector);
  return resolveColor(page, computed);
}

/** 选中第一张，并保证旁边还有一张未选中的（否则看不出选中态的边界）。 */
async function selectFirstOfTwo(page: Page): Promise<void> {
  await openChartTabs(page);
  let count = await tabs(page).count();
  if (count === 0) {
    // 上一个故事可能把标签关空了：空态和标签条共用同一个 header，+ 照样在。
    await page.locator('.dsh-invest-chart-tabs-new').click();
    await expect(tabs(page)).toHaveCount(1, { timeout: 20_000 });
    count = 1;
  }
  await expect(tabs(page).first()).toBeVisible({ timeout: 20_000 });
  if (count < 2) {
    await page.locator('.dsh-invest-chart-tabs-new').click();
    await expect(tabs(page)).toHaveCount(count + 1, { timeout: 20_000 });
  }
  await tabs(page).first().click();
  await expect(tabs(page).first()).toHaveAttribute('aria-selected', 'true');
  // 悬停会给未选中标签铺一层底色；采样前把指针移开标签条。
  await page.mouse.move(1, 1);
  await page.waitForTimeout(300);
}

/**
 * 三条契约逐条断言，亮色与深色各跑一遍。
 * @param page - 页面。
 * @param testInfo - 用来落截图。
 * @param label - 主题名，进截图文件名。
 */
async function expectConnectedTab(page: Page, testInfo: TestInfo, label: string): Promise<void> {
  const tabColor = await backgroundColor(page, '.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]');
  const pageColor = await backgroundColor(page, 'body');
  const stripColor = await backgroundColor(page, '.dsh-invest-chart-tabs-header');
  const idleColor = await backgroundColor(page, '.dsh-invest-chart-tabs [role="tab"][aria-selected="false"]');

  // 选中标签与画布同色：两处都取 --dsw-alias-bg-base。
  expect(tabColor).toEqual(pageColor);
  // 标签条错开一档，否则同色的卡片看不出来。
  expect(stripColor).not.toEqual(pageColor);
  expect(stripColor.a).toBe(255);
  // 未选中标签透明，透出标签条那一档。
  expect(idleColor.a).toBe(0);

  const metrics = await page.evaluate(() => {
    const header = document.querySelector<HTMLElement>('.dsh-invest-chart-tabs-header');
    const tab = document.querySelector<HTMLElement>('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]');
    const scroll = document.querySelector<HTMLElement>('.dsh-invest-chart-tabs-scroll');
    if (header === null || tab === null || scroll === null) throw new Error('标签条结构不完整');
    const style = getComputedStyle(header);
    return {
      headerBottom: header.getBoundingClientRect().bottom,
      tabBottom: tab.getBoundingClientRect().bottom,
      scrollBottom: scroll.getBoundingClientRect().bottom,
      border: style.borderBottomWidth,
      shadow: style.boxShadow,
      line: getComputedStyle(document.body).getPropertyValue('--dsw-alias-border-l2'),
    };
  });
  // 标签底边与 header 底边齐平：填充正好压住分隔线那一行，线在标签处断开。
  expect(Math.abs(metrics.tabBottom - metrics.headerBottom)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(metrics.scrollBottom - metrics.headerBottom)).toBeLessThanOrEqual(0.5);
  // 分隔线是内阴影（子元素能盖住它），不再是内容盒之外的 border。
  expect(metrics.border).toBe('0px');
  expect(metrics.shadow).toContain('inset');
  // 线用 border-l2：原来是 4% 的 border-l1。宿主令牌可能写成 8 位十六进制，
  // 计算出来的阴影是 rgba()，两边都落到像素再比。
  const shadowColor = /^(?:rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-fA-F]{3,8})/.exec(metrics.shadow)?.[0];
  expect(shadowColor).toBeDefined();
  expect(await resolveColor(page, shadowColor!)).toEqual(await resolveColor(page, metrics.line));

  const root = page.locator('.dsh-invest-chart-tabs-page');
  const box = await root.boundingBox();
  expect(box).not.toBeNull();
  await page.screenshot({
    path: testInfo.outputPath(`active-tab-${label}-top.png`),
    clip: { x: box!.x, y: box!.y, width: box!.width, height: Math.min(210, box!.height) },
  });
  await page.screenshot({ path: testInfo.outputPath(`active-tab-${label}.png`), fullPage: true });
}

test.describe('US 图表标签条 · 选中态（亮色）', () => {
  test.use({ colorScheme: 'light' });
  test('选中标签与画布连成一张面，分隔线在它脚下断开', async ({ page }, testInfo) => {
    await selectFirstOfTwo(page);
    await expectConnectedTab(page, testInfo, 'light');
  });
});

test.describe('US 图表标签条 · 选中态（深色）', () => {
  test.use({ colorScheme: 'dark' });
  test('深色下同一条契约成立', async ({ page }, testInfo) => {
    await selectFirstOfTwo(page);
    await expectConnectedTab(page, testInfo, 'dark');
  });
});
