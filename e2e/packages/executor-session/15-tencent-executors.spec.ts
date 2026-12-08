/**
 * 用户故事：进入「模拟交易」管理页，腾讯插件下能看到 6 个本地模拟执行器 ——
 * A 股统一、按交易所拆的沪/深/北、ETF 与港股各一个。
 *
 * 管理页的行主表现在是 `/executors`（执行器清单），安装/覆盖只提供状态；
 * 所以这 6 行在**没有下载任何数据**的隔离工作区里也应该出现（状态是「新」）。
 *
 * 断言钉的是「插件 → 执行器」这一层，而不是某条安装行：行的
 * `data-installation` 是 `venue:marketType`，`data-executor` 才是 `paper:*` id。
 *
 * @module e2e/packages/executor-session/25-tencent-executors
 */

import { expect, test } from '@playwright/test';
import { enterTrading, openChart, passModalGates } from '../../support/trading.ts';

/** 腾讯的 6 个 paper 执行器在管理页上的行 id。 */
const ROWS = [
  'tencent:stock',
  'tencent:etf',
  'tencent.sh:stock',
  'tencent.sz:stock',
  'tencent.bj:stock',
  'tencent.hk:stock',
] as const;

test.describe('US-25 腾讯的 6 个模拟执行器', () => {
  test('管理页按插件列出 A 股/ETF/港股执行器', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openChart(page);
    await passModalGates(page);
    await enterTrading(page);

    const entry = page.getByTestId('trading-downloads');
    const legacyBack = page.getByTestId('manage-back');
    const crumbRoot = page.getByTestId('trading-breadcrumb-root');
    for (let attempt = 0; attempt < 10 && !(await entry.isVisible().catch(() => false)); attempt += 1) {
      if (await legacyBack.isVisible().catch(() => false)) {
        await legacyBack.click({ timeout: 8_000 }).catch(() => {});
      } else if (await crumbRoot.isVisible().catch(() => false)) {
        await crumbRoot.click({ timeout: 8_000 }).catch(() => {});
      }
      await page.waitForTimeout(400);
    }
    await expect(entry).toBeVisible({ timeout: 20_000 });
    await entry.click();

    const manager = page.getByTestId('simulator-page');
    await expect(manager).toBeVisible({ timeout: 15_000 });

    // 腾讯这一组必须存在；默认展开，行直接可见。
    const group = manager.locator('tr[data-level="plugin"]').filter({ hasText: /tencent|腾讯/i }).first();
    await expect(group).toBeVisible({ timeout: 20_000 });
    await expect(group).toHaveAttribute('data-expanded', 'true');

    for (const id of ROWS) {
      const row = manager.locator(`tr.dsh-invest-simulator-row[data-installation="${id}"]`).first();
      await expect(row, `${id} 应该在管理页出现`).toBeVisible({ timeout: 20_000 });
      // 每一行都必须挂着对应的 paper:* 执行器 id —— 这是「行来自执行器清单」的判据。
      await expect(row).toHaveAttribute('data-executor', `paper:${id.replace(':', ':')}`);
    }

    // 港股那一行的小字应显示「香港 / 港股」，而不是落回 A 股。
    const hk = manager.locator('tr.dsh-invest-simulator-row[data-installation="tencent.hk:stock"]').first();
    await expect(hk).toContainText(/港股|Hong Kong/i);

    /*
     * 1d 变体的行 id 是 executor id（full 那行已经占了 tencent:stock）。
     * 点它的「准备数据」必须落到真实湖市场 tencent/stock 的台账上 —— 这也是
     * 「市场不存在：tencent-1d:stock:1d」那个 bug 的回归用例。
     */
    const daily = manager.locator('tr.dsh-invest-simulator-row[data-installation="paper:tencent:stock:1d"]').first();
    await expect(daily).toBeVisible({ timeout: 20_000 });
    await daily.locator('[data-action="open-data"]').click();
    const ledger = page.getByTestId('simulator-data-page');
    await expect(ledger).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/市场不存在|market not found/i)).toHaveCount(0);
    await expect(ledger).toContainText(/tencent|腾讯/i);
    await page.screenshot({ path: testInfo.outputPath('us25-tencent-daily-ledger.png'), fullPage: true });

    await page.screenshot({ path: testInfo.outputPath('us25-tencent-executors.png'), fullPage: true });
  });
});
