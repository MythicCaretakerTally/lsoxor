// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 模板二：先纸面盘跑一周（营销漏斗第 3 段，5–30 分钟）。
 *
 * 走脚本化模型：模板卡把 prompt 预填进输入框，用户按发送后 agent 建策略、起
 * paper 执行会话。需要 `DSH_E2E_SCRIPTED_MODEL=1`（CI 的 journey 套件已带）。
 *
 * 验收：crypto 画像 → 模板卡 → BTC/USDT 策略 → paper 会话运行中，且
 * `.dsh/invest/executor-sessions/<session-id>/session.sqlite` 里那条会话是 paper、绑着这条策略。
 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from '@playwright/test';
import { workspaceDir } from '../support/env.ts';
import { openOnboardingTemplates, sendComposer } from './helpers.ts';

const scripted = process.env.DSH_E2E_SCRIPTED_MODEL === '1';
test.skip(!scripted, '需要脚本化模型（DSH_E2E_SCRIPTED_MODEL=1）跑 agent 回合');

test(
  'US-50 模板二：先纸面盘跑一周（paper 会话运行中，会话落盘）',
  async ({ page }, testInfo) => {
    const templates = await openOnboardingTemplates(page, 'crypto', 'paper-trade');

    await page.screenshot({ path: testInfo.outputPath('journey-templates.png'), fullPage: true });
    const card = templates.getByTestId('onboarding-template-paper');
    await expect(card).toContainText(/先纸面盘跑一周|Paper-trade for a week/);
    await expect(card).toContainText(/不动真钱|No real money/);
    await card.click();

    // 模板只预填 prompt；发送后才由 agent 建策略与执行会话。
    const composer = page.locator('[data-input-scroll] [contenteditable="true"]');
    await expect(composer).toContainText('paper', { timeout: 30_000 });
    await sendComposer(page);

    // 产出：执行会话运行中，交易页能读出权益。
    const shell = page.locator('[data-session-shell]');
    await expect(shell).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: /Stop executor session|停止执行会话/ }).first()).toBeVisible();
    await page.locator('[data-view-tab="trade"]').click();
    await expect(page.locator('[data-view-tab="trade"]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-kpi="equity"]')).toBeVisible();

    // 判定：会话日志里有一条 paper 会话，绑的是 agent 按模板建的策略。
    const sessionsRoot = join(workspaceDir(), '.dsh', 'invest', 'executor-sessions');
    const databases = readdirSync(sessionsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(sessionsRoot, entry.name, 'session.sqlite'))
      .filter((file) => existsSync(file));
    const headers = databases.flatMap((database) => {
      const db = new DatabaseSync(database, { readOnly: true });
      try {
        const rows = db.prepare('SELECT header FROM session').all() as readonly { readonly header?: string }[];
        return rows.map((row) => JSON.parse(row.header ?? '{}') as {
          readonly purpose?: string;
          readonly strategy?: { readonly strategyId?: string };
          readonly accounts?: readonly Record<string, unknown>[];
        });
      } finally {
        db.close();
      }
    });
    const created = headers.find((header) => header.strategy?.strategyId === 'strat_template_paper');
    expect(created, 'agent 建的策略有一条执行会话').toBeDefined();
    expect(created?.purpose).toBe('strategy');
    expect(created?.accounts?.[0]?.['mode']).toBe('paper');
    expect(created?.accounts?.[0]?.['executorId']).toBe('paper:binance:linear-usdt');
    expect(created?.accounts?.[0]?.['instruments']).toContain('BTC/USDT');

    await page.screenshot({ path: testInfo.outputPath('journey-template-paper.png'), fullPage: true });
  },
);
