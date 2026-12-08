// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 43：聊天页 header 的执行会话入口。
 *
 * 轨迹：新会话里说一句「先纸面盘跑一周」→ agent 用 `invest_action` 建出策略与
 * paper Executor Session（绑定当前 agent session）→ 聊天页 header 右上角出现
 * 入口 → 从自动打开的会话页返回 → 收起右侧栏，入口仍在 → 点入口，右侧栏重新
 * 展开并停在那条执行会话的整页。
 *
 * 用脚本化模型（`e2e/fixtures/scripted-model.mjs` 的 paper 模板），所以不依赖
 * 真实凭据；没开 `DSH_E2E_SCRIPTED_MODEL=1` 时跳过。
 */

import { expect, test, type Page } from '@playwright/test';
import { appUrl } from '../../support/env.ts';
import { dismissStartupGates, passModalGates } from '../../support/gates.ts';
import { shot } from '../../support/shot.ts';

/** 在会话输入框里发一句话（Lexical contenteditable，`fill` 不进编辑器状态）。 */
async function sendMessage(page: Page, text: string): Promise<void> {
  const composer = page.locator('[data-input-scroll] [contenteditable="true"]').first();
  await expect(composer).toBeVisible({ timeout: 30_000 });
  await composer.click();
  await page.keyboard.insertText(text);
  await expect(composer).toContainText(text.slice(0, 6), { timeout: 10_000 });
  await composer.press('Enter');
}

test.describe('US-43 聊天页 header 的执行会话入口', () => {
  test.skip(process.env.DSH_E2E_SCRIPTED_MODEL !== '1', '需要脚本化模型（DSH_E2E_SCRIPTED_MODEL=1）');

  test('绑定时出现，点击打开右侧栏里那条执行会话', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toContainText(/探索|DeepSeek|Harness/, { timeout: 20_000 });
    await dismissStartupGates(page);

    const newSession = page.getByRole('button', { name: /^(new session|新建会话|新会话)$/i }).first();
    if (await newSession.isVisible().catch(() => false)) {
      await newSession.click({ timeout: 8_000 }).catch(() => {});
      await page.waitForTimeout(1_500);
      await dismissStartupGates(page);
    }

    const chip = page.getByTestId('session-binding-chip');
    await expect(chip).toHaveCount(0);

    // paper 模板会依次调用 list_actions → strategy.create → executor.create。
    await sendMessage(page, '先纸面盘跑一周，标的 BTC/USDT。');

    // 绑定落盘后列表推送会把入口画出来；同时 executor.create 的 reveal 会打开会话页。
    await expect(chip).toBeVisible({ timeout: 120_000 });
    const executorSessionId = await chip.getAttribute('data-executor-session-id');
    expect(executorSessionId).toBeTruthy();
    // 入口只有 icon；名字（这里还没有标题，用执行方式）走可访问名称。
    await expect(chip.locator('svg')).toHaveCount(1);
    await expect(chip).toHaveAttribute('aria-label', /模拟盘|Paper/);

    /*
     * `executor.create` 成功后宿主会推一条 view 请求，把会话页压进页面栈。
     * 先退栈回到策略列表，这样后面的点击才是一次「从入口打开」。
     */
    const surface = page.locator(
      `[data-executor-session-page][data-executor-session-id="${executorSessionId!}"]`,
    );
    await expect(surface).toBeVisible({ timeout: 30_000 });
    await passModalGates(page);
    await surface.locator('[data-session-back]').first().click();
    await expect(surface).toHaveCount(0);
    // 首启引导页还压在页面栈底下；不关掉，收起侧栏的截图里会留一张引导页。
    await dismissStartupGates(page);

    // 收起右侧栏：入口属于聊天页 header，不该跟着面板一起消失。
    await page.getByRole('button', { name: /收起右侧边栏|Collapse right sidebar/i }).first().click();
    await expect(page.locator('[data-rightbar-collapsed]')).toHaveCount(1, { timeout: 10_000 });
    /*
     * agent 的 `auto_open_path` 可能还留着一次待完成的 `ui.ensure`，它会在面板收起
     * 之后又把面板打开。等一拍再确认一次，截图才是真的收起状态。
     */
    await page.waitForTimeout(1_500);
    await expect(page.locator('[data-rightbar-collapsed]')).toHaveCount(1, { timeout: 10_000 });
    await expect(page.getByRole('button', { name: /打开右侧边栏|Open right sidebar/i }).first())
      .toBeVisible({ timeout: 10_000 });
    await expect(chip).toBeVisible();
    // 指针离开刚点过的展开按钮，截图里不留一排宿主 tooltip。
    await page.mouse.move(700, 420);
    await shot(page, testInfo, 'us43-chip-collapsed');

    await chip.click();
    await expect(surface).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-executor-session-page]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: /收起右侧边栏|Collapse right sidebar/i }).first())
      .toBeVisible({ timeout: 10_000 });
    await page.mouse.move(700, 420);
    await shot(page, testInfo, 'us43-opened');
  });
});
