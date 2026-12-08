// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 7：在「投资」tab 里直接用富自选表。
 *
 * 行为轨迹：先在自选 tab 建两只 → 切到投资 tab → 打开图表侧栏「自选」
 * → 看到分组 / 表格 / 走势 / 添加栏 → 在侧栏里再加一只 → 点 ETH 行
 * → 关掉侧栏，图表已切到 ETHUSDT。
 *
 * 这条故事验证的是**插件把富表挂进核心图表页**，不是核心旧版的标的字符串列表。
 */

import { expect, test } from '@playwright/test';
import { addSymbol, clickRowIn, openWatchlist, resetWatchlist } from '../../support/watchlist.ts';
import { openVelaPanel } from '../../support/vela-panels.ts';
import { openChartTabs } from '../../support/chart.ts';

test.describe('US-7 投资 tab 里的富自选表', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('分组/表格/走势/增删改查与点击联动都挂在投资 tab', async ({ page }, testInfo) => {
    await addSymbol(page, 'BTCUSDT');
    await addSymbol(page, 'ETHUSDT');

    // 首页没有活动会话时,投资 tab 只会显示占位;先建一个会话。
    const newSession = page.getByRole('button', { name: /New Session|新会话/ }).first();
    if (await newSession.count()) {
      await newSession.click();
      await page.waitForTimeout(1_200);
    }

    // 切到核心图表页:入口由 charts 套件负责,不赌「新标签页 → 投资」落在哪一页。
    await openChartTabs(page);

    // 图表顶栏的「自选」面板开关（宽档在顶栏，窄档在「更多」菜单里）。
    const panel = await openVelaPanel(page, 'dsh-invest--watchlist');

    const rich = page.locator('.dsh-invest-ext-rich [data-testid="watchlist-surface"]');
    await expect(rich).toBeVisible({ timeout: 20_000 });
    const rows = rich.getByTestId('watchlist-grid').last().locator('table[role="grid"] tbody tr');
    await expect(rows).toHaveCount(2, { timeout: 20_000 });
    await expect(rich.locator('table[role="grid"] thead')).toContainText(/走势|Trend/);
    await expect(page.locator('body')).toContainText(/Watchlist|自选/);
    await expect(rows.filter({ hasText: 'BTCUSDT' })).toHaveCount(1);

    /*
     * header 只放标题与面板操作按钮;分组栏和工具栏在 header 下方(正文顶部)。
     * 高度与其它侧栏面板统一成一条(桌面 36px)。
     */
    const header = panel.locator('.vela-panel-header');
    await expect(header.locator('.vela-panel-title')).toContainText(/自选|Watchlist/);
    await expect(header.getByTestId('watchlist-toolbar')).toHaveCount(0);
    await expect(rich.getByTestId('watchlist-toolbar')).toBeVisible();
    const headerBox = await header.boundingBox();
    const toolbarBox = await rich.getByTestId('watchlist-toolbar').boundingBox();
    expect(headerBox?.height ?? 0).toBeLessThanOrEqual(34);
    expect(toolbarBox?.y ?? 0).toBeGreaterThanOrEqual((headerBox?.y ?? 0) + (headerBox?.height ?? 0) - 1);
    const tableWidth = await rich.locator('.dsh-invest-watchlist-table').evaluate((element) => element.clientWidth);
    const gridWidth = await rich.getByTestId('watchlist-grid').evaluate((element) => element.getBoundingClientRect().width);
    expect(gridWidth).toBeGreaterThanOrEqual(tableWidth - 4);

    // 专门留一张「投资 tab 侧栏里的自选面板」截图,并在截图前确认面板没有被裁成一条。
    const panelBox = await rich.boundingBox();
    expect(panelBox?.width ?? 0).toBeGreaterThan(320);
    expect(panelBox?.height ?? 0).toBeGreaterThan(260);
    // 等图表首屏行情到位,让截图同时包含「投资 tab + 自选侧栏 + 图表」而不是空白加载态。
    await page.waitForTimeout(2_000);
    await page.screenshot({ path: testInfo.outputPath('us7-invest-watchlist-panel.png'), fullPage: true });

    // 底部手动输入行在投资侧栏里已移除；添加走工具栏 + 的多选弹窗。
    await expect(rich.locator('input[aria-label*="输入代码"], input[aria-label*="Enter a symbol"]')).toHaveCount(0);
    await expect(rich.locator('[data-testid="detail-hint"]')).toHaveCount(0);
    await page.locator('[data-testid="batch-add-button"]:visible').last().click();
    const dialog = page.getByTestId('batch-dialog');
    await expect(dialog).toBeVisible();
    const manual = dialog.getByTestId('batch-manual-input');
    await expect(manual).toBeVisible({ timeout: 20_000 });
    await manual.fill('binance:SOLUSDT');
    await dialog.getByTestId('batch-manual-add').click();
    await expect(rows).toHaveCount(3, { timeout: 20_000 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // 点击联动：选 ETH，图表切到 ETH,详情在自选面板内部(宽分栏或整页)。
    await clickRowIn(page, rich, 'ETHUSDT');
    await page.waitForTimeout(1_500);
    await expect(page.locator('body')).toContainText(/ETHUSDT\s*1h/, { timeout: 20_000 });
    await expect(page.locator('body')).toContainText(/BINANCE/);
    const detailPane = rich.getByTestId('watchlist-detail-pane');
    await expect(detailPane).toBeVisible();
    await expect(detailPane).toContainText('ETHUSDT');
    // 不再另画一条 dock strip,也不回到自选自己的轻量详情。
    await expect(page.locator('.dsh-invest-watchlist-detail-host')).toHaveCount(0);
    await expect(rich.locator('.dsh-invest-watchlist-detail')).toHaveCount(0);

    await page.screenshot({ path: testInfo.outputPath('us7-invest-rich-table.png') });
  });
});
