// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事:热榜的类目/榜单布局。
 *
 * 只验证排版,不等数据:类目条完整、当前类目水平居中、榜单贴边不额外缩进。
 * 数据故事在 04-ranking.spec.ts,受上游限流影响更大。
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openRanking, RANKING } from '../../support/home.ts';

test.describe('US-4 热榜布局', () => {
  test('类目完整、类目条居中、8px 内边距', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1960, height: 1000 });
    const { ranking } = await openRanking(page);

    const categories = ranking.locator('.dsh-invest-home-ranking-cats [role="tab"]');
    expect(await categories.count()).toBeGreaterThanOrEqual(10);
    const labels = (await categories.allTextContents()).join(' ');
    for (const label of [/A股|A-shares/, /板块|Sectors/, /ETF/, /可转债|Convertibles/,
      /港股|Hong Kong/, /美股|US/, /指数|Indices/, /加密|Crypto/,
      /黄金商品|Commodities/, /全球|Global/]) {
      expect(labels).toMatch(label);
    }

    const centered = await ranking.locator('.dsh-invest-home-ranking-cats').evaluate((cats) => {
      const tabs = [...cats.querySelectorAll<HTMLElement>('[role="tab"]')];
      const first = tabs[0];
      const last = tabs[tabs.length - 1];
      if (first === undefined || last === undefined) return false;
      if (cats.scrollWidth > cats.clientWidth + 1) return false;
      const a = first.getBoundingClientRect();
      const b = last.getBoundingClientRect();
      const box = cats.getBoundingClientRect();
      return Math.abs((a.left - box.left) - (box.right - b.right)) < 8;
    });
    expect(centered).toBe(true);

    const geometry = await ranking.evaluate((root) => {
      const panel = root.closest('.dsh-invest-home-panel');
      const table = root.querySelector<HTMLElement>('.dsh-invest-home-ranking-table');
      if (panel === null || table === null) return undefined;
      return {
        root: root.getBoundingClientRect().left,
        panel: panel.getBoundingClientRect().left,
        table: table.getBoundingClientRect().left,
      };
    });
    expect(geometry).toBeDefined();
    expect(Math.abs((geometry!.root - geometry!.panel) - 8)).toBeLessThanOrEqual(1);
    expect(geometry!.table - geometry!.root).toBeLessThanOrEqual(6);

    const gear = ranking.locator('.dsh-invest-home-ranking-settings-button');
    await expect(gear).toBeVisible();
    const atRight = await gear.evaluate((button) => {
      const row = button.parentElement;
      if (row === null) return false;
      return Math.abs(row.getBoundingClientRect().right - button.getBoundingClientRect().right) <= 8;
    });
    expect(atRight).toBe(true);
    await gear.click();
    await expect(page.locator('[role="dialog"]')).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('ranking-settings.png') });
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);

    await page.screenshot({ path: testInfo.outputPath('ranking-layout.png') });
  });
});
