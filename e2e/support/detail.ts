// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情的跨套件点击动作（support）。
 *
 * 符号准备优先走 chart API（避免每条故事重跑 30s 目录搜索）；API 不可用时
 * 回退到 Vela 的 symbol picker。数据默认用 `page.route` 注入固定信封，真实
 * provider 只在 08 里 opt-in。
 *
 * @module e2e/support/detail
 */

import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { dismissStartupGates, openChartTabs } from './chart.ts';
import { closeVelaPanel, openVelaPanel } from './vela-panels.ts';
import { workspaceDir } from './env.ts';

export { shot } from './shot.ts';

/** 当前 chart.json 的 symbol / activeTab（直接读临时工作区，避免绕 API）。 */
export async function readChartState(page?: Page): Promise<{ symbol?: string; activeTab?: string }> {
  const { readdir, readFile } = await import('node:fs/promises');
  const dir = join(workspaceDir(), '.dsh', 'invest', 'charts');
  let active: string | undefined;
  if (page !== undefined) {
    active = await page.evaluate(async () => {
      try {
        const list = await (await fetch('/dsh-invest/charts')).json() as { active?: string | null };
        return list.active ?? undefined;
      } catch {
        return undefined;
      }
    });
  }
  const slugs = active === undefined
    ? (await readdir(dir, { withFileTypes: true })).filter((one) => one.isDirectory()).map((one) => one.name)
    : [active];
  for (const slug of slugs) {
    try {
      const doc = JSON.parse(await readFile(join(dir, slug, 'chart.json'), 'utf8')) as {
        symbol?: string;
        extensions?: { dshInvest?: { detail?: { activeTab?: string } } };
      };
      return { ...(doc.symbol === undefined ? {} : { symbol: doc.symbol }), ...(doc.extensions?.dshInvest?.detail?.activeTab === undefined ? {} : { activeTab: doc.extensions.dshInvest.detail.activeTab }) };
    } catch {
      // 继续找下一张
    }
  }
  return {};
}

