// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：资产页右上角的「实盘」按钮。
 *
 * 隔离工作区没有已连接的 live 交易所；点击后宿主回 `no-live-accounts`，
 * 页面用宿主弹窗给出可读说明，按钮回到可点状态。
 */

import { expect, test } from '@playwright/test';
import { assetsSurface, openAssets } from './helpers.ts';

test.describe('US-7 资产页实盘入口', () => {
  test('没有已连接的 live 交易所时，点「实盘」给可读说明且不炸页', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => { errors.push(error.message); });

    await openAssets(page);
    const surface = assetsSurface(page);
    const button = surface.getByTestId('asset-live-button');
    await expect(button).toBeVisible({ timeout: 20_000 });
    await expect(button).toContainText(/实盘|Live/);
    await expect(button).toHaveAttribute('data-state', 'idle');

    const post = page.waitForResponse((response) =>
      response.url().includes('/trading/live-session') && response.request().method() === 'POST');
    await button.click();
    const response = await post;
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'no-live-accounts' });

    // 打开失败落在宿主弹窗里（portal 到 body），不是页内批注。
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toContainText(/打开实盘失败|Failed to open the live session/);
    await expect(dialog).toContainText(/没有已连接的 live 交易所|No live exchange is connected/);
    await expect(surface.getByTestId('asset-live-error')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: /重试|Retry/ })).toBeVisible();

    // 截图要在状态稳定之后、关闭之前：要证明的是这只弹窗。入场动画落定再拍，
    // 否则卡片停在半透明的一帧上。
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath('us7-live-dialog.png') });

    // 「关闭」收起说明后按钮仍可点。
    await dialog.getByRole('button', { name: /关闭|Close/ }).last().click();
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeEnabled();
    await expect(errors, errors.join('\n')).toEqual([]);
  });
});

test.describe('US-7 实盘被另一个实例持有', () => {
  /*
   * 真实的两宿主冲突在本套件里造不出来（隔离 HOME 只有一台宿主），所以在 HTTP
   * 边界上固定两条响应：普通打开回 409 `live-session-locked`，带 force 的再回
   * 200。它证明的是界面接线——弹窗给「强制接管」、点击真的把 force 发出去、
   * 成功后压执行会话整页。
   */
  test('锁被另一个实例持有时，弹窗里的强制接管会带 force 再请求', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const bodies: Array<{ force?: boolean }> = [];
    await openAssets(page);
    await page.route('**/dsh-invest/trading/live-session', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = JSON.parse(route.request().postData() ?? '{}') as { force?: boolean };
      bodies.push(body);
      if (body.force === true) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, reused: true, tookOver: true }),
        });
        return;
      }
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'live-session-locked',
          message: '服务端中文兜底（界面应自己组织句子）。',
          owner: { host: 'this-host', pid: 123, local: true },
        }),
      });
    });

    await page.getByTestId('asset-live-button').click();
    const dialog = page.getByRole('dialog', { name: /in use by another instance|被另一个实例占用/ });
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toContainText(/强制接管|Take over/);
    // 先说明情况（含 pid），再说明接管会做什么；E2E 默认英文，不显示中文兜底。
    await expect(dialog).toContainText(/process 123|进程 123/);
    await expect(dialog).toContainText(/Another DSH instance|另一个 DSH 实例/);
    await expect(dialog).toContainText(/If that instance is no longer in use|如果那个实例已经不用了/);
    await expect(dialog).not.toContainText('服务端中文兜底');
    await expect(dialog.getByRole('button', { name: /强制接管|Take over/ })).toBeVisible();
    // 入场动画落定再拍，否则卡片停在半透明的一帧上。
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath('us7-live-force-dialog.png') });

    await dialog.getByRole('button', { name: /强制接管|Take over/ }).click();
    await expect.poll(() => bodies).toContainEqual(expect.objectContaining({ force: true }));
    await expect(page.locator('[data-dsh-invest-page-stack]')).toHaveCount(1, { timeout: 20_000 });
    /*
     * POST 是替身成功，服务端没有真的 live 会话；整页读出会失败并弹它自己的
     * 「Could not read the executor session」。这条故事只证明锁定弹窗关掉、整页压上了。
     */
    await expect(dialog).toHaveCount(0);
  });
});
