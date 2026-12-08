// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 12：真实模型调用 + 进入动态分组自动刷新。
 *
 * 这个用例**必须**有宿主模型凭据：
 *   DSH_E2E_REAL_MODEL=1 DSH_E2E_REUSE_CREDENTIALS=1 \
 *   DSH_E2E_PATH=e2e/packages/watchlist/12-dynamic-model-cycle.spec.ts pnpm run e2e:run
 *
 * 它先用真实模型把一个问句翻译成 SQL 并创建分组，再离开/重新进入这个分组，
 * 证明每次进入都会自动刷新一次；手动刷新也走同一条路径。
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openWatchlist, surface } from '../../support/watchlist.ts';

interface Doc {
  groups: Array<{
    id: string;
    name: string;
    dynamic?: {
      lastRunAt?: number;
      lastStatus?: string;
      sql?: string;
      refreshMode?: 'sql' | 'prompt';
    };
  }>;
  items: Array<{ groupId: string; venue: string; ticker: string }>;
}

function workspaceFile(): string {
  const workspace = process.env.DSH_E2E_WORKSPACE;
  if (workspace === undefined || workspace === '') throw new Error('DSH_E2E_WORKSPACE is not set');
  return join(workspace, '.dsh', 'invest', 'watchlist.json');
}

function readDoc(): Doc {
  return JSON.parse(readFileSync(workspaceFile(), 'utf8')) as Doc;
}

async function chooseDynamic(page: import('@playwright/test').Page, groupId: string): Promise<void> {
  const panel = surface(page);
  const item = panel.locator(`[data-group-id="${groupId}"]`);
  await expect(item).toBeVisible();
  await item.click();
  await expect(panel.getByTestId('dynamic-bar')).toBeVisible();
}

test.describe('US-12 动态分组模型与周期更新', () => {
  test.skip(process.env.DSH_E2E_REAL_MODEL !== '1', '需要真实模型凭据;设置 DSH_E2E_REAL_MODEL=1');
  test.setTimeout(260_000);

  test('真实模型创建分组;进入分组自动跑一次;手动刷新再跑一次', async ({ page }, testInfo) => {
    await openWatchlist(page);
    const panel = surface(page);
    // 新 HOME 的目录是后台预热的；先等 Binance 现货有行，再让模型生成的 SQL 去查。
    await expect.poll(async () => page.evaluate(async () => {
      const response = await fetch('/dsh-invest/catalog/slots');
      const body = await response.json() as { slots?: Array<{ id?: string; rows?: number }> };
      return body.slots?.find((slot) => slot.id === 'binance:spot')?.rows ?? 0;
    }), { timeout: 150_000, intervals: [1_000] }).toBeGreaterThan(0);

    // 1. 用真实宿主模型创建动态分组。
    await panel.getByTestId('group-create').click();
    await page.getByRole('menuitem', { name: /动态|dynamic/i }).click();
    const dialog = page.getByTestId('dynamic-dialog');
    await expect(dialog).toBeVisible();

    await dialog.getByTestId('dynamic-prompt').fill('从币安现货里选出代号为 BTC/USDT、ETH/USDT 的标的');
    // 模型是一个宿主 Menu:按供应商分组,优先选有凭据的 deepseek-account 那一组。
    const model = dialog.getByTestId('dynamic-model');
    await expect(model).toBeEnabled({ timeout: 15_000 });
    await model.click();
    const menu = page.getByRole('menu');
    const accountHeading = menu.getByText('deepseek-account', { exact: true });
    if (await accountHeading.count()) {
      await accountHeading.locator('xpath=following-sibling::div[1]//button[@role="menuitem"]').first().click();
    } else {
      await menu.getByRole('menuitem').first().click();
    }
    await expect(page.getByTestId('dynamic-create')).toBeEnabled({ timeout: 60_000 });
    await page.getByTestId('dynamic-create').click();
    await expect(dialog).toBeHidden({ timeout: 120_000 });

    await expect(panel.getByTestId('dynamic-bar')).toBeVisible();
    const afterCreate = readDoc();
    const group = afterCreate.groups.find((one) => one.dynamic !== undefined);
    expect(group).toBeDefined();
    expect(group!.dynamic?.lastStatus).toBe('ok');
    expect(group!.name.trim().length).toBeGreaterThan(0);
    expect(group!.dynamic?.sql).toContain('screen_instrument');
    expect(afterCreate.items.filter((item) => item.groupId === group!.id).length).toBeGreaterThan(0);

    // 2. sql 路径：离开再重新进入会自动刷新一次。
    const sqlDoc = readDoc();
    const sqlGroup = sqlDoc.groups.find((one) => one.id === group!.id)!;
    sqlGroup.dynamic = { ...sqlGroup.dynamic, refreshMode: 'sql' };
    writeFileSync(workspaceFile(), `${JSON.stringify(sqlDoc, null, 2)}\n`);
    const afterSql = sqlGroup.dynamic.lastRunAt ?? 0;
    await page.reload();
    await openWatchlist(page);
    await chooseDynamic(page, group!.id);
    await expect.poll(() => readDoc().groups.find((one) => one.id === group!.id)?.dynamic?.lastRunAt ?? 0, {
      timeout: 90_000,
      intervals: [1_000],
    }).toBeGreaterThan(afterSql);

    // 3. prompt 路径：进入不自动刷新，只能手动点第四行的刷新按钮。
    const promptDoc = readDoc();
    const promptGroup = promptDoc.groups.find((one) => one.id === group!.id)!;
    promptGroup.dynamic = { ...promptGroup.dynamic, refreshMode: 'prompt' };
    writeFileSync(workspaceFile(), `${JSON.stringify(promptDoc, null, 2)}\n`);
    const afterAuto = promptGroup.dynamic.lastRunAt ?? 0;
    await page.reload();
    await openWatchlist(page);
    await chooseDynamic(page, group!.id);
    await page.waitForTimeout(2_000);
    expect(readDoc().groups.find((one) => one.id === group!.id)?.dynamic?.lastRunAt ?? 0).toBe(afterAuto);
    await panel.getByTestId('dynamic-refresh').click();
    await expect(panel.getByTestId('dynamic-refresh')).toBeEnabled({ timeout: 120_000 });
    await expect.poll(() => readDoc().groups.find((one) => one.id === group!.id)?.dynamic?.lastRunAt ?? 0, {
      timeout: 120_000,
      intervals: [1_000],
    }).toBeGreaterThan(afterAuto);

    await page.screenshot({ path: testInfo.outputPath('us12-dynamic-model-cycle.png') });
  });
});
