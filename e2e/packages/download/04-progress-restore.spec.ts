/**
 * 用户场景：下载中点了返回、去别的界面转一圈，再回到这个执行器的数据台账 ——
 * 进度卡片必须还在（它属于这次提交 + 湖里的 Intent，不属于页面的内存状态）。
 */
import { expect, test } from '@playwright/test';
import { dayAgo, openLedger, openManager, submitCase } from './helpers.ts';

test.describe('US-DL4 下载进度跨页面恢复', () => {
  test('下载中离开再回来，进度卡片还在', async ({ page }) => {
    test.setTimeout(600_000);
    const manager = await openManager(page);
    await openLedger(page, manager, 'binance:spot');

    // 通过真实弹窗提交（rank，不用标的弹窗）；提交会写 sessionStorage 的恢复记录。
    const id = await submitCase(page, 'binance::spot', {
      id: 'restore',
      action: 'static',
      from: dayAgo(30),
      to: dayAgo(2),
      tfs: ['1d'],
      symbols: [],
      selector: 'rank',
      rank: 5,
    }, { dismissProgress: false });
    await expect(page.getByTestId('download-progress')).toBeVisible({ timeout: 30_000 });

    // 离开数据台账，再回来。
    await page.locator('[data-action="back"]').click();
    await expect(manager).toBeVisible({ timeout: 20_000 });
    await openLedger(page, manager, 'binance:spot');

    // 卡片从 sessionStorage 恢复：状态与「下载了什么」都来自提交快照。
    await expect(page.getByTestId('download-progress')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('download-progress')).toHaveAttribute('data-state', /queued|running|done/);
    await expect(page.getByTestId('download-progress-request')).toContainText('1d');

    await page.evaluate(async (intentId) => {
      await fetch(`/dsh-invest/lake/intents/${encodeURIComponent(intentId)}`, { method: 'DELETE' });
    }, id);
  });
});