/** 用 chart API 把当前图切到完整 symbol（如 `TENCENT:600519`）；失败返回 false。 */
async function seedByApi(page: Page, symbol: string): Promise<boolean> {
  return page.evaluate(async (target: string) => {
    try {
      const list = await (await fetch('/dsh-invest/charts')).json() as { active?: string | null; charts?: Array<{ slug: string }> };
      const slug = list.active ?? list.charts?.[0]?.slug;
      if (slug === undefined || slug === null) return false;
      const doc = await (await fetch(`/dsh-invest/charts/${encodeURIComponent(slug)}`)).json() as { revision?: number };
      if (typeof doc.revision !== 'number') return false;
      const response = await fetch(`/dsh-invest/charts/${encodeURIComponent(slug)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        /*
         * 结构化标的是页面读文档时的权威（`instrument`）；只 patch `symbol` 会被
         * 页面按 `instrument` 重算回来，切票看起来“没生效”。两段一起写。
         */
        body: JSON.stringify({
          patch: {
            symbol: target,
            instrument: (() => {
              const parts = target.split(':');
              return parts.length >= 2
                ? {
                  venue: parts[0],
                  ...(parts.length > 2 ? { market: parts.slice(1, -1).join(':') } : {}),
                  ticker: parts[parts.length - 1],
                }
                : { venue: target, ticker: target };
            })(),
          },
          baseRevision: doc.revision,
        }),
      });
      return response.ok;
    } catch {
      return false;
    }
  }, symbol);
}

/** 回退：真实 symbol picker。 */
async function seedByPicker(page: Page, ticker: string): Promise<void> {
  const symbolButton = page.locator('.vela-widget-symbol').first();
  await expect(symbolButton).toBeVisible({ timeout: 20_000 });
  await symbolButton.click();
  const input = page.locator('.vela-sp-input');
  await expect(input).toBeVisible({ timeout: 10_000 });
  await input.fill(ticker);
  const row = page.locator(`.vela-sp-row[data-ticker="${ticker}"]`).first();
  await expect(row).toBeVisible({ timeout: 120_000 });
  await row.click();
  await page.waitForTimeout(2_000);
}

/** 如果详情面板已经开着，先关掉：避免 seed/reload 时替旧标的打一次请求。 */
export async function closeDetail(page: Page): Promise<void> {
  await closeVelaPanel(page, 'dsh-invest-stock-detail');
}

/**
 * 打开图表并把当前标的设为完整 symbol（如 `SSE:510300`）。
 * 先走 API；没有 chart 或 API 拒绝时回退到 symbol picker。
 */
export async function seedChartSymbol(page: Page, symbol: string): Promise<void> {
  const ticker = symbol.includes(':') ? symbol.slice(symbol.indexOf(':') + 1) : symbol;
  await openChartTabs(page);
  // chart.json 的 symbol 是异步恢复的；等它落定再读，否则会把“默认 BTCUSDT”
  // 误判成“需要切票”，多 reload 一次并提前消费 route 序列。
  await page.waitForTimeout(3_000);
  const current = await page.locator('.vela-widget-symbol').first().evaluate((el) =>
    `${el.textContent ?? ''} ${el.getAttribute('title') ?? ''}`).catch(() => '');
  if (current.includes(ticker)) return;
  if (await seedByApi(page, symbol)) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await dismissStartupGates(page);
    await openChartTabs(page);
    await page.waitForFunction((t) => {
      const el = document.querySelector('.vela-widget-symbol');
      return el !== null && `${el.textContent ?? ''} ${el.getAttribute('title') ?? ''}`.includes(t);
    }, ticker, { timeout: 20_000 });
    return;
  }
  await seedByPicker(page, ticker);
}

/**
 * 打开图表并把当前标的设为 TENCENT:<ticker>。
 * 先走 API；没有 chart 或 API 拒绝时回退到 symbol picker。
 */
export async function seedTencentSymbol(page: Page, ticker = '600519'): Promise<void> {
  await seedChartSymbol(page, `TENCENT:${ticker}`);
}

/** 打开「标的详情」面板。 */
export async function openDetail(page: Page): Promise<Locator> {
  await openChartTabs(page);
  const panel = page.locator('[data-testid="stock-detail-panel"]');
  if (await panel.isVisible().catch(() => false)) return panel;

  // 宽档点顶栏开关;窄档（默认右侧栏）在「更多」菜单里。
  await openVelaPanel(page, 'dsh-invest-stock-detail');
  await expect(panel).toBeVisible({ timeout: 20_000 });
  return panel;
}

/** 点击 panel 里的 tab（Vela header slot 里的 portal）。 */
export async function clickTab(page: Page, tab: 'news' | 'profile' | 'depth'): Promise<void> {
  const target = page.locator(`[data-testid="instrument-detail-tab-core:${tab}"]`);
  await expect(target).toBeVisible({ timeout: 10_000 });
  await target.click();
  await expect(page.locator('[data-testid="stock-detail-panel"]')).toHaveAttribute('data-tab', tab);
}

/** 一个成功信封。 */
export function envelope<T>(section: 'news' | 'profile', data: T, extra: { source?: { id: string; label: { zh: string; en: string } }; asOf?: number } = {}) {
  return {
    ok: true,
    section,
    source: extra.source ?? { id: 'test:detail', label: { zh: '测试源', en: 'Test' } },
    asOf: extra.asOf ?? Date.now(),
    fetchedAt: Date.now(),
    data,
  };
}

/** 注入一个 section 的固定响应。 */
export async function mockDetail(
  page: Page,
  section: 'news' | 'profile',
  body: unknown,
  status = 200,
  ticker = '*',
): Promise<void> {
  await page.route(`**/dsh-invest/detail/*/${ticker}/${section}*`, (route) => route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  }));
}

/** 注入一个 section 的序列响应（自动推送/重试用）。 */
export async function mockDetailSequence(
  page: Page,
  section: 'news' | 'profile',
  bodies: readonly unknown[],
  statuses: readonly number[] = bodies.map(() => 200),
  ticker = '*',
): Promise<() => number> {
  let calls = 0;
  await page.route(`**/dsh-invest/detail/*/${ticker}/${section}*`, (route) => {
    const index = Math.min(calls, bodies.length - 1);
    calls += 1;
    return route.fulfill({
      status: statuses[index] ?? 200,
      contentType: 'application/json',
      body: JSON.stringify(bodies[index]),
    });
  });
  return () => calls;
}
