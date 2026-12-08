/**
 * 模板三：一句话出图（营销漏斗第 2 段，1–5 分钟）。
 *
 * 走脚本化模型：模板卡预填 prompt，用户发送后 agent 用 `chart.apply_script` 挂
 * BB 与 MACD、再用 `chart.add_drawing` 画一条线。需要 `DSH_E2E_SCRIPTED_MODEL=1`。
 *
 * 验收：预填 prompt「BB + MACD + 我画的线」→ 当前图表 `chart.json` 里出现
 * 两条指标（BB、MACD）与一条画线。
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { workspaceDir } from '../support/env.ts';
import { openOnboardingTemplates, sendComposer } from './helpers.ts';

const scripted = process.env.DSH_E2E_SCRIPTED_MODEL === '1';
test.skip(!scripted, '需要脚本化模型（DSH_E2E_SCRIPTED_MODEL=1）跑 agent 回合');

test(
  'US-51 模板三：一句话出图（BB + MACD + 一条画线）',
  async ({ page }, testInfo) => {
    const templates = await openOnboardingTemplates(page, 'crypto', 'research');

    const card = templates.getByTestId('onboarding-template-chart');
    await expect(card).toContainText(/一句话出图|One sentence, one chart/);
    await expect(card).toContainText(/BB \+ MACD \+ (我画的线|a line I drew)/);
    await card.click();

    // 预填 prompt 里带三样产出物；发送后 agent 写脚本并挂到图上。
    const composer = page.locator('[data-input-scroll] [contenteditable="true"]');
    await expect(composer).toContainText(/BB \+ MACD/, { timeout: 30_000 });
    await sendComposer(page);

    // 产出：当前图表文档里两条指标与一条画线。
    const slug = await page
      .locator('.dsh-invest-chart-tabs [role="tab"][aria-selected="true"]')
      .getAttribute('data-slug');
    expect(slug, '当前图表 tab 有 slug').toBeTruthy();
    const path = join(workspaceDir(), '.dsh', 'invest', 'charts', slug!, 'chart.json');
    await expect.poll(async () => {
      const doc = JSON.parse(await readFile(path, 'utf8')) as {
        studies?: { title?: string }[];
        drawings?: unknown[];
      };
      const names = (doc.studies ?? []).map((one) => one.title ?? '').join(' ');
      return {
        studies: doc.studies?.length ?? 0,
        hasBb: /bollinger|BB/iu.test(names),
        hasMacd: /macd/iu.test(names),
        drawings: doc.drawings?.length ?? 0,
      };
    }, { timeout: 60_000 }).toMatchObject({ hasBb: true, hasMacd: true, drawings: 1 });

    await page.screenshot({ path: testInfo.outputPath('journey-template-chart.png'), fullPage: true });
  },
);
