// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 国内用户身份：中文界面、红涨绿跌、A 股行情与自选。
 *
 * 身份来自 `support/personas.ts`：浏览器语言 zh-CN、时区 Asia/Shanghai。
 * 装包来源由 `scripts/e2e.mjs` 决定；从镜像装的那条在 `e2e/mirror`。
 */
import { expect, test } from '@playwright/test';
import { openChart } from '../support/trading.ts';
import { openMarket, openMarketTab } from '../support/market.ts';
import { DOMESTIC } from '../support/personas.ts';
import { addSymbol, clickRow, openWatchlist, resetWatchlist, rowOf } from '../support/watchlist.ts';

test.use(DOMESTIC.browser);

/** 一级导航的中文名。 */
const NAV_LABELS: Readonly<Record<string, string>> = {
  home: '首页',
  chart: '图表',
  market: '行情',
  watchlist: '自选',
  assets: '资产',
  strategy: '策略',
  me: '我的',
};

test.describe('US-54 国内用户的第一眼', () => {
  test('中文导航、红涨绿跌默认、A 股行情与自选', async ({ page }, testInfo) => {
    // 先到图表（openChart 会压掉首启引导），再点「首页」——这就是装好后的第一眼。
    await openChart(page);
    await page.locator('.dsh-invest-nav-item[data-nav-id="home"]').click();
    await expect(page.locator('.dsh-invest-home-root')).toBeVisible({ timeout: 20_000 });

    for (const [id, label] of Object.entries(NAV_LABELS)) {
      await expect(page.locator(`.dsh-invest-nav-item[data-nav-id="${id}"]`)).toHaveAttribute('aria-label', label);
    }

    // 国内用户的默认配色：红涨绿跌。客户端把偏好写到根元素上，可观察。
    await expect.poll(
      () => page.evaluate(() => document.documentElement.getAttribute('data-dsh-invest-color-scheme')),
      { timeout: 20_000 },
    ).toBe('cn');
    const up = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--dsh-invest-up').trim());
    expect(up.toLowerCase()).toBe('#f6465d');

    // 行情 → A 股：中文分类与「大盘」分区都在。
    await openMarket(page);
    const aShare = await openMarketTab(page, 'a-share');
    await expect(aShare).toContainText(/大盘|Major/);
    await expect(aShare.locator('section[data-section="indices"]')).toHaveCount(1);
    await expect(aShare).toContainText(/A 股|A-share/i);
    await page.screenshot({ path: testInfo.outputPath('domestic-market.png'), fullPage: true });

    // 自选：加一只 A 股，拿到真实报价；点开详情，确认右侧详情真的画出价格。
    await openWatchlist(page);
    await resetWatchlist(page);
    await addSymbol(page, 'tencent:600519', /600519|贵州茅台/);
    const row = rowOf(page, /600519|贵州茅台/);
    await expect(row).toContainText(/[\d,]+\.\d{2}/, { timeout: 30_000 });

    await clickRow(page, /600519|贵州茅台/);
    const pane = page.getByTestId('watchlist-detail-pane').last();
    await expect(pane).toBeVisible({ timeout: 20_000 });
    await expect(pane).toContainText(/[\d,]+\.\d{2}/, { timeout: 30_000 });

    await page.screenshot({ path: testInfo.outputPath('domestic-watchlist.png'), fullPage: true });
  });
});
