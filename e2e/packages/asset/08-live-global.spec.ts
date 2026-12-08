// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：实盘执行会话是全机唯一的 `live`，数据落在 `~/.dsh/invest/live`。
 *
 * 隔离 DSH_HOME 里写一张已连接的 live 账户卡（执行器用 Binance 的现货 live 工厂），
 * 点「实盘」后应当创建固定 id `live` 的会话，页面能打开，库在临时 DSH_HOME 下。
 */

import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { assetsSurface, openAssets } from './helpers.ts';

test.describe('US-9 全局实盘会话', () => {
  test('创建后落在 DSH_HOME/invest/live，执行会话页能打开', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => { errors.push(error.message); });
    const home = process.env.DSH_E2E_HOME;
    if (home === undefined || home === '') throw new Error('DSH_E2E_HOME is not set');
    const invest = join(home, 'invest');
    await mkdir(invest, { recursive: true });
    await writeFile(join(invest, 'accounts.json'), `${JSON.stringify({
      schemaVersion: 1,
      revision: 1,
      accounts: [{
        id: 'e2e-live-spot',
        label: 'E2E Live Spot',
        executorId: 'live:binance:spot',
        mode: 'live',
        defaultRiskRuleId: 'human-approval',
        connectionId: 'e2e-live',
        state: 'connected',
        createdAt: 1,
        updatedAt: 1,
      }],
    }, null, 2)}\n`, 'utf8');

    await openAssets(page);
    const surface = assetsSurface(page);
    const post = page.waitForResponse((response) =>
      response.url().includes('/trading/live-session') && response.request().method() === 'POST');
    await surface.locator('.dsh-invest-asset-live-button').click();
    const created = await post;
    expect(created.status()).toBe(200);
    const body = await created.json() as { reused: boolean };
    expect(body.reused).toBe(false);

    await expect(page.locator('.dsh-invest-session-page')).toBeVisible({ timeout: 20_000 });
    // 实盘没有 Stop。
    await expect(page.getByRole('button', { name: /Stop|停止/ })).toHaveCount(0);
    await expect(errors, errors.join('\n')).toEqual([]);
    expect((await stat(join(home, 'invest', 'live', 'session.sqlite'))).isFile()).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('us9-live-global.png'), fullPage: true });
  });

  test('再次打开时复用同一条运行中的会话', async ({ page }) => {
    test.setTimeout(120_000);
    await openAssets(page);
    const surface = assetsSurface(page);
    const button = surface.locator('.dsh-invest-asset-live-button');
    await expect(button).toHaveAttribute('data-state', 'running', { timeout: 20_000 });

    const post = page.waitForResponse((response) =>
      response.url().includes('/trading/live-session') && response.request().method() === 'POST');
    await button.click();
    const created = await post;
    expect(created.status()).toBe(200);
    const body = await created.json() as { reused: boolean };
    expect(body.reused).toBe(true);
    await expect(page.locator('.dsh-invest-session-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Stop|停止/ })).toHaveCount(0);
  });
});
