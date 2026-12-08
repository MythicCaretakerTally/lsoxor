// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 2：管理自选 —— 重复添加有反馈，删除必须确认。
 *
 * 行为轨迹：加 BTCUSDT → 再加一次（手动入口）→ 看到“加入失败” → 选中 →
 * Delete → 取消 → 再 Delete → 确认移除 → 回到空态。
 */

import { expect, test } from '@playwright/test';
import { addSymbol, clickRow, gridRows, openWatchlist, resetWatchlist, surface } from '../../support/watchlist.ts';

test.describe('US-2 管理自选', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('重复添加不产生第二行；删除取消/确认都走同一条路', async ({ page }, testInfo) => {
    const panel = surface(page);
    await addSymbol(page, 'BTCUSDT');
    await expect(gridRows(page)).toHaveCount(1);

    // 再次从手动入口加同一只：写入被拒绝，弹窗给出反馈，表格不变。
    await panel.getByTestId('batch-add-button').click();
    const batch = page.getByTestId('batch-dialog');
    await expect(batch).toBeVisible();
    const manual = batch.getByTestId('batch-manual-input');
    await expect(manual).toBeVisible({ timeout: 20_000 });
    await manual.fill('binance:BTCUSDT');
    await batch.getByTestId('batch-manual-add').click();
    await expect(batch).toContainText(/加入失败|Could not add/, { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(batch).toBeHidden();
    await expect(gridRows(page)).toHaveCount(1);

    await clickRow(page, 'BTCUSDT');
    await page.keyboard.press('Delete');
    const confirm = page.getByTestId('confirm-overlay');
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('BTCUSDT');
    await confirm.getByTestId('confirm-cancel').click();
    await expect(gridRows(page)).toHaveCount(1);

    await page.keyboard.press('Delete');
    await expect(confirm).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us2-remove-confirm.png') });
    await confirm.getByTestId('confirm-accept').click();
    await expect(gridRows(page)).toHaveCount(0);
    await expect(panel).toContainText(/自选为空|watchlist is empty/i);
  });
});
