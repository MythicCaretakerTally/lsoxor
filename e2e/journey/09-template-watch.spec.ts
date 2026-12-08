// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 模板一：盯住一只票（营销漏斗第 2 段，1–5 分钟）。
 *
 * 走脚本化模型：模板卡把 prompt 预填进输入框，用户发送后 agent 把 600519 的
 * 日线画出来、加一条 MA，并按「跌穿现价 3%」建一条价格预警。需要
 * `DSH_E2E_SCRIPTED_MODEL=1`（CI 的 journey 套件已带）。
 *
 * 验收：cn 画像 → 模板卡 → 600519 日线 + 一条均线 → 我的 → 价格预警里有这条
 * 等待中的预警；`onboarding.json` 的 `templates` 记住已跑过的卡。
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { dshHome, workspaceDir } from '../support/env.ts';
import { openOnboardingTemplates, sendComposer } from './helpers.ts';

const scripted = process.env.DSH_E2E_SCRIPTED_MODEL === '1';
test.skip(!scripted, '需要脚本化模型（DSH_E2E_SCRIPTED_MODEL=1）跑 agent 回合');

test(
  'US-49 模板一：盯住一只票（600519 日线 + MA，价格预警等待中）',
  async ({ page }, testInfo) => {
    const templates = await openOnboardingTemplates(page, 'cn', 'watch');

    // 卡面只写标题、一句话、耗时与产出物名称。
    const card = templates.getByTestId('onboarding-template-watch');
    await expect(card).toContainText(/盯住一只票|Watch one name/);
    await expect(card).toContainText(/跌破价就叫我|Ping me when it breaks the price/);
    await card.click();

    // 先等图挂载：agent 紧接着 apply_script，未挂载时图会报「studies 没有恢复」。
    await expect(page.locator('.dsh-invest-chart-canvas canvas').first()).toBeVisible({ timeout: 30_000 });

    // 卡片只准备 prompt；发送后才由 agent 落图与建预警。
    const composer = page.locator('[data-input-scroll] [contenteditable="true"]');
    await expect(composer).toContainText('600519', { timeout: 30_000 });
    await expect(composer).toContainText('3%');
    await sendComposer(page);

    // 产出 1：图表是 600519 日线 + 一条均线。
    const slug = await page
      .locator('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]')
      .getAttribute('data-slug');
    expect(slug, '当前图表 tab 有 slug').toBeTruthy();
    const chartPath = join(workspaceDir(), '.dsh', 'invest', 'charts', slug!, 'chart.json');
    await expect.poll(async () => {
      try {
        const doc = JSON.parse(await readFile(chartPath, 'utf8')) as { timeframe?: string };
        return doc.timeframe;
      } catch {
        return undefined;
      }
    }, { timeout: 60_000 }).toBe('D');
    await expect.poll(async () => {
      try {
        const doc = JSON.parse(await readFile(chartPath, 'utf8')) as { studies?: unknown[] };
        return doc.studies?.length ?? 0;
      } catch {
        return 0;
      }
    }, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
    const chart = JSON.parse(await readFile(chartPath, 'utf8')) as { symbol?: string };
    expect(chart.symbol ?? '').toContain('600519');

    // 产出 2：「我的 → 价格预警」里多一条等待中的预警。
    await page.locator('.dsh-invest-nav-item[data-nav-id="me"]').click();
    await page.locator('.dsh-invest-me-row[data-entry-id="price-alerts"]').click();
    const alertPage = page.getByTestId('price-alert-page');
    await expect(alertPage).toBeVisible({ timeout: 20_000 });
    const row = alertPage.locator('[data-testid="price-alert-row"]').filter({ hasText: '600519' }).first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    await expect(row).toHaveAttribute('data-status', /active|starting/, { timeout: 60_000 });
    await expect(row).toContainText(/1h|1 小时|1 hour/);

    // 状态落盘：templates 记住已跑过的卡，重开不再出现模板屏。
    const home = dshHome();
    expect(home, '需要 DSH_E2E_HOME 读 onboarding.json').toBeTruthy();
    const state = JSON.parse(await readFile(join(home!, 'invest', 'onboarding.json'), 'utf8')) as {
      templates?: string[];
    };
    expect(state.templates).toContain('watch');

    await page.screenshot({ path: testInfo.outputPath('journey-template-watch.png'), fullPage: true });
  },
);
