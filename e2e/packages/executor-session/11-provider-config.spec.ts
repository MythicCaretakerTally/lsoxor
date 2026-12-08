// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 18：在「图表 → 设置 → 提供商配置」里改一个 API Key。
 *
 * 这条故事证明：
 *  1. provider 注册的配置出现在图表设置里（和插件详情页共用同一份 ProviderConfigEditor）；
 *  2. 保存后界面只留掩码，完整值不回显，已配置的字段立刻高亮；
 *  3. 值写进**全局凭据域**（临时 DSH_HOME 的 `.credentials.yaml`），不产生工作区凭据文件；
 *  4. 工作区 `.env` 的读取优先级高于启动环境/全局凭据。
 */

import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openProviderSettings, unique } from '../../support/trading.ts';

test.describe('US-18 提供商配置写入全局凭据域', () => {
  test('保存 Kraken Key：界面高亮已配置，值进全局凭据域', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openProviderSettings(page);

    /*
     * CCXT 的几百个交易所都在选择器里：发现完成后刷新一次，确认选项数量确实
     * 长过了 curated 的五个。这一步也证明「不是把几百张卡一次画出来」——
     * 未配置的只在选择器里，列表只画已配置项。
     */
    await page.getByTestId('provider-config-refresh').click();
    const trigger = page.getByTestId('provider-config-picker-trigger');
    await trigger.click();
    // 选择器里是全部 provider（含 CCXT 长尾），不是只有 curated 的五个。
    await expect.poll(async () => page.getByRole('option').count(), { timeout: 30_000 }).toBeGreaterThan(50);
    await page.getByTestId('provider-config-search').fill('kraken');
    await page.getByTestId('provider-config-picker-option-ccxt-kraken').click();

    const apiKey = unique('e2e-kraken-key');
    const apiSecret = `${unique('e2e-kraken-secret')}-suffix`;
    const keyInput = page.getByTestId('provider-config-form-apiKey');
    const secretInput = page.getByTestId('provider-config-form-apiSecret');
    await expect(keyInput).toBeVisible();
    await keyInput.fill(apiKey);
    await secretInput.fill(apiSecret);
    await page.getByTestId('provider-config-form-save').click();

    await expect(page.getByTestId('provider-config-form-notice')).toContainText(/已保存|Saved/);
    // 表单里的密码框清空，占位符只给掩码；完整值不在页面文字里。
    await expect(keyInput).toHaveValue('');
    await expect(keyInput).toHaveAttribute('placeholder', /••••/);
    // 保存返回后不刷新页面：字段立刻变成已配置高亮，状态行也换过来。
    await expect(keyInput).toHaveAttribute('data-configured', 'true');
    await expect(page.getByTestId('provider-config-form-apiKey-configured')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('us18-provider-config-saved-form.png'), fullPage: true });
    const card = page.getByTestId('provider-config-card-ccxt-kraken');
    await expect(card).toBeVisible();
    await expect(card).toContainText(/CCXT · Kraken/);
    await expect(card).toContainText(/••••/);
    expect(await page.locator('[data-testid="provider-config"]').innerText()).not.toContain(apiSecret);

    // 全局凭据域：临时 DSH_HOME 下的 .credentials.yaml。
    const home = process.env.DSH_E2E_HOME;
    if (home === undefined || home === '') throw new Error('DSH_E2E_HOME is not set');
    const credentialsPath = join(home, '.credentials.yaml');
    let text = '';
    for (let attempt = 0; attempt < 25; attempt += 1) {
      try {
        text = await readFile(credentialsPath, 'utf8');
        if (text.includes(apiKey)) break;
      } catch {
        /* 文件可能还没落盘；等一拍再读。 */
      }
      await page.waitForTimeout(200);
    }
    expect(text).toContain(apiKey);
    expect(text).toContain(apiSecret);

    // 不再有工作区凭据文件。
    const workspace = process.env.DSH_E2E_WORKSPACE;
    if (workspace === undefined || workspace === '') throw new Error('DSH_E2E_WORKSPACE is not set');
    await expect(readFile(join(workspace, '.dsh', 'invest', 'provider-credentials.json'), 'utf8'))
      .rejects.toMatchObject({ code: 'ENOENT' });

    // 已配置卡片在表单下方：滚到它，证明「默认折叠 + 只在已配置列表里出现」。
    const configured = page.getByTestId('provider-config-configured');
    await configured.scrollIntoViewIfNeeded();
    await expect(configured).toContainText(/CCXT · Kraken/);
    await page.screenshot({ path: testInfo.outputPath('us18-provider-config-configured.png'), fullPage: true });

  });

  test('工作区 .env 的 Token 优先于启动环境/全局凭据', async ({ page }) => {
    test.setTimeout(180_000);
    const workspace = process.env.DSH_E2E_WORKSPACE;
    if (workspace === undefined || workspace === '') throw new Error('DSH_E2E_WORKSPACE is not set');
    const envPath = join(workspace, '.env');
    const workspaceToken = 'workspace-token-WS99';
    await writeFile(envPath, `LIXINGER_TOKEN=${workspaceToken}\n`, 'utf8');
    try {
      const panel = await openProviderSettings(page);
      await panel.getByTestId('provider-config-refresh').click();
      await panel.getByTestId('provider-config-picker-trigger').click();
      await page.getByTestId('provider-config-search').fill('lixinger');
      await page.getByTestId('provider-config-picker-option-lixinger').click();
      const input = panel.getByTestId('provider-config-form-token');
      await expect(input).toHaveAttribute('data-configured', 'true');
      await expect(input).toHaveAttribute('placeholder', /••••WS99/);
      await expect(panel.getByTestId('provider-config-form-token-configured')).toBeVisible();
    } finally {
      await rm(envPath, { force: true });
    }
  });
});
