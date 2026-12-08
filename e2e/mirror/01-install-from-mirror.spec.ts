// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 M1（国内用户）：从 npmmirror 装**已发布**的 workbench，再打开投资面板。
 *
 * 身份由 `DSH_E2E_INSTALL=mirror` 决定：`scripts/e2e.mjs` 从镜像解析 latest、
 * 用 pnpm 装进干净的 DSH_HOME，并把装出来的核心版本传进来。依赖版本是否在镜像上
 * 由发布门的 `verify-mirror` 提前判；这条故事回答「装得上、打得开、有行情」。
 */
import { expect, test } from '@playwright/test';
import { DOMESTIC } from '../support/personas.ts';
import { openChart } from '../support/trading.ts';
import { addSymbol, openWatchlist, resetWatchlist, rowOf } from '../support/watchlist.ts';

test.use(DOMESTIC.browser);

/** 一级页面：装上了才会注册这些席位。 */
const NAV_IDS = ['home', 'chart', 'market', 'watchlist', 'assets', 'strategy', 'me'] as const;

test.describe('US-55 从国内镜像装出来的工作台', () => {
  test('装完打开投资：版本、七个页面、A 股报价', async ({ page }, testInfo) => {
    const expected = process.env.DSH_E2E_EXPECT_CORE_VERSION;
    if (expected === undefined || expected === '') {
      throw new Error('DSH_E2E_EXPECT_CORE_VERSION 没设——这条故事必须由 DSH_E2E_INSTALL=mirror 起');
    }

    await openChart(page);
    await expect(page.locator('.dsh-invest-nav-item')).toHaveCount(NAV_IDS.length, { timeout: 30_000 });
    for (const id of NAV_IDS) {
      await expect(page.locator(`.dsh-invest-nav-item[data-nav-id="${id}"]`)).toBeVisible();
    }

    const health = await page.evaluate(async () => {
      const response = await fetch('/dsh-invest/health');
      return { status: response.status, body: await response.json() as { ok?: boolean; version?: string } };
    });
    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);
    expect(health.body.version).toBe(expected);

    await openWatchlist(page);
    await resetWatchlist(page);
    await addSymbol(page, 'tencent:600519', /600519|贵州茅台/);
    await expect(rowOf(page, /600519|贵州茅台/)).toContainText(/[\d,]+\.\d{2}/, { timeout: 30_000 });

    await page.screenshot({ path: testInfo.outputPath('mirror-install.png'), fullPage: true });
  });
});
