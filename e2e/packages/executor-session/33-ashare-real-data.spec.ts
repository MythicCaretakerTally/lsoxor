/**
 * 真实数据：腾讯 A 股日线 → 本地湖 → paper 执行器成交。
 *
 * 这个用例不用任何 mock：先用 `/lake/downloads/static` 让腾讯的湖驱动去公开
 * K 线接口取 600022（山东钢铁）的日线，再建一条 `paper:tencent:stock` 执行会话，在 dock
 * 里下真实的一手买单，最后从界面上读到持仓。
 *
 * 网络不可用/上游休市时跳过，不让它变成 CI 的随机红。
 */
import { expect, test } from '@playwright/test';
import {
  createExecutorSession, createStrategy, openDockTicket, openTrading, startExecutorSession, unique,
} from '../../support/trading.ts';
import { pickTicketSymbol } from '../../journey/helpers.ts';

const DAY = 86_400_000;
/** 真实行情 e2e 默认跳过；手动验证时设 `DSH_E2E_REAL_DATA=1`。 */
const REAL = process.env['DSH_E2E_REAL_DATA'] === '1';

/**
 * A 股连续交易时段（上海时间）。纸面市价单在闭市时会回 `market-closed`，
 * 这条故事只在开市时跑；节假日不在本地判断里，需另行避开。
 */
function ashareOpen(at = new Date()): boolean {
  const shanghai = new Date(at.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));
  const weekday = shanghai.getDay();
  if (weekday === 0 || weekday === 6) return false;
  const minutes = shanghai.getHours() * 60 + shanghai.getMinutes();
  return (minutes >= 9 * 60 + 30 && minutes < 11 * 60 + 30)
    || (minutes >= 13 * 60 && minutes < 15 * 60);
}

async function seedAshare(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(async ({ day }) => {
    const now = Date.now();
    const to = Math.floor(now / day) * day - day;
    const from = to - 30 * day;
    const response = await fetch('/dsh-invest/lake/downloads/static', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        requestId: 'e2e-ashare-600022',
        venue: 'tencent',
        marketType: 'stock',
        selector: { kind: 'list', symbols: ['600022'] },
        kinds: ['trade'],
        tfs: ['1d'],
        from,
        to,
      }),
    });
    if (!response.ok) return false;
    for (let attempt = 0; attempt < 90; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const series = await fetch('/dsh-invest/lake/series?venue=tencent&marketType=stock&limit=200');
      if (!series.ok) continue;
      const body = await series.json() as { series?: readonly { symbol?: unknown; tf?: unknown; tailRows?: unknown }[] };
      const row = (body.series ?? []).find((entry) => entry.symbol === '600022' && entry.tf === '1d');
      if (row !== undefined && Number(row.tailRows ?? 0) > 0) return true;
    }
    return false;
  }, { day: DAY });
}


/** 冷工作区里目录是空的；先把 tencent 的 600022 预热出来，标的弹窗才点得到。 */
async function warmCatalog(page: import('@playwright/test').Page): Promise<boolean> {
  return page.evaluate(async () => {
    for (let attempt = 0; attempt < 90; attempt += 1) {
      const response = await fetch('/dsh-invest/catalog/search?q=600022&venues=tencent&limit=5');
      if (response.ok) {
        const body = await response.json() as { rows?: readonly { venue?: unknown; ticker?: unknown }[] };
        if ((body.rows ?? []).some((row) => row.venue === 'tencent' && row.ticker === '600022')) return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    return false;
  });
}

test.describe('A 股 paper 真实数据', () => {
  test('600022 的真实日线驱动一手成交', async ({ page }, testInfo) => {
    test.skip(!REAL, '真实行情 e2e 需 DSH_E2E_REAL_DATA=1');
    test.skip(!ashareOpen(), 'A 股不在连续交易时段，纸面市价单会按 market-closed 拒绝');
    test.setTimeout(240_000);
    await openTrading(page);
    const seeded = await seedAshare(page);
    test.skip(!seeded, '腾讯日线没有在 90s 内落到本地湖（网络/休市/上游限流）');
    const catalogued = await warmCatalog(page);
    test.skip(!catalogued, '腾讯目录没有在 90s 内就绪');

    const strategy = await createStrategy(page, unique('e2e-ashare'), 'A-share real data', '600022', '10000', 'tencent');
    await createExecutorSession(page, 'A-share paper', 'full-access', { executorId: 'paper:tencent:stock', cash: '100000' }, strategy);
    await startExecutorSession(page);

    const ticket = await openDockTicket(page);
    // 会话票据的标的入口是搜索弹窗；目录里有腾讯的真实标的。
    await pickTicketSymbol(page, '600022');
    // 底部 dock 的右侧行情栏：盘口与 ticker 都走订阅，不是一次性快照。
    const rail = ticket.locator('[data-ticket-market-rail]');
    await expect(rail).toBeVisible({ timeout: 15_000 });
    await expect(rail.locator('[data-ticket-ticker-last]')).not.toHaveText('—', { timeout: 30_000 });
    await expect(rail.locator('[data-ob-asks]')).toBeVisible({ timeout: 30_000 });
    await expect(rail.locator('[data-ob-bids]')).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('ashare-market-rail.png'), fullPage: true });
    // 表单驱动：普通 A 股只有限价 / 市价，没有条件单；T+1 与费用来自执行器表单与预览。
    await expect(ticket.locator('[data-ticket-type-option]')).toHaveCount(2);
    await expect(ticket.locator('[data-ticket-type-option="stop-limit"]')).toHaveCount(0);
    await expect(ticket).toContainText('T+1');
    await ticket.locator('[data-ticket-qty]').fill('50');
    await expect(ticket.locator('[data-ticket-submit]')).toBeDisabled();
    await ticket.locator('[data-ticket-price]').fill('10.00');
    await expect(ticket.locator('[data-ticket-fee]')).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: testInfo.outputPath('us-ashare-ticket-form.png'), fullPage: true });
    await ticket.locator('[data-ticket-type-option="market"]').click();
    await ticket.locator('[data-ticket-qty]').fill('100');
    const submit = ticket.locator('[data-ticket-submit]');
    await expect(submit).toBeEnabled({ timeout: 15_000 });
    await submit.click();

    // 切到持仓：真实成交后应出现 600022 的 100 股。
    await page.locator('[data-dock-tab="positions"]').click();
    const row = page.locator('[data-pos-row]').filter({ hasText: '600022' }).first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toContainText('100');
    // A 股现金账户：三列对齐、可卖/今日买入、动作是卖出且没有保护单。
    const facts = row.locator('[data-cols="3"]');
    await expect(facts).toBeVisible();
    await expect(facts).toContainText(/可卖|Sellable/);
    await expect(facts).toContainText(/今日买入|Bought today/);
    await expect(row.getByRole('button', { name: /卖出|Sell/ })).toBeVisible();
    await expect(row.locator('[data-pos-action="protect"]')).toHaveCount(0);

    // 宿主默认红涨绿跌：根变量必须是 cn 的红色，订单/持仓卡直接读它。
    const palette = await page.evaluate(() => ({
      scheme: document.documentElement.getAttribute('data-dsh-invest-color-scheme'),
      up: getComputedStyle(document.documentElement).getPropertyValue('--dsh-invest-up').trim(),
      down: getComputedStyle(document.documentElement).getPropertyValue('--dsh-invest-down').trim(),
    }));
    expect(palette).toEqual({ scheme: 'cn', up: '#f6465d', down: '#0ecb81' });

    await page.screenshot({ path: testInfo.outputPath('ashare-real-data-position.png'), fullPage: true });
  });
});
