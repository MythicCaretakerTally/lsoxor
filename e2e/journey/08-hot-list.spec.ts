// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 J8：热榜快速横切，不能出「空卡」。
 *
 * 「只预取相邻类目」之后，快速滑到更远的类目时那一格可能还没数据。这条故事钉的是：
 * 此刻必须**至少有一句可读懂的话**——行、正在加载、或可重试的失败说明；不能是
 * 一块什么都没有的空白，也不能是「数据面未就绪」这种内部词。
 */
import { expect, test } from '@playwright/test';
import { openHome } from '../support/home.ts';

test.describe('US-48 热榜快速切换', () => {
  test('快速连切类目，落点总有可读内容', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const root = await openHome(page);
    await root.getByRole('tab', { name: /热榜|Hot list|Trending/ }).first().click();
    await expect(root.getByTestId('ranking-page')).toBeVisible({ timeout: 20_000 });

    const cats = root.locator('.dsh-invest-home-ranking-cat');
    await expect(cats.first()).toBeVisible({ timeout: 20_000 });
    const count = await cats.count();
    expect(count).toBeGreaterThan(1);

    const activePanel = root.locator('.dsh-invest-home-ranking-catpanel:not([hidden])');
    const assertReadable = async (): Promise<void> => {
      // 行 / 可见的加载标签 / 状态说明，三者必居其一。
      const readable = activePanel.locator(
        '.dsh-invest-home-ranking-row, .dsh-invest-home-ranking-loading, .dsh-invest-home-ranking-state, [role="alert"]',
      );
      await expect.poll(async () => readable.count(), { timeout: 15_000 }).toBeGreaterThan(0);
      await expect(activePanel).not.toContainText(/数据面未就绪|Data is not ready/);
      // 空卡的定义：正文没有任何可读文本。
      expect((await activePanel.innerText()).trim().length).toBeGreaterThan(0);
    };

    // 跳到离当前最远的类目，再快速往回切两个。
    await cats.last().click();
    await assertReadable();
    for (const index of [1, 0]) {
      await cats.nth(index).click();
      await assertReadable();
    }

    // 顺着快速点一轮，每一步都留一个可读状态。
    for (let index = 1; index < Math.min(count, 6); index += 1) {
      await cats.nth(index).click();
      await page.waitForTimeout(80);
      const readable = activePanel.locator(
        '.dsh-invest-home-ranking-row, .dsh-invest-home-ranking-loading, .dsh-invest-home-ranking-state, [role="alert"]',
      );
      expect(await readable.count(), `第 ${index} 个类目没有可读内容`).toBeGreaterThan(0);
    }

    await page.screenshot({ path: testInfo.outputPath('journey-ranking.png'), fullPage: true });
  });
});
