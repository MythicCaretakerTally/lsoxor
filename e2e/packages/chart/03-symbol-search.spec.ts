// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：在图表里用 Symbol Search 选一只腾讯 A 股，图要跟着换。
 *
 * 行为轨迹：打开图表 → 点 Symbol Search → 切到 Stocks 页签 → 搜 600519 →
 * 点「贵州茅台」→ 图表顶部标的变成它，并且真的向 `/data/tencent/bars` 发过请求
 * 拿到 200。每一步都留一张截图，失败时能直接看出卡在哪一步。
 *
 * 这条故事回答单元测试回答不了的问题：**目录里点得中，不等于图切得过去** ——
 * 前者只证明索引里那一行在，后者要证明 symbol 字符串、provider 解析、取数、渲染
 * 这四段任意一段都没断。
 *
 * @module e2e/packages/chart/symbol-search
 */

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openChartTabs, isBarsUrl } from '../../support/chart.ts';

/** 工作区里所有 chart.json 的 `symbol`（调试持久化用）。 */
async function chartSymbols(): Promise<string[]> {
  const root = process.env.DSH_E2E_WORKSPACE;
  if (root === undefined || root === '') return [];
  const dir = join(root, '.dsh', 'invest', 'charts');
  const slugs = (await readdir(dir, { withFileTypes: true })).filter((one) => one.isDirectory()).map((one) => one.name);
  const out: string[] = [];
  for (const slug of slugs) {
    try {
      const doc = JSON.parse(await readFile(join(dir, slug, 'chart.json'), 'utf8')) as { symbol?: string };
      out.push(`${slug}:${doc.symbol ?? '?'}`);
    } catch {
      out.push(`${slug}:unreadable`);
    }
  }
  return out;
}

/** 图表里当前标的的文本（Vela 顶栏的 ticker 按钮）。 */
test.describe('US 图表 Symbol Search', () => {
  test('选腾讯 A 股后图表切到它并画出 K 线', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    page.on('console', (message) => {
      const text = message.text();
      if (/vela|symbol|tencent/i.test(text)) console.log(`[page] ${text}`);
    });
    const requests: string[] = [];
    const responses: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/dsh-invest/data/') || isBarsUrl(request.url())) requests.push(request.url());
    });
    page.on('response', (response) => {
      if (response.url().includes('/dsh-invest/data/') || isBarsUrl(response.url())) responses.push(`${String(response.status())} ${response.url()}`);
    });

    await openChartTabs(page);
    // 索引是页面加载后才建的（腾讯目录 28 页），给它一点时间再开搜索。
    await page.waitForTimeout(3_000);
    await page.screenshot({ path: testInfo.outputPath('01-before.png'), fullPage: true });

    // 顶栏的标的就是搜索入口（Vela 的 symbol 控件，点它开 picker）。
    const symbolButton = page.getByRole('button', { name: 'BTCUSDT', exact: true }).first();
    await expect(symbolButton).toBeVisible({ timeout: 20_000 });
    await symbolButton.click();
    const input = page.locator('.vela-sp-input');
    await expect(input).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: testInfo.outputPath('02-dialog.png'), fullPage: true });

    // Stocks 页签（Vela 的页签文本是英文）。
    const stocks = page.locator('.vela-sp-tab', { hasText: /^Stocks$/ });
    if (await stocks.count()) await stocks.first().click();
    // 索引是页面加载后异步建的；先等宿主那条目录请求落地，再筛。
    await page.waitForTimeout(30_000);
    await page.screenshot({ path: testInfo.outputPath('03-stocks-tab.png'), fullPage: true });
    await input.fill('600519');
    const row = page.locator('.vela-sp-row[data-ticker="600519"]').first();
    // 目录有 5576 只、经代理 8~25s，给足时间；这条断言本身就是「目录真的到了」。
    await expect(row).toBeVisible({ timeout: 120_000 });
    await page.screenshot({ path: testInfo.outputPath('03-rows.png'), fullPage: true });

    await row.click();
    await page.waitForTimeout(6_000);
    await page.screenshot({ path: testInfo.outputPath('04-after.png'), fullPage: true });

    // eslint-disable-next-line no-console
    console.log('data requests:', requests);
    // eslint-disable-next-line no-console
    console.log('data responses:', responses);
    // 顶栏的标的真的换了。
    await expect(page.getByRole('button', { name: '600519', exact: true }).first()).toBeVisible({ timeout: 20_000 });
    // 取数真的发生过，而且成功。
    const tencentBars = (url: string) => url.includes('/router/history')
      ? /venue=tencent\b/u.test(url) && /ticker=600519\b/u.test(url)
      : url.includes('/data/tencent/bars');
    expect(responses.some((one) => one.startsWith('200 ') && tencentBars(one))).toBe(true);
    expect(requests.some((one) => one.includes('ticker=600519'))).toBe(true);

    // 落盘了吗：chart.json 的 symbol 必须是新的（刷新能否恢复就看这里）。
    let persisted: string[] = [];
    for (let attempt = 0; attempt < 20; attempt += 1) {
      persisted = await chartSymbols();
      if (persisted.some((one) => one.includes('600519'))) break;
      await page.waitForTimeout(1_000);
    }
    // eslint-disable-next-line no-console
    console.log('chart.json symbols:', persisted);
    expect(persisted.some((one) => one.includes('600519'))).toBe(true);

    /*
     * 第二段：刷新（文档已存在、workspace 已落盘）之后再切一只。
     * 桌面上用户看到的图往往是从 chart.json 恢复的，而不是刚建的空图 ——
     * 「恢复出来的图切不动」只能在这一段里暴露。
     */
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openChartTabs(page);
    await page.waitForTimeout(8_000);
    await page.screenshot({ path: testInfo.outputPath('05-after-reload.png'), fullPage: true });
    await expect(page.getByRole('button', { name: '600519', exact: true }).first()).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: '600519', exact: true }).first().click();
    const input2 = page.locator('.vela-sp-input');
    await expect(input2).toBeVisible({ timeout: 10_000 });
    await input2.fill('600036');
    const row2 = page.locator('.vela-sp-row[data-ticker="600036"]').first();
    await expect(row2).toBeVisible({ timeout: 60_000 });
    await row2.click();
    await page.waitForTimeout(6_000);
    await page.screenshot({ path: testInfo.outputPath('06-switch-after-reload.png'), fullPage: true });
    await expect(page.getByRole('button', { name: '600036', exact: true }).first()).toBeVisible({ timeout: 30_000 });
    expect(responses.some((one) => one.startsWith('200 ') && one.includes('ticker=600036'))).toBe(true);
  });
});
