// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：每个场景的第二源能被选中，并在真实页面里出数。
 *
 * 做法：排除其余候选、钉住第二源、刷新页面，再打开对应的榜单/卡片。
 *
 * ⚠️ 已知限制：在隔离 e2e 里首页的**控制 dataset 没到达页面**（榜单目录与布局都
 * 停在默认值，`selection.sqlite` 里没有 `home:ranking:*` 样本），所以榜单面板回落到
 * 条目自己的主源。这条故事因此只能证明「面板出数 + pin/exclude 生效（/scenes）」，
 * 不能证明页面用的是第二源；`market:breadth` 那条不受影响，换源验证看它。
 */

import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { appUrl } from '../../support/env.ts';
import { openHome, openRanking } from '../../support/home.ts';
import { openMarket, openMarketTab } from '../../support/market.ts';

interface SceneCase {
  /** 场景 id。 */
  readonly scene: string;
  /** 钉住的第二源。 */
  readonly source: string;
  /** 首页二级类目名。 */
  readonly category: RegExp;
  /** 类目内榜单 chip；只有一个榜的类目没有 chip。 */
  readonly chip?: RegExp;
  /** 截图文件名（ASCII）。 */
  readonly slug: string;
}

const HOME_CASES: readonly SceneCase[] = [
  { scene: 'home:ranking:eastmoney.a-share-gainers', source: 'sina:a-share-movers', category: /^(A股|A-shares)$/, chip: /^(涨幅|Gainers)$/, slug: 'a-share-gainers-sina' },
  { scene: 'home:ranking:dsh-invest-home.ths-hot', source: 'eastmoney:hot-rank', category: /^(A股|A-shares)$/, chip: /^(人气|Popular)$/, slug: 'a-share-popular-eastmoney' },
  { scene: 'home:ranking:eastmoney.a-share-losers', source: 'sina:a-share-losers', category: /^(A股|A-shares)$/, chip: /^(跌幅|Losers)$/, slug: 'a-share-losers-sina' },
  { scene: 'home:ranking:eastmoney.a-share-main-inflow', source: 'sina:a-share-inflow', category: /^(A股|A-shares)$/, chip: /^(主力净流入|Main inflow)$/, slug: 'a-share-inflow-sina' },
  { scene: 'home:ranking:eastmoney.a-share-net-outflow', source: 'sina:a-share-outflow', category: /^(A股|A-shares)$/, chip: /^(主力净流出|Net outflow)$/, slug: 'a-share-outflow-sina' },
  { scene: 'home:ranking:eastmoney.a-share-limit-up', source: 'ths:limit-up', category: /^(A股|A-shares)$/, chip: /^(涨停|Limit up)$/, slug: 'a-share-limit-up-ths' },
  { scene: 'home:ranking:eastmoney.a-share-lhb', source: 'tushare:top-list', category: /^(A股|A-shares)$/, chip: /^(龙虎榜|Billboard)$/, slug: 'a-share-lhb-tushare' },

  { scene: 'home:ranking:eastmoney.sector-gainers', source: 'sina:sector-boards', category: /^(板块|Sectors)$/, chip: /^(涨幅|Gainers)$/, slug: 'sector-gainers-sina' },
  { scene: 'home:ranking:eastmoney.sector-industry', source: 'sina:sector-boards', category: /^(板块|Sectors)$/, chip: /^(行业热点|Industry)$/, slug: 'sector-industry-sina' },
  { scene: 'home:ranking:eastmoney.sector-concept', source: 'sina:concept-boards', category: /^(板块|Sectors)$/, chip: /^(概念热点|Concepts)$/, slug: 'sector-concept-sina' },

  { scene: 'home:ranking:eastmoney.hk-gainers', source: 'sina:hk-gainers', category: /^(港股|Hong Kong)$/, chip: /^(涨幅|Gainers)$/, slug: 'hk-gainers-sina' },
  { scene: 'home:ranking:eastmoney.hk-losers', source: 'sina:hk-losers', category: /^(港股|Hong Kong)$/, chip: /^(跌幅|Losers)$/, slug: 'hk-losers-sina' },

  { scene: 'home:ranking:dsh-invest-home.futures-cffex', source: 'sina:futures-movers', category: /^(期货|Futures)$/, chip: /^(中金所|CFFEX)$/, slug: 'futures-cffex-sina' },
  { scene: 'home:ranking:dsh-invest-home.futures-shfe', source: 'sina:futures-movers', category: /^(期货|Futures)$/, chip: /^(上期所|SHFE)$/, slug: 'futures-shfe-sina' },
  { scene: 'home:ranking:dsh-invest-home.futures-czce', source: 'sina:futures-movers', category: /^(期货|Futures)$/, chip: /^(郑商所|CZCE)$/, slug: 'futures-czce-sina' },
  { scene: 'home:ranking:dsh-invest-home.futures-ine', source: 'sina:futures-movers', category: /^(期货|Futures)$/, chip: /^(能源中心|INE)$/, slug: 'futures-ine-sina' },

  { scene: 'home:ranking:eastmoney.etf-amount', source: 'sina:etf-quotes', category: /^(ETF|ETFs)$/, chip: /^(成交额|Turnover)$/, slug: 'etf-amount-sina' },
  { scene: 'home:ranking:eastmoney.etf-gainers', source: 'sina:etf-quotes', category: /^(ETF|ETFs)$/, chip: /^(涨幅|Gainers)$/, slug: 'etf-gainers-sina' },
  { scene: 'home:ranking:eastmoney.etf-losers', source: 'sina:etf-quotes', category: /^(ETF|ETFs)$/, chip: /^(跌幅|Losers)$/, slug: 'etf-losers-sina' },

  { scene: 'home:ranking:sina.convertible-gainers', source: 'eastmoney:convertible-quotes', category: /^(可转债|Convertibles)$/, chip: /^(涨幅|Gainers)$/, slug: 'convertible-gainers-eastmoney' },
  { scene: 'home:ranking:sina.convertible-amount', source: 'eastmoney:convertible-quotes', category: /^(可转债|Convertibles)$/, chip: /^(成交额|Turnover)$/, slug: 'convertible-amount-eastmoney' },
  { scene: 'home:ranking:sina.convertible-losers', source: 'eastmoney:convertible-quotes', category: /^(可转债|Convertibles)$/, chip: /^(跌幅|Losers)$/, slug: 'convertible-losers-eastmoney' },

  { scene: 'home:ranking:eastmoney.us-gainers', source: 'fmp:movers', category: /^(美股|US)$/, chip: /^(涨幅|Gainers)$/, slug: 'us-gainers-fmp' },
  { scene: 'home:ranking:eastmoney.us-losers', source: 'fmp:movers', category: /^(美股|US)$/, chip: /^(跌幅|Losers)$/, slug: 'us-losers-fmp' },

  { scene: 'home:ranking:eastmoney.index-quotes', source: 'tencent:index-quotes', category: /^(指数|Indices)$/, slug: 'index-tencent' },
  { scene: 'home:ranking:dsh-invest-home.crypto-volume', source: 'binance:top-tickers', category: /^(加密|Crypto)$/, chip: /^(成交额|Turnover)$/, slug: 'crypto-volume-binance' },
  { scene: 'home:ranking:dsh-invest-home.crypto-gainers', source: 'binance:top-tickers', category: /^(加密|Crypto)$/, chip: /^(涨幅|Gainers)$/, slug: 'crypto-gainers-binance' },
  { scene: 'home:ranking:sina.metals', source: 'infoway:metals', category: /^(黄金商品|Commodities)$/, slug: 'metals-infoway' },
  { scene: 'home:ranking:sina.world-indices', source: 'eastmoney:world-indices', category: /^(全球|Global)$/, slug: 'world-indices-eastmoney' },
];

