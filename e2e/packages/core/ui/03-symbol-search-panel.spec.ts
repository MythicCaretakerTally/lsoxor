/**
 * 用户故事：首页搜索的结果行带价格与迷你走势。
 *
 * 轨迹：首页「发现」→ 头部搜索 → 输 `600000` → 等目录里出现 A 股 → 结果行显示
 * 价格与分时线（右栏的交易所行同一条）。走的是自选走势列同一条数据链：
 * `/watchlist/quotes` → 宿主的 `bar-quotes`（1 分钟线，读不到退小时线；沪深只留
 * 最后一个交易日），渲染用同一套画法（首尾价定涨跌、关面积层）。
 *
 * 断言只看形状：价格列不再是占位符、至少一行 spark 拿到了 SVG data URI。不绑定
 * 某一刻的价格。需要公网（新浪 A 股目录与分时）。
 */
import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { openDiscover } from '../../../support/home.ts';
import { shot } from '../../../support/shot.ts';

test('首页搜索行的价格与迷你走势', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const root = await openDiscover(page);

  // 等目录索引里出现任意一条 A 股（sina 的 sh600000 是最早落库的那批）。
  const venue = await page.evaluate(async () => {
    try {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const response = await fetch('/dsh-invest/catalog/search?q=600000&limit=5');
        if (response.ok) {
          const body = await response.json();
          if (Array.isArray(body?.rows) && body.rows.length > 0) return String(body.rows[0].venue ?? '');
        }
        await new Promise((resolve) => { setTimeout(resolve, 1_000); });
      }
      return '';
    } catch {
      return '';
    }
  });
  testInfo.annotations.push({ type: 'catalog-venue', description: venue });
  expect(venue).not.toBe('');

  await root.getByRole('button', { name: /^搜索$|^Search$/ }).click();
  const dialog = page.locator('.dsh-invest-watchlist-adddialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await dialog.getByTestId('batch-input').fill('600000');

  const rows = dialog.locator('.dsh-invest-watchlist-add-row');
  await expect(rows.first()).toBeVisible({ timeout: 60_000 });

  // 价格：不再是占位符。
  await expect.poll(async () => {
    const texts = await dialog.locator('.dsh-invest-watchlist-add-price strong').allTextContents();
    return texts.filter((text) => /\d/.test(text)).length;
  }, { timeout: 60_000 }).toBeGreaterThan(0);

  // 走势：至少一行拿到了 SVG data URI 背景（没有分时的行是 none）。
  await expect.poll(async () => dialog.locator('.dsh-invest-watchlist-add-spark').evaluateAll((nodes) =>
    nodes.filter((node) => (getComputedStyle(node).backgroundImage ?? '').includes('data:image/svg+xml')).length,
  ), { timeout: 60_000 }).toBeGreaterThan(0);

  const rowShot = await dialog.screenshot();
  await writeFile(testInfo.outputPath('symbol-search-row.png'), rowShot);
  await testInfo.attach('symbol-search-row', { body: rowShot, contentType: 'image/png' });
  await shot(page, testInfo, 'symbol-search-page');
});
