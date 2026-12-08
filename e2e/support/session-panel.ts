/** 会话面板故事共用的入口动作。 */
import { expect, type Page } from '@playwright/test';
import { dismissStartupGates } from './gates.ts';

/** 新建一个空会话；宿主没有「新建会话」按钮时停在当前会话。 */
export async function newChat(page: Page): Promise<void> {
  const newSession = page.getByRole('button', { name: /^(new session|新建会话|新会话)$/i }).first();
  if (await newSession.isVisible().catch(() => false)) {
    await newSession.click({ timeout: 8_000 }).catch(() => {});
    await page.waitForTimeout(1_500);
    await dismissStartupGates(page);
  }
}

/** 在会话输入框里发一句话（Lexical contenteditable，`fill` 不进编辑器状态）。 */
export async function sendMessage(page: Page, text: string): Promise<void> {
  const composer = page.locator('[data-input-scroll] [contenteditable="true"]').first();
  await expect(composer).toBeVisible({ timeout: 30_000 });
  await composer.click();
  await page.keyboard.insertText(text);
  await expect(composer).toContainText(text.slice(0, 6), { timeout: 10_000 });
  await composer.press('Enter');
}

/** 收起右侧栏：它占着右边时，会话面板没有停靠空间。 */
export async function collapseRightSidebar(page: Page): Promise<void> {
  await page.getByRole('button', { name: /收起右侧边栏|Collapse right sidebar/i }).first().click();
  await expect(page.locator('[data-rightbar-collapsed]')).toHaveCount(1, { timeout: 10_000 });
  await page.waitForTimeout(800);
}

/** 会话面板在收起右侧栏后自动停靠；已经关了才点开关。 */
export async function openSessionPanel(page: Page): Promise<void> {
  const panel = page.locator('[data-session-panel]').first();
  if ((await panel.count()) === 0 || !(await panel.isVisible().catch(() => false))) {
    await page.locator('[data-session-panel-toggle]').first().click();
  }
  await expect(panel).toBeVisible({ timeout: 10_000 });
}