const BREADTH: SceneCase = {
  scene: 'market:breadth',
  source: 'tushare:market-breadth',
  category: /^(A股|A-shares)$/,
  slug: 'breadth-tushare',
};

/**
 * 页面自己发的会话头。
 *
 * pin 必须落进页面读数用的那一格工作区：裸 request 只能猜路径（macOS 上
 * `/var` 与 `/private/var` 是两个字符串），所以先看页面真正发了什么。
 */
async function pageHeaders(page: Page): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const listener = (request: import('@playwright/test').Request): void => {
    const sent = request.headers();
    for (const key of ['x-dsh-invest-session', 'x-dsh-invest-workspace']) {
      const value = sent[key];
      if (typeof value === 'string' && value !== '') headers[key] = value;
    }
  };
  page.on('request', listener);
  await openHome(page);
  await expect.poll(() => Object.keys(headers).length, { timeout: 20_000 }).toBeGreaterThan(0);
  page.off('request', listener);
  return headers;
}

/** 场景的候选 source 列表。 */
async function candidatesOf(
  request: APIRequestContext,
  scene: string,
  headers: Record<string, string>,
): Promise<readonly string[]> {
  const response = await request.get(new URL('/dsh-invest/scenes', appUrl()).toString(), { headers });
  expect(response.ok()).toBe(true);
  const body = await response.json() as {
    data?: { scenes?: Array<{ id: string; candidates: Array<{ source: string }> }> };
  };
  const found = body.data?.scenes?.find((one) => one.id === scene);
  return found?.candidates.map((one) => one.source) ?? [];
}

/** 钉住一个源（`source: null` 回到自动）。 */
async function pin(
  request: APIRequestContext,
  scene: string,
  source: string | null,
  headers: Record<string, string>,
): Promise<void> {
  const response = await request.put(
    new URL(`/dsh-invest/scenes/${encodeURIComponent(scene)}/pin`, appUrl()).toString(),
    { data: { source }, headers },
  );
  expect(response.ok()).toBe(true);
}

