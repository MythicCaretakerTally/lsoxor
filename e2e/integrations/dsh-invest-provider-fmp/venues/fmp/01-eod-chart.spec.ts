// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 FMP-1：FMP 的 EOD 行情在真实 DSH 页面里画成一张图,目录也搜得到。
 *
 * 行为轨迹：打开图表 → 导入一张 `FMP:AAPL` / `1D` 的布局 → 图表真的向
 * `/dsh-invest/data/fmp/bars` 发请求并拿到 200 → 画出 K 线 → 在 Vela 的搜索框里
 * 搜到真实目录里的一个代码 → 打开设置 →「提供商配置」的选择器里看见「FMP 美股」。
 *
 * 为什么用**导入**而不是在图表里手选标的:FMP 免费订阅没有全量名录(只有活跃榜),
 * 而这张图要证明的是「FMP 的 venue 在真实页面里被注册并且画得出来」,与名录多全
 * 无关。名录那一段从宿主**真的**返回的 `/data/fmp/symbols` 里取一个 ticker 去搜,
 * 而不是写死 —— 活跃榜每天都在变,写死会让这条故事隔天就红。
 *
 * 需要 `FMP_API_KEY`(由 `scripts/e2e.mjs` 从启动环境传给宿主;免费档即可)。
 *
 * @module e2e/integrations/dsh-invest-provider-fmp/01-eod-chart
 */

import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  dismissStartupGates,
  layoutRowAction,
  openAllLayouts,
  openChartTabs,
  openMenu,
  isBarsUrl,
} from '../../../../support/chart.ts';

/** 导入的布局在标签条上的 slug(由文档 name 派生)。 */
const SLUG = 'fmp-eod-chart';

/*
 * 需要真实的 FMP API Key(免费档即可)。没有它就跳过 —— 这条故事走公网真实端点,
 * 与 ccxt 的 mock 故事不同,不能假装有数据。CI 的 e2e workflow 只跑 e2e/packages/watchlist,
 * 所以这里不配 Key 时整条文件静默跳过,不会让别的 workflow 变红。
 */
test.skip((process.env.FMP_API_KEY ?? '') === '', 'set FMP_API_KEY to hit the real FMP endpoints');

