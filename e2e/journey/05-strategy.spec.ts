/**
 * 用户故事 J5：建策略。
 *
 * 新用户从「新建策略」进向导：先过免责门，再写一句提示词、起个名字、定标的；
 * 创建后回到列表，行上有路径与风控模式。
 */
import { expect, test } from '@playwright/test';
import { openTrading } from '../support/trading.ts';
import { createStrategyViaWizard, unique } from './helpers.ts';

test.describe('US-45 建策略', () => {
  test('走完向导，列表里出现这条策略', async ({ page }, testInfo) => {
    await openTrading(page);
    // 上次用过「管理工作区」时页面会停在旧版式；回到列表再走新用户路径。
    const legacyBack = page.getByTestId('manage-back');
    if (await legacyBack.isVisible().catch(() => false)) await legacyBack.click();
    const list = page.locator('.dsh-invest-strategy-list');
    await expect(list).toBeVisible({ timeout: 30_000 });

    const name = `Journey Strategy ${unique('j5')}`;
    await createStrategyViaWizard(page, name);

    const row = page.locator('tr.dsh-invest-strategy-row').filter({ hasText: name }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row).toContainText('strategies/');
    // 右侧栏默认宽度下名字必须读得出来（列表在窄档只保留名字/会话数/动作）。
    await expect(row.locator('.dsh-invest-strategy-name-line')).toContainText(name);

    await page.screenshot({ path: testInfo.outputPath('journey-strategy.png'), fullPage: true });
  });
});