/** 排除/恢复一个候选。 */
async function setExcluded(
  request: APIRequestContext,
  scene: string,
  source: string,
  excluded: boolean,
  headers: Record<string, string>,
): Promise<void> {
  const response = await request.put(
    new URL(`/dsh-invest/scenes/${encodeURIComponent(scene)}/exclude`, appUrl()).toString(),
    { data: { source, excluded }, headers },
  );
  expect(response.ok()).toBe(true);
}

/** 主列至少一格不是破折号：空表/错列会整列 `—`。 */
async function expectPrimaryValues(panel: Locator): Promise<void> {
  const cells = panel.locator('.dsh-invest-home-ranking-row .dsh-invest-home-ranking-metric[data-tier="primary"]');
  const values = (await cells.allTextContents()).map((one) => one.trim());
  expect(values.length).toBeGreaterThan(0);
  expect(values.some((one) => one !== '' && one !== '—')).toBe(true);
}

for (const one of HOME_CASES) {
  test(`US-20 第二源出数：${one.scene} ← ${one.source}`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const headers = await pageHeaders(page);
    const candidates = await candidatesOf(page.request, one.scene, headers);
    test.skip(!candidates.includes(one.source), `这个部署没有候选 ${one.source}`);
    const others = candidates.filter((source) => source !== one.source);
    for (const source of others) await setExcluded(page.request, one.scene, source, true, headers);
    await pin(page.request, one.scene, one.source, headers);
    try {
      const check = await (await page.request.get(new URL('/dsh-invest/scenes', appUrl()).toString(), { headers })).json() as {
        data: { scenes: Array<{ id: string; next: string | null; candidates: Array<{ source: string }> }> };
      };
      const pinnedScene = check.data.scenes.find((s) => s.id === one.scene);
      expect(pinnedScene?.next).toBe(one.source);
      await page.reload();
      const { ranking } = await openRanking(page);
      const category = ranking.locator('.dsh-invest-home-ranking-cats')
        .getByRole('tab', { name: one.category });
      await expect(category).toBeVisible({ timeout: 20_000 });
      await category.click();
      const panel = ranking.locator('.dsh-invest-home-ranking-catpanel:not([hidden])');
      await expect(panel).toBeVisible({ timeout: 20_000 });
      if (one.chip !== undefined) {
        const chip = panel.locator('.dsh-invest-home-ranking-chip').filter({ hasText: one.chip });
        await expect(chip).toHaveCount(1, { timeout: 20_000 });
        await chip.click();
      }
      const rows = panel.locator('.dsh-invest-home-ranking-row');
      try {
        await expect(rows.first()).toBeVisible({ timeout: 90_000 });
      } catch (error) {
        // 诊断：钉住之后宿主到底选了谁、面板上贴的是谁的错误。
        const scenes = await (await page.request.get(new URL('/dsh-invest/scenes', appUrl()).toString(), { headers })).json() as {
          data: { scenes: Array<{ id: string; next: string | null }> };
        };
        const alert = await panel.locator('[role="alert"]').allTextContents();
        console.log('DIAG', one.scene, 'next=', scenes.data.scenes.find((s) => s.id === one.scene)?.next,
          'alert=', JSON.stringify(alert));
        throw error;
      }
      expect(await rows.count()).toBeGreaterThan(0);
      await expectPrimaryValues(panel);
      await page.screenshot({ path: testInfo.outputPath(`${one.slug}.png`), fullPage: true });
    } finally {
      await pin(page.request, one.scene, null, headers).catch(() => undefined);
      for (const source of others) {
        await setExcluded(page.request, one.scene, source, false, headers).catch(() => undefined);
      }
    }
  });
}

test(`US-20 第二源出数：${BREADTH.scene} ← ${BREADTH.source}`, async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const headers = await pageHeaders(page);
  const candidates = await candidatesOf(page.request, BREADTH.scene, headers);
  test.skip(!candidates.includes(BREADTH.source), `这个部署没有候选 ${BREADTH.source}`);
  const others = candidates.filter((source) => source !== BREADTH.source);
  for (const source of others) await setExcluded(page.request, BREADTH.scene, source, true, headers);
  await pin(page.request, BREADTH.scene, BREADTH.source, headers);
  try {
    await page.reload();
    await openMarket(page);
    const panel = await openMarketTab(page, 'a-share');
    const breadth = panel.locator('.dsh-invest-market-breadth');
    await expect(breadth).toBeVisible({ timeout: 90_000 });
    const label = await breadth.getAttribute('aria-label');
    expect(label).toMatch(/Up|Down|涨|跌/u);
    expect(label).toMatch(/\d/u);
    await page.screenshot({ path: testInfo.outputPath(`${BREADTH.slug}.png`), fullPage: true });
  } finally {
    await pin(page.request, BREADTH.scene, null, headers).catch(() => undefined);
    for (const source of others) {
      await setExcluded(page.request, BREADTH.scene, source, false, headers).catch(() => undefined);
    }
  }
});
