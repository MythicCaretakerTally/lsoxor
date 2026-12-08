// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 US-29：策略 tab 的 Executor Session 是**宿主页面栈**上的一页。
 *
 * 轨迹：用 host 路由种一条 Strategy/Executor Session → 返回策略列表 → 展开并点
 * Executor Session → 整页盖住工作台（自带返回键，且不含工作区面包屑/会话菜单/
 * 待处理徽标）→ 返回键退回列表 → 从策略详情再进一次 → Esc 退回策略详情。
 *
 * 数据走真实 HTTP 路由而不是建表单向导：这条故事只证明页面栈与导航，不重复验证
 * 创建流程；也避免把「表单一时没渲染出来」算成页面栈的失败。
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ensureRailNav, openTrading } from '../../support/trading.ts';

test.describe('US-29 策略 tab 的 Executor Session 整页', () => {
  test('点 Executor Session 压栈成整页，返回回到进入前那一层', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openTrading(page);
    const home = process.env['DSH_E2E_HOME'];
    if (home === undefined || home === '') test.skip(true, '需要 DSH_E2E_HOME 读取 CLI token');
    const hostDir = join(home, 'invest', 'hosts');
    const hostFile = (await readdir(hostDir)).find((file) => file.endsWith('.json'));
    if (hostFile === undefined) test.skip(true, '没有 host endpoint record');
    const cliToken = (JSON.parse(await readFile(join(hostDir, hostFile), 'utf8')) as { token?: string }).token;
    if (cliToken === undefined || cliToken === '') test.skip(true, 'host endpoint 没有 token');

    // 用 host 路由种数据；会话头从本页已有的 localStorage 键取。
    const seeded = await page.evaluate(async ({ name, token }) => {
      const keys = Object.keys(localStorage);
      const prefix = 'dsh-invest:session-workspace:';
      const key = keys.find((entry) => entry.startsWith(prefix));
      const agentSessionId = key === undefined ? '' : key.slice(prefix.length);
      const headers = {
        'content-type': 'application/json',
        ...(agentSessionId === '' ? {} : { 'x-dsh-invest-session': agentSessionId }),
      };
      const state = await (await fetch('/dsh-invest/trading/state', { headers })).json() as {
        strategies: { revision: number };
      };
      const suffix = Math.random().toString(36).slice(2, 8);
      const strategyId = `e2e-page-${suffix}`;
      const created = await fetch('/dsh-invest/trading/strategies', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: strategyId,
          slug: strategyId,
          name,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          riskRuleId: 'full-access',
          baseRevision: state.strategies.revision,
        }),
      });
      if (!created.ok) throw new Error(`strategy ${created.status}: ${await created.text()}`);
      const createdSession = await fetch('/dsh-invest/executor-sessions', {
        method: 'POST', headers: { ...headers, 'x-dsh-invest-token': token },
        body: JSON.stringify({
          strategyId,
          ...(agentSessionId === '' ? {} : { agentSessionId }),
          scheduler: { kind: 'every', everyMs: 300_000 },
          riskMode: 'full-access',
          accounts: [{ executorId: 'paper:binance:spot', pluginId: 'binance', kind: 'spot', mode: 'paper', venue: 'binance', initialCash: 10000 }],
        }),
      });
      if (!createdSession.ok) throw new Error(`session ${createdSession.status}: ${await createdSession.text()}`);
      const sessionBody = await createdSession.json() as { executorSessionId?: string };
      const executorSessionId = sessionBody.executorSessionId ?? '';
      if (executorSessionId === '') throw new Error('executor-sessions returned no id');
      return { strategyId, executorSessionId };
    }, { name: 'Executor Page Strategy', token: cliToken });
    expect(seeded.executorSessionId).not.toBe('');

    // 重新载入，让底页读到刚种下的策略/执行会话。
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openTrading(page);
    // openTrading 的落点可能是旧管理页；回到策略列表再找这条策略。
    const legacyBack = page.getByTestId('manage-back');
    if (await legacyBack.isVisible().catch(() => false)) await legacyBack.click();
    const list = page.locator('.dsh-invest-strategy-list');
    if (!(await list.isVisible().catch(() => false))) {
      // 有的落点是图表页（空工作区/上次路径）；导航组还在，直接切到策略。
      await ensureRailNav(page);
      const nav = page.locator('.dsh-invest-nav-item[data-nav-id="strategy"]');
      if (await nav.isVisible().catch(() => false)) await nav.click();
    }
    await expect(list).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId(`strategy-row-${seeded.strategyId}`)).toBeVisible({ timeout: 20_000 });

    // 从列表展开并点开这条 Executor Session。
    await page.locator(`[data-testid="strategy-row-${seeded.strategyId}"] .dsh-invest-strategy-expand`).click();
    await page.evaluate(async () => {
      const key = Object.keys(localStorage).find((entry) => entry.startsWith('dsh-invest:session-workspace:'));
      const sessionId = key === undefined ? '' : key.slice('dsh-invest:session-workspace:'.length);
      const workspace = key === undefined ? '' : localStorage.getItem(key) ?? '';
      await fetch('/dsh-invest/executor-sessions', { headers: {
        ...(sessionId === '' ? {} : { 'x-dsh-invest-session': sessionId }),
        ...(workspace === '' ? {} : { 'x-dsh-invest-workspace': workspace }),
      } });
    });
    await page.getByTestId(`session-open-${seeded.executorSessionId}`).click({ timeout: 20_000 });

    const stack = page.locator('[data-dsh-invest-page-stack]');
    const shell = page.locator('[data-executor-session-page]');
    await expect(stack).toBeVisible({ timeout: 20_000 });
    const retry = page.getByRole('button', { name: /Retry|重试/i }).first();
    if (await retry.isVisible().catch(() => false)) await retry.click();
    await expect(shell).toBeVisible({ timeout: 25_000 });
    // 没有第一行 PageHeader；返回键在执行会话标题行开头。
    await expect(stack.locator('.dsh-invest-page-header')).toHaveCount(0);
    await expect(stack.locator('[data-session-back]')).toBeVisible();
    // 整页不复用工作区 Header：面包屑/策略与执行会话菜单/待处理徽标都不在页面里。
    await expect(stack.locator('[data-testid="trading-breadcrumb-root"]')).toHaveCount(0);
    await expect(stack.locator('[data-testid="trading-strategy-segment"]')).toHaveCount(0);
    await expect(stack.locator('[data-testid="trading-session-segment"]')).toHaveCount(0);
    /*
     * 左对齐：tablist 的第一个字必须与返回键的按钮盒左缘同一条线；
     * 右对齐：标题行的工具按钮右缘必须与 tablist 右侧动作按钮右缘同一条线。
     * 这两条是「很多地方没有对齐」里最容易被一眼看出来的部分。
     */
    const metrics = await stack.evaluate((root) => {
      const back = root.querySelector('[data-session-back]')!;
      const chat = root.querySelector('[data-chat-trigger]')!;
      const range = document.createRange();
      range.selectNodeContents(chat);
      const download = root.querySelector('[data-header-action="download"]')!;
      const actionButtons = root.querySelectorAll('.dsh-invest-executor-session-tabs-actions .dsh-invest-executor-session-action-button');
      const lastAction = actionButtons[actionButtons.length - 1]!;
      const backBox = back.getBoundingClientRect();
      return {
        // 返回键命中区被有意左移 6px，让 15px 箭头与 tab 文字同一竖线；
        // 这里比较的是箭头的视觉左缘，不是 24px 命中盒。
        backArrowLeft: backBox.left + (backBox.width - 15) / 2,
        tabTextLeft: range.getBoundingClientRect().left,
        downloadRight: download.getBoundingClientRect().right,
        actionRight: lastAction.getBoundingClientRect().right,
      };
    });
    expect(Math.abs(metrics.backArrowLeft - metrics.tabTextLeft)).toBeLessThanOrEqual(2);
    expect(Math.abs(metrics.downloadRight - metrics.actionRight)).toBeLessThanOrEqual(1.5);

    // 底页仍在 DOM 里（保留列表与滚动位置），但已经不可交互。
    await expect(page.locator('.dsh-invest-page-shell').first()).toHaveAttribute('aria-hidden', 'true');
    await page.screenshot({ path: testInfo.outputPath('us29-executor-page.png'), fullPage: true });

    // 同一张真实页面上的三种对话密度：详细展开被折叠的过程，精简只留 high 事件。
    await shell.locator('[data-chat-mode-trigger]').click();
    await page.locator('[data-chat-mode-option="detailed"]').click();
    await expect(shell.locator('[data-chat-fold]')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('us29-chat-detailed.png'), fullPage: true });

    await shell.locator('[data-chat-mode-trigger]').click();
    await page.locator('[data-chat-mode-option="compact"]').click();
    expect(await shell.locator('[data-chat-fold]').count()).toBeGreaterThan(0);
    await page.screenshot({ path: testInfo.outputPath('us29-chat-compact.png'), fullPage: true });

    // 返回键退栈：回到列表，而不是把整页压回 tab 正文。
    await stack.locator('[data-session-back]').click();
    // 退栈不是瞬间消失：AnimatePresence 的退出层还在，页面随后滑出。
    await page.waitForTimeout(70);
    await expect(stack).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('us29-page-exit.png'), fullPage: true });
    await expect(stack).toHaveCount(0, { timeout: 15_000 });
    await expect(list).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us29-back-to-list.png'), fullPage: true });

    // 从策略详情进入：Esc 退栈后应该回到详情。
    await page.getByTestId(`strategy-open-${seeded.strategyId}`).click({ timeout: 20_000 });
    await expect(page.locator('.dsh-invest-strategy-detail')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId(`detail-session-${seeded.executorSessionId}`).click({ timeout: 20_000 });
    await expect(stack).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-executor-session-page]')).toBeVisible({ timeout: 25_000 });
    await page.keyboard.press('Escape');
    await expect(stack).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator('.dsh-invest-strategy-detail')).toBeVisible();
  });
});