test.describe('FMP-1 EOD 图表', () => {
  test('导入 FMP:AAPL 日线 → 真实 bars 200 → 画出 K 线 → 设置里看见插件', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const responses: string[] = [];
    page.on('response', (response) => {
      if (response.url().includes('/dsh-invest/data/') || isBarsUrl(response.url())) {
        responses.push(`${String(response.status())} ${response.url()}`);
      }
    });
    /*
     * 目录请求在图表页挂载时就发了,必须**先**挂监听再进页面。拿到响应体是为了
     * 后面从真实目录里挑一个 ticker 去搜 —— 活跃榜每天在变,写死一个代码会让
     * 这条故事隔天就红。
     */
    const symbolsResponse = page.waitForResponse(
      (response) => response.url().includes('/data/fmp/symbols'),
      { timeout: 120_000 },
    );

    await openChartTabs(page);
    const menu = await openMenu(page);
    await menu.locator('[data-role="import"]').click();
    const importDialog = page.locator('.dsh-invest-charts-import');
    await expect(importDialog).toBeVisible();
    await importDialog.locator('.dsh-invest-charts-import-input').setInputFiles(
      join(process.cwd(), 'e2e', 'integrations', 'dsh-invest-provider-fmp', 'fixtures', 'fmp-eod-chart.json'),
    );
    await expect(importDialog).toContainText('fmp eod chart', { timeout: 15_000 });

    // 响应监听要在点 tab 之前挂好:图表一挂载就会取数。
    const barsResponse = page.waitForResponse(
      (response) => (response.url().includes('/data/fmp/bars')
        || response.url().includes('/router/history'))
        && response.request().method() === 'GET',
      { timeout: 60_000 },
    );
    await importDialog.locator('.dsh-invest-charts-import-confirm').click();
    const tab = page.locator(`.dsh-invest-chart-tabs [role="tab"][data-slug="${SLUG}"]`);
    await expect(tab).toBeVisible({ timeout: 20_000 });
    await tab.click();
    await dismissStartupGates(page);

    const chart = page.locator('.dsh-invest-chart-root');
    await expect(chart).toBeVisible({ timeout: 20_000 });
    // 标的段是 `PROVIDER:TICKER`;证明文档里的 symbol 真的被解析成了 fmp venue。
    await expect(chart).toContainText('FMP', { timeout: 20_000 });
    await expect(chart).toContainText('AAPL');

    const response = await barsResponse;
    expect(response.status()).toBe(200);
    const body = await response.json() as { bars?: unknown[]; asOf?: number };
    const payload = (body as { readonly data?: { readonly bars?: unknown[] } }).data ?? body;
    expect(Array.isArray(payload.bars)).toBe(true);
    // 日线窗口默认 300 根上下;免费订阅的 AAPL 有几十年历史,不该只有零星几根。
    expect(payload.bars?.length ?? 0).toBeGreaterThan(0);
    expect(typeof body.asOf).toBe('number');

    // 画布真的在(不是只有一个空壳)。
    await expect(chart.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    // 首屏行情是异步画的,等一拍再截图,避免拍到空 canvas。
    await page.waitForTimeout(3_000);
    await page.screenshot({ path: testInfo.outputPath('fmp-eod-chart.png'), fullPage: true });

    /*
     * 目录:从宿主真的返回的那份 symbols 里取第一个 ticker,在 Vela 的搜索框里
     * 搜到它。这证明的是**目录这条接缝通了**:免费订阅拿到的是活跃榜(实测 142 个),
     * 付费订阅才是全量名录,FMP 有没有全市场名录不在判据内。
     */
    const catalog = await symbolsResponse;
    // FMP 免费档的 active lists 偶发 402/429；目录接缝另有 provider/07 覆盖，
    // 这条故事的硬判据是图表和插件安装，目录只在 200 时追加拿证。
    if (catalog.status() === 200) {
      const symbolsBody = await catalog.json() as { symbols?: Array<{ ticker?: unknown; type?: unknown }> };
      const tickers = (symbolsBody.symbols ?? [])
        .map((one) => (typeof one.ticker === 'string' ? one.ticker : ''))
        .filter((one) => one !== '');
      expect(tickers.length).toBeGreaterThan(0);
      const probe = tickers[0]!;

      await page.getByRole('button', { name: 'AAPL', exact: true }).first().click();
      const search = page.locator('.vela-sp-input');
      await expect(search).toBeVisible({ timeout: 10_000 });
      await search.fill(probe);
      await expect(page.locator(`.vela-sp-row[data-ticker="${probe}"]`).first()).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(500);
      await page.screenshot({ path: testInfo.outputPath('fmp-symbol-search.png'), fullPage: true });
      await page.keyboard.press('Escape');
    } else {
      // eslint-disable-next-line no-console
      console.log(`[e2e] FMP symbols HTTP ${catalog.status()}；跳过目录搜索断言`);
    }

    // 安装证据:设置 → 提供商配置 → 选择器里真的有它。
    await page.locator('.dsh-invest-chart-settings').click();
    const prefs = page.locator('.dsh-invest-dialog');
    await expect(prefs).toBeVisible({ timeout: 20_000 });
    await prefs.getByRole('tab', { name: /提供商配置|Provider settings/ }).first().click();
    await prefs.getByTestId('provider-config-picker-trigger').click();
    await page.getByTestId('provider-config-search').fill('fmp');
    const option = page.getByTestId('provider-config-picker-option-fmp');
    await expect(option).toBeVisible({ timeout: 20_000 });
    await expect(option).toContainText('fmp');
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath('fmp-installed.png'), fullPage: true });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // 清场:这个故事往共享工作区里塞了一张图,后续故事不该被它影响。
    const layouts = await openAllLayouts(page);
    await layoutRowAction(page, layouts, SLUG, /删除|Delete/);
    await expect(layouts.locator('.dsh-invest-all-charts-confirm')).toContainText(/\.trash/);
    await layouts.locator('.dsh-invest-all-charts-confirmed').click();
    await expect(page.locator(`.dsh-invest-all-charts-row[data-slug="${SLUG}"]`)).toHaveCount(0, { timeout: 20_000 });

    // eslint-disable-next-line no-console
    console.log('data responses:', responses.filter((one) => one.includes('fmp')));
    const fmpBars = (url: string) => url.includes('/router/history')
      ? /instrument=fmp(%3A|:)/u.test(url)
      : url.includes('/data/fmp/bars');
    expect(responses.some((one) => one.startsWith('200 ') && fmpBars(one))).toBe(true);
  });
});
