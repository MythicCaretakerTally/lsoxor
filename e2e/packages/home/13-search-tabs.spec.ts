// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：宽屏 symbol search 的市场分类按标的地区拆开。
 *
 * 分类里不再有「港美股」这种跨市场席，也没有「股票」这种兜底席：
 * 港股 tab 下推的源子集只含港股源（长桥这类同时有美股行的源按标的地区筛），
 * A 股源（`tencent`）不在里面。
 */
import { expect, test } from '@playwright/test';
import { openDiscover } from '../../support/home.ts';
import { shot } from '../../support/shot.ts';

test('US-14 symbol search 的市场分类：港股/美股各一席，没有港美股与股票兜底', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const root = await openDiscover(page);

  await root.getByRole('button', { name: /^搜索$|^Search$/ }).click();
  const dialog = page.locator('.dsh-invest-watchlist-adddialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });

  const tabs = dialog.locator('.dsh-invest-watchlist-add-tab');
  const cnTab = tabs.filter({ hasText: /^A股$|^A-shares$/ });
  const hkTab = tabs.filter({ hasText: /^港股$|^HK stocks$/ });
  const usTab = tabs.filter({ hasText: /^美股$|^US stocks$/ });
  const commoditiesTab = tabs.filter({ hasText: /^大宗商品$|^Commodities$/ });
  await expect(cnTab).toHaveCount(1, { timeout: 30_000 });
  await expect(hkTab).toHaveCount(1);
  await expect(usTab).toHaveCount(1);
  await expect(commoditiesTab).toHaveCount(1);
  await expect(tabs.filter({ hasText: /^港美股$|^HK\/US stocks$/ })).toHaveCount(0);
  await expect(tabs.filter({ hasText: /^股票$|^Stocks$/ })).toHaveCount(0);
  await shot(page, testInfo, 'search-tabs-split');

  const scoped = page.waitForRequest((request) => request.url().includes('/dsh-invest/catalog/search')
    && request.url().includes('venues='), { timeout: 30_000 });
  await hkTab.click();
  const venues = (new URL((await scoped).url()).searchParams.get('venues') ?? '').split(',');
  // 港股源在，A 股源（同插件的另一个 venue）不在：分类是下推到源子集的，不只是已加载行的过滤。
  expect(venues).toContain('tencent.hk');
  expect(venues).not.toContain('tencent');
  expect(venues).not.toContain('tdx');
  await shot(page, testInfo, 'search-tabs-hk');

  // 新浪期货一个源里既有股指/国债也有商品：分类按行拆，两边都下推它。
  const commodityScoped = page.waitForRequest((request) => request.url().includes('/dsh-invest/catalog/search')
    && request.url().includes('venues='), { timeout: 30_000 });
  await commoditiesTab.click();
  const commodityVenues = (new URL((await commodityScoped).url()).searchParams.get('venues') ?? '').split(',');
  expect(commodityVenues).toContain('sina.futures');
  await shot(page, testInfo, 'search-tabs-commodities');
});

test('US-15 默认列表按市值降级链：A 股首屏按总市值从大到小', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const root = await openDiscover(page);

  await root.getByRole('button', { name: /^搜索$|^Search$/ }).click();
  const dialog = page.locator('.dsh-invest-watchlist-adddialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });

  // 目录索引按需预热；等到腾讯 A 股目录真的带上市值（真实上游，不 mock）。
  await expect.poll(async () => page.evaluate(async () => {
    const response = await fetch('/dsh-invest/catalog/search?q=&limit=30&venues=tencent&market=stock');
    if (!response.ok) return 0;
    const body = await response.json() as { rows?: Array<Record<string, unknown>> };
    return (body.rows ?? []).filter((row) => typeof row.marketCap === 'number').length;
  }), { timeout: 120_000 }).toBeGreaterThan(10);

  const rows = await page.evaluate(async () => {
    const response = await fetch('/dsh-invest/catalog/search?q=&limit=30&venues=tencent&market=stock');
    const body = await response.json() as { rows?: Array<Record<string, unknown>> };
    return (body.rows ?? []).map((row) => ({
      ticker: String(row['ticker'] ?? ''),
      name: String(row['name'] ?? ''),
      marketCap: typeof row['marketCap'] === 'number' ? row['marketCap'] : null,
    }));
  });
  expect(rows.length).toBeGreaterThan(10);
  // 有市值的行在前且严格不增；缺市值的只允许垫在后面。
  const caps = rows.map((row) => row.marketCap);
  const firstNull = caps.findIndex((cap) => cap === null);
  const ranked = firstNull === -1 ? caps : caps.slice(0, firstNull);
  expect(firstNull === -1 || caps.slice(firstNull).every((cap) => cap === null)).toBe(true);
  for (let index = 1; index < ranked.length; index += 1) {
    expect(ranked[index - 1]!).toBeGreaterThanOrEqual(ranked[index]!);
  }
  // ST 不占开头（市值排序本身已把它们压下去，这里再钉一次人之常情）。
  expect(rows[0]!.name).not.toMatch(/^(?:\*?ST|PT|退)/u);

  // 面板的 A 股 tab 用同一份目录：首行必须就是市值最高的那只。
  const tabs = dialog.locator('.dsh-invest-watchlist-add-tab');
  const cnTab = tabs.filter({ hasText: /^A股$|^A-shares$/ });
  await cnTab.click();
  const firstName = dialog.locator('.dsh-invest-watchlist-add-row .dsh-invest-watchlist-add-name strong').first();
  await expect.poll(async () => firstName.textContent().catch(() => '')).not.toBe('');
  expect(rows.slice(0, 3).map((row) => row.name)).toContain(await firstName.textContent());
  await shot(page, testInfo, 'search-market-cap-order');
});
