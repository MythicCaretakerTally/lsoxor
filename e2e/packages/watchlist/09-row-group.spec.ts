// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 9：行模式（Normal / Aggregated）与分组段。
 *
 * 行为轨迹：打开自选 → 加 BTC/ETH/SOL → 点工具栏的行模式按钮 → 看到
 * ROW MODE / GROUP 两段与选中项 → 截图 → 选 Venue / Asset type / Market type，
 * 表格里真的出现分组标题行与数据行 → 清除分组回到平表。
 *
 * 断言看的是**表格本身**（分组标题行 + 数据行），不是菜单自己的状态：
 * 分组必须真的落到表里才算数。
 */

import { expect, test } from '@playwright/test';
import { openChart } from '../../support/trading.ts';
import { dataRowCount, openSettings, openWatchlist, sectionTexts, seedWatchlist, surface } from '../../support/watchlist.ts';

test.describe('US-9 行模式与分组', () => {
  test.beforeEach(async ({ page }) => {
    // 目录索引冷启动时添加弹窗是空的:表格/菜单这条链用 seed,不依赖 catalog。
    await openChart(page);
    await seedWatchlist(page, {
      groups: [{ id: 'g-core', name: '核心', parentId: null, order: 0 }],
      items: [
        { id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-core', order: 0, addedAt: 1 },
        { id: 'i-eth', venue: 'binance', ticker: 'ETHUSDT', family: 'spot', groupId: 'g-core', order: 1, addedAt: 1 },
        { id: 'i-sol', venue: 'binance', ticker: 'SOLUSDT', family: 'spot', groupId: 'g-core', order: 2, addedAt: 1 },
      ],
    });
    await openWatchlist(page);
  });

  test('菜单、聚合与三种分组段,清除后回到平表', async ({ page }, testInfo) => {
    const view = surface(page);
    // 行模式菜单是宿主的 Menu:按我们传的 listClassName 找卡片。
    const menu = page.locator('.dsh-invest-watchlist-rowmodemenu');
    await expect.poll(() => dataRowCount(page), { timeout: 20_000 }).toBe(3);

    /*
     * 参照图是深色面板:切到深色再截菜单,才比得出位置/分区/选中态。
     * 主题是全局设置,点完 Esc 关对话框即可;这个用例之后不再依赖主题。
     * 宿主没有设置入口时(部分版本的侧栏只有账户菜单)跳过换色,菜单断言照跑。
     */
    await openSettings(page);
    const dark = page.getByRole('button', { name: /深色|Dark/ });
    if (await dark.count() > 0) {
      await dark.click();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }

    // 菜单：Row mode / Group 两段、2 个行模式 + 7 个分组项。
    await view.getByTestId('rowmode-button').click();
    await expect(menu).toBeVisible();
    await expect(menu).toContainText(/row mode|行模式/i);
    await expect(menu).toContainText(/group|分组/i);
    await expect(menu.getByRole('menuitem')).toHaveCount(9);
    await page.screenshot({ path: testInfo.outputPath('us9-rowmode-menu.png') });

    // 聚合：三个代码在同一个 venue 上没有重复，行数不变；切回 Normal 也是平的。
    await menu.getByRole('menuitem', { name: /aggregated|聚合/i }).click();
    await expect(menu).toBeHidden();
    await expect.poll(() => dataRowCount(page)).toBe(3);
    await view.getByTestId('rowmode-button').click();
    await menu.getByRole('menuitem', { name: /normal|普通/i }).click();
    await expect.poll(() => dataRowCount(page)).toBe(3);

    // Venue：一条 BINANCE 段标题 + 三条数据行。
    await view.getByTestId('rowmode-button').click();
    await menu.getByRole('menuitem', { name: /venue|交易场所/i }).click();
    await expect(menu).toBeHidden();
    await expect.poll(async () => (await sectionTexts(page))[0] ?? '').toContain('BINANCE');
    await expect.poll(() => dataRowCount(page)).toBe(3);
    await page.screenshot({ path: testInfo.outputPath('us9-venue-sections.png') });

    // Asset type：crypto 段。
    await view.getByTestId('rowmode-button').click();
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitem', { name: /asset type|资产类型/i }).click();
    await expect.poll(async () => (await sectionTexts(page))[0] ?? '').toMatch(/crypto|加密货币/i);

    // Market type：现货段（Hyperliquid 的永续标的是另一段，这里三只都是现货）。
    await view.getByTestId('rowmode-button').click();
    await menu.getByRole('menuitem', { name: /market type|市场类型/i }).click();
    await expect.poll(async () => (await sectionTexts(page))[0] ?? '').toMatch(/spot|现货/i);

    // 清除分组：段标题消失，三条数据行还在。
    await view.getByTestId('rowmode-button').click();
    await menu.getByRole('menuitem', { name: /clear grouping|清除分组/i }).click();
    await expect(menu).toBeHidden();
    await expect.poll(async () => (await sectionTexts(page)).length).toBe(0);
    await expect.poll(() => dataRowCount(page)).toBe(3);
    await page.screenshot({ path: testInfo.outputPath('us9-cleared.png') });
  });
});
