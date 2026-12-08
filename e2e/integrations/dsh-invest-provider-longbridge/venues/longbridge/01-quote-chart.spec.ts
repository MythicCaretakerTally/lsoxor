/**
 * 用户故事 LB-1：长桥港股/美股日线在真实 DSH 页面里画成一张图，设置里看得见插件源。
 *
 * 行为轨迹：打开图表 → 导入 `LONGBRIDGE:700.HK` / `D` 的布局 → 图表真的向
 * `/dsh-invest/data/longbridge/bars` 发请求并拿到 200 → 画出 K 线 → 打开设置 →
 *「提供商配置」的选择器里看见长桥。第二条用 `AAPL.US` 证明美股同一套
 * venue 也能取。
 *
 * 需要 OpenAPI 凭据（`LONGBRIDGE_OAUTH_TOKEN` + `LONGBRIDGE_CLIENT_ID`，或 Legacy
 * 三项），由 `scripts/e2e.mjs` 从启动环境传给宿主；不写进 profile/设置文件。
 *
 * @module e2e/integrations/dsh-invest-provider-longbridge/01-quote-chart
 */

import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  dismissStartupGates,
  layoutRowAction,
  openAllLayouts,
  openChartTabs,
  openMenu,
  isBarsUrl,
} from '../../../../support/chart.ts';

interface Story {
  readonly fixture: string;
  readonly slug: string;
  readonly name: string;
  readonly providerTicker: string;
  readonly ticker: string;
  readonly screenshot: string;
}

const HK: Story = {
  fixture: 'longbridge-hk-daily.json',
  slug: 'longbridge-hk-daily',
  name: 'longbridge hk daily',
  providerTicker: 'LONGBRIDGE',
  ticker: '700.HK',
  screenshot: 'longbridge-hk-daily.png',
};

const US: Story = {
  fixture: 'longbridge-us-daily.json',
  slug: 'longbridge-us-daily',
  name: 'longbridge us daily',
  providerTicker: 'LONGBRIDGE',
  ticker: 'AAPL.US',
  screenshot: 'longbridge-us-daily.png',
};

/**
 * 导入一张布局、等真实 bars 200、断言画布。
 * @param page - Playwright 页面。
 * @param testInfo - 截图输出目录。
 * @param story - 这张图要证明的标的。
 */
async function importAndDraw(page: Page, testInfo: TestInfo, story: Story): Promise<void> {
  const responses: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/dsh-invest/data/') || isBarsUrl(response.url())) {
      responses.push(`${String(response.status())} ${response.url()}`);
    }
  });

  await openChartTabs(page);
  const menu = await openMenu(page);
  await menu.locator('[data-role="import"]').click();
  const importDialog = page.locator('.dsh-invest-charts-import');
  await expect(importDialog).toBeVisible();
  await importDialog.locator('.dsh-invest-charts-import-input').setInputFiles(
    join(process.cwd(), 'e2e', 'integrations', 'dsh-invest-provider-longbridge', 'fixtures', story.fixture),
  );
  await expect(importDialog).toContainText(story.name, { timeout: 15_000 });

  // 响应监听要在点 tab 之前挂好:图表一挂载就会取数。
  const barsResponse = page.waitForResponse(
    (response) => (response.url().includes('/data/longbridge/bars')
      || response.url().includes('/router/history'))
      && response.request().method() === 'GET',
    { timeout: 60_000 },
  );
  await importDialog.locator('.dsh-invest-charts-import-confirm').click();
  const tab = page.locator(`.dsh-invest-chart-tabs [role="tab"][data-slug="${story.slug}"]`);
  await expect(tab).toBeVisible({ timeout: 20_000 });
  await tab.click();
  await dismissStartupGates(page);

  const chart = page.locator('.dsh-invest-chart-root');
  await expect(chart).toBeVisible({ timeout: 20_000 });
  // 标的段是 `PROVIDER:TICKER`;证明文档里的 symbol 真的被解析成了 longbridge venue。
  await expect(chart).toContainText(story.providerTicker, { timeout: 20_000 });
  await expect(chart).toContainText(story.ticker);

  const response = await barsResponse;
  expect(response.status()).toBe(200);
  const body = await response.json() as { bars?: unknown[]; asOf?: number };
    const payload = (body as { readonly data?: { readonly bars?: unknown[] } }).data ?? body;
  expect(Array.isArray(payload.bars)).toBe(true);
  // 日线窗口默认 300 根上下;长桥对 700.HK / AAPL.US 都有几十年的历史。
  expect(payload.bars?.length ?? 0).toBeGreaterThan(30);
  expect(typeof body.asOf).toBe('number');

  // 画布真的在(不是只有一个空壳)。
  await expect(chart.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
  // 首屏行情是异步画的,等一拍再截图,避免拍到空 canvas。
  await page.waitForTimeout(3_000);
  await page.screenshot({ path: testInfo.outputPath(story.screenshot), fullPage: true });

  // eslint-disable-next-line no-console
  console.log('data responses:', responses.filter((one) => one.includes('longbridge')));
  const lbBars = (url: string) => url.includes('/router/history')
    ? /instrument=longbridge(%3A|:)/u.test(url)
    : url.includes('/data/longbridge/bars');
  expect(responses.some((one) => one.startsWith('200 ') && lbBars(one))).toBe(true);
}

/** 清场:这个故事往共享工作区里塞了一张图,后续故事不该被它影响。 */
async function removeLayout(page: Page, slug: string): Promise<void> {
  const layouts = await openAllLayouts(page);
  await layoutRowAction(page, layouts, slug, /删除|Delete/);
  await expect(layouts.locator('.dsh-invest-all-charts-confirm')).toContainText(/\.trash/);
  await layouts.locator('.dsh-invest-all-charts-confirmed').click();
  await expect(page.locator(`.dsh-invest-all-charts-row[data-slug="${slug}"]`)).toHaveCount(0, { timeout: 20_000 });
}

/** 设置 → 提供商配置 → 选择器里看见长桥。 */
async function expectInstalled(page: Page, testInfo: TestInfo): Promise<void> {
  await page.locator('.dsh-invest-chart-settings').click();
  const prefs = page.locator('.dsh-invest-dialog');
  await expect(prefs).toBeVisible({ timeout: 20_000 });
  await prefs.getByRole('tab', { name: /提供商配置|Provider settings/i }).first().click();
  await prefs.getByTestId('provider-config-picker-trigger').click();
  await page.getByTestId('provider-config-search').fill('longbridge');
  const option = page.getByTestId('provider-config-picker-option-longbridge');
  await expect(option).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath('longbridge-installed.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

const HAS_CREDENTIALS = (process.env.LONGBRIDGE_OAUTH_TOKEN ?? '') !== ''
  || (process.env.LONGBRIDGE_ACCESS_TOKEN ?? '') !== '';

test.describe('LB-1 长桥行情', () => {
  test.skip(!HAS_CREDENTIALS, '没有长桥凭据：设置 LONGBRIDGE_OAUTH_TOKEN 或 LONGBRIDGE_ACCESS_TOKEN 再跑');
  test('港股 700.HK 日线 → 真实 bars 200 → 画出 K 线 → 设置里看见插件', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await importAndDraw(page, testInfo, HK);
    await expectInstalled(page, testInfo);
    await removeLayout(page, HK.slug);
  });

  test('美股 AAPL.US 日线走同一个 venue', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await importAndDraw(page, testInfo, US);
    await removeLayout(page, US.slug);
  });
});
