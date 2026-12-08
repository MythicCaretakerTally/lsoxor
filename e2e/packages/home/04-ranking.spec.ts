// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事:热榜 —— 分类榜单页。
 *
 * 二级类目(A 股/板块/ETF/可转债/期货/港股/美股)、类目内 chips、滚动到底自动加载到
 * 全部。上游是真实公开端点，断言只落到形状/计数/文案，不绑定某一刻的名次。
 */

import { expect, test, type Locator, type Page } from '@playwright/test';
import { openRanking, RANKING } from '../../support/home.ts';

/** 把首页根滚到底，直到该榜表尾说全部加载完。 */
async function loadAll(page: Page, root: Locator, ranking: Locator, timeout = 45_000): Promise<void> {
  const foot = ranking.locator('.dsh-invest-home-ranking-foot').first();
  const done = /已加载全部|All \d+ loaded/;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (done.test((await foot.textContent()) ?? '')) return;
    await root.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await page.waitForTimeout(300);
  }
  await expect(foot).toContainText(done);
}

test.describe('US-4 热榜', () => {
  test('类目/榜单/自动加载/深色/窄屏', async ({ page }, testInfo) => {
    const { root, ranking } = await openRanking(page);

    // ── 二级类目：至少 A 股/板块/ETF/期货 ─────────────────────────────
    const categories = ranking.locator('.dsh-invest-home-ranking-cats [role="tab"]');
    await expect(categories.first()).toBeVisible({ timeout: 20_000 });
    const labels = await categories.allTextContents();
    expect(labels.join(' ')).toMatch(/A股|A-shares/);
    expect(labels.join(' ')).toMatch(/板块|Sectors/);
    expect(labels.join(' ')).toMatch(/ETF/);
    expect(labels.join(' ')).toMatch(/可转债|Convertibles/);

    // ── 可转债（新浪公开端点，比东财榜单更稳）：行、涨跌形状、chips ──────
    await ranking.getByRole('tab', { name: /可转债|Convertibles/ }).first().click();
    const panel = ranking.locator('.dsh-invest-home-ranking-catpanel:not([hidden])');
    const rows = panel.locator('.dsh-invest-home-ranking-row');
    await expect(rows.first()).toBeVisible({ timeout: 60_000 });
    expect(await rows.count()).toBeGreaterThanOrEqual(5);
    const metric = rows.first().locator('.dsh-invest-home-ranking-metric[data-col="changePct"]').first();
    await expect(metric).toHaveText(/^[-+]?\d+(\.\d+)?%$|^—$/);
    const chips = panel.locator('.dsh-invest-home-ranking-chip');
    expect(await chips.count()).toBeGreaterThan(1);
    await page.screenshot({ path: testInfo.outputPath('ranking-convertible.png') });

    // ── 切 chips：成交额是另一条榜 ──────────────────────────────────
    await chips.filter({ hasText: /成交额|Turnover/ }).first().click();
    await expect(panel.locator('.dsh-invest-home-ranking-row').first()).toBeVisible({ timeout: 45_000 });
    await page.screenshot({ path: testInfo.outputPath('ranking-turnover.png') });

    // ── 滚到底自动加载到全部 ────────────────────────────────────────
    await loadAll(page, root, panel);
    const total = await panel.locator('.dsh-invest-home-ranking-row').count();
    expect(total).toBeGreaterThan(20);
    await page.screenshot({ path: testInfo.outputPath('ranking-loaded.png') });

    // ── 切类目：ETF / A 股（后者在上游限流时可以是错误态，但类目必须切换） ──
    await ranking.getByRole('tab', { name: /ETF/ }).first().click();
    await expect(ranking.locator('.dsh-invest-home-ranking-catpanel:not([hidden])')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('ranking-etf.png') });

    await ranking.getByRole('tab', { name: /A股|A-shares/ }).first().click();
    await expect(ranking.locator('.dsh-invest-home-ranking-catpanel:not([hidden])')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('ranking-a-share.png') });

    // ── 人气榜：标的行可点，打开对应 A 股详情 ────────────────────────
    const popular = panel.locator('.dsh-invest-home-ranking-chip').filter({ hasText: /人气|Popular/ }).first();
    await expect(popular).toBeVisible({ timeout: 20_000 });
    await popular.click();
    const stockRow = panel.locator('button.dsh-invest-home-ranking-row').first();
    await expect(stockRow).toBeVisible({ timeout: 60_000 });
    const stockName = (await stockRow.locator('.dsh-invest-home-ranking-name').first().textContent())?.trim() ?? '';
    expect(stockName).not.toBe('');
    await stockRow.click();
    const instrument = page.locator('[data-testid="instrument-detail-dialog"]').first();
    await expect(instrument).toBeVisible({ timeout: 20_000 });
    await expect(instrument.locator('[data-testid="instrument-detail-identity"]').first())
      .toContainText(stockName, { timeout: 20_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath('ranking-row-detail.png') });
    await page.keyboard.press('Escape');
    if (await instrument.isVisible().catch(() => false)) {
      await instrument.getByTestId('instrument-detail-back').click({ timeout: 5_000 }).catch(() => undefined);
    }
    await expect(instrument).toBeHidden({ timeout: 15_000 });

    // ── 深色与窄屏：回到可转债，保证截到的是有数据的行 ────────────────
    await ranking.getByRole('tab', { name: /可转债|Convertibles/ }).first().click();
    await expect(ranking.locator('.dsh-invest-home-ranking-catpanel:not([hidden]) .dsh-invest-home-ranking-row').first())
      .toBeVisible({ timeout: 45_000 });
    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', ''); });
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('ranking-dark.png') });
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });

    await page.setViewportSize({ width: 1024, height: 900 });
    await page.waitForTimeout(500);
    const table = ranking.locator('.dsh-invest-home-ranking-table').first();
    const overflow = await table.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('ranking-narrow.png') });
    await page.setViewportSize({ width: 1440, height: 900 });
  });
});
