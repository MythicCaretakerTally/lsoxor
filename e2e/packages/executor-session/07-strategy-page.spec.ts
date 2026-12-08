/**
 * 用户故事：一级导航在同一个投资 tab 内切换「图表 / 自选 / 策略」。
 *
 * 修的是「一个页面一个 tab」的旧结构：策略曾经靠开第二个 DSH tab 进入，切过去
 * 之后图表只能靠点回 tab 才回得来。现在三个页面住在同一个投资 tab 里，导航组
 * 常驻（宽屏在左、窄屏在底），点哪个就切哪一页，tab 条上始终只有一个「投资」。
 *
 * 只断言用户看得见的东西（可见/不可见、选中态、tab 数量），不绑定账户或行情。
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../../support/trading.ts';

/** 右侧栏的 tab 条：chip 由 dockkit 画，role=tab。 */
function stripOf(page: import('@playwright/test').Page) {
  return page.locator('[data-dockkit-strip]').first();
}

test.describe('US-9 图表/自选/策略是同一个投资 tab 的三个页面', () => {
  test('三个导航按钮都在；点策略进交易页、点图表回图表页，tab 数不变', async ({ page }, testInfo) => {
    const chart = await openChart(page);
    await expect(chart).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us9-chart.png'), fullPage: true });

    const strip = stripOf(page);
    const investChip = strip.getByRole('tab', { name: /^(投资|Invest)(\s|$)/ }).first();
    await expect(investChip).toBeVisible();
    await expect(strip.getByRole('tab')).toHaveCount(1);

    // 导航组：三项，顺序固定；默认 660px 侧栏走底部横排（左侧竖排见 04-mobile 的全屏档）。
    const nav = page.locator('.dsh-invest-nav');
    await expect(nav).toBeVisible();
    const ids = await page.locator('.dsh-invest-nav-item').evaluateAll(
      (nodes) => nodes.map((node) => node.getAttribute('data-nav-id')),
    );
    expect(ids).toEqual(['chart', 'watchlist', 'strategy']);
    await expect(page.locator('.dsh-invest-nav-item[data-nav-id="chart"]')).toContainText(/图表|Chart/);
    await expect(page.locator('.dsh-invest-nav-item[data-nav-id="watchlist"]')).toContainText(/自选|Watchlist/);
    await expect(page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]')).toContainText(/策略|Strategy/);
    await expect(nav).toHaveAttribute('aria-label', /投资页面|Invest pages/);

    const navFacts = await page.evaluate(() => {
      const app = document.querySelector<HTMLElement>('.dsh-invest-app');
      const navEl = document.querySelector<HTMLElement>('.dsh-invest-nav');
      const items = [...document.querySelectorAll<HTMLElement>('.dsh-invest-nav-item')];
      if (app === null || navEl === null || items.length === 0) return null;
      const first = items[0]!;
      return {
        layout: app.getAttribute('data-layout'),
        direction: getComputedStyle(navEl).flexDirection,
        sameRow: items.every((item) => {
          const box = item.getBoundingClientRect();
          const firstBox = first.getBoundingClientRect();
          return Math.abs((box.top + box.height / 2) - (firstBox.top + firstBox.height / 2)) < 2;
        }),
      };
    });
    expect(navFacts).not.toBeNull();
    expect(navFacts!.layout).toBe('bottom');
    expect(navFacts!.direction).toBe('row');
    // 底部横排：所有按钮在一条水平线上。
    expect(navFacts!.sameRow).toBe(true);

    const strategyNav = page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]');
    const chartNav = page.locator('.dsh-invest-nav-item[data-nav-id="chart"]');
    await expect(chartNav).toHaveAttribute('aria-current', 'page');

    await strategyNav.click();
    const trading = page.locator('.dsh-invest-trade-root');
    await expect(trading).toBeVisible({ timeout: 20_000 });
    await expect(strategyNav).toHaveAttribute('aria-current', 'page');
    // 导航组常驻，图表页只是不可见 —— 不是换了一个 tab。
    await expect(nav).toBeVisible();
    await expect(chart).toBeHidden();
    await expect(strip.getByRole('tab')).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('us9-strategy-page.png'), fullPage: true });

    // 点「图表」就回来（不需要找 tab）。
    await chartNav.click();
    await expect(chart).toBeVisible({ timeout: 20_000 });
    await expect(trading).toBeHidden();
    await expect(chartNav).toHaveAttribute('aria-current', 'page');
    await expect(strip.getByRole('tab')).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('us9-back-to-chart.png'), fullPage: true });

    // 再点策略：同一个页面被重新显示，不会开出第二个 tab。
    await strategyNav.click();
    await expect(trading).toBeVisible({ timeout: 20_000 });
    await expect(strip.getByRole('tab')).toHaveCount(1);

    // 收尾回到图表：下一个故事（共用同一份布局）从「图表是当前页」开始。
    await chartNav.click();
    await expect(chart).toBeVisible({ timeout: 20_000 });
  });
});
