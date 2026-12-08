// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 11：关于页的发布通道。
 *
 * 行为轨迹:打开图表 → 设置 → 关于 → 通道显示 `latest` → 切到 `next` → 标签立刻变
 * → 刷新页面再打开,仍是 `next`(证明落盘)→ 切回 `latest`。
 *
 * 断言的是通道标签与 npm dist-tag 名一一对应、切换会落盘。按通道挑版本的判据在
 * `packages/dsh-invest/tests/host/update/` 里,不在这里重复。
 */
import { expect, test, type Page } from '@playwright/test';
import { dismissStartupGates, openChartTabs } from '../../support/chart.ts';

const CHANNEL = /更新通道|Update channel/u;
const LATEST = 'latest';
const NEXT = 'next';

/**
 * 打开设置 → 关于,返回通道选择按钮。
 * @param page - 页面。
 * @returns 对话框与通道按钮。
 */
async function openAbout(page: Page): Promise<{ dialog: ReturnType<Page['locator']>; trigger: ReturnType<Page['locator']> }> {
  await page.locator('.dsh-invest-chart-settings').click();
  const dialog = page.locator('.dsh-invest-dialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('tab', { name: /关于|About/u }).first().click();
  const group = dialog.getByRole('group', { name: CHANNEL });
  await expect(group).toBeVisible();
  const trigger = group.getByRole('button', { name: CHANNEL });
  // 偏好分段到达前按钮是禁用的;等它可点,不要靠固定 sleep。
  await expect(trigger).toBeEnabled({ timeout: 30_000 });
  return { dialog, trigger };
}

test.describe('US-11 关于页的发布通道', () => {
  test('通道名就是 dist-tag,切换后刷新仍在', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openChartTabs(page);
    const first = await openAbout(page);
    await expect(first.trigger).toHaveText(LATEST);
    await page.screenshot({ path: testInfo.outputPath('update-channel-stable.png'), fullPage: true });

    await first.trigger.click();
    const nextItem = page.getByRole('menuitem', { name: NEXT, exact: true });
    await expect(nextItem).toBeVisible();
    await nextItem.click();
    await expect(first.trigger).toHaveText(NEXT, { timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('update-channel-preview.png'), fullPage: true });

    // 落盘:刷新页面重新进一次,宿主必须在离页期间记住了选择。
    await page.keyboard.press('Escape');
    await expect(first.dialog).toBeHidden();
    await page.reload({ waitUntil: 'load' });
    await dismissStartupGates(page);
    await openChartTabs(page);
    const second = await openAbout(page);
    await expect(second.trigger).toHaveText(NEXT, { timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('update-channel-persisted.png'), fullPage: true });

    // 收尾:切回正式版,别把通道留给后面的故事。
    await second.trigger.click();
    await page.getByRole('menuitem', { name: LATEST, exact: true }).click();
    await expect(second.trigger).toHaveText(LATEST, { timeout: 30_000 });
  });
});
