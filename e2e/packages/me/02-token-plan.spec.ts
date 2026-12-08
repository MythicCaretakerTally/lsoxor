// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * US-96 Token Plan:未登录 → 登录 → 余额/模型 → 宿主模型选择器。
 *
 * 上游是 `e2e/fixtures/mock-token-plan.mjs` 起的本地 new-api 替身;这条故事
 * 不打真实站点。桌面走一遍完整链路,390px 再走一遍界面链路,并量条目状态
 * 是否单行截断、详情页是否横向溢出。
 *
 * @module e2e/packages/me/02-token-plan
 */

import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  TOKEN_PLAN_MODELS,
  TOKEN_PLAN_PASSWORD,
  TOKEN_PLAN_USERNAME,
} from '../../fixtures/mock-token-plan.mjs';
import { meSurface, openMe } from '../../support/me.ts';

/** 打开「我的」并压入 Token Plan 详情页。 */
async function openTokenPlan(page: Page): Promise<{ row: Locator; stack: Locator }> {
  await openMe(page);
  const row = meSurface(page).locator('.dsh-invest-me-row[data-entry-id="token-plan"]');
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  const stack = page.locator('.dsh-invest-page-stack').last();
  await expect(stack).toBeVisible({ timeout: 20_000 });
  return { row, stack };
}

/** 上一个故事可能留下了登录态;从详情页退出后回到列表。 */
async function ensureSignedOut(page: Page): Promise<void> {
  await openMe(page);
  const row = meSurface(page).locator('.dsh-invest-me-row[data-entry-id="token-plan"]');
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  const stack = page.locator('.dsh-invest-page-stack').last();
  await expect(stack).toBeVisible({ timeout: 20_000 });
  const signOut = stack.getByRole('button', { name: /^(Sign out|退出)$/ });
  if (await signOut.isVisible().catch(() => false)) {
    await signOut.click();
    await expect(stack.getByTestId('token-plan-sign-in')).toBeVisible({ timeout: 20_000 });
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 10_000 });
}

test.describe('US-96 Token Plan 登录后余额与模型进宿主选择器', () => {
  test('桌面:未登录看条目,登录后见余额与模型,模型进入宿主选择器', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await ensureSignedOut(page);

    const { row, stack } = await openTokenPlan(page);
    await expect(row).toContainText(/登录后可用模型|Sign in to use models/);
    await expect(stack.getByTestId('token-plan-sign-in')).toBeVisible();
    await expect(stack.getByTestId('token-plan-web-register')).toHaveAttribute('href', /\/sign-up$/);
    await expect(stack.locator('#dsh-invest-ai-username')).toHaveCount(0);

    // 弹窗只收用户名/密码;注册在站点完成,弹窗底部只给链接。
    await stack.getByTestId('token-plan-sign-in').click();
    const dialog = page.getByRole('dialog', { name: /Token Plan/ });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('tab')).toHaveCount(0);
    await expect(dialog.getByLabel(/邮箱|Email/)).toHaveCount(0);
    await expect(dialog.getByTestId('token-plan-dialog-web-register')).toHaveAttribute('href', /\/sign-up$/);
    const password = dialog.getByLabel(/密码|Password/);
    await expect(password).toHaveAttribute('type', 'password');
    await dialog.getByRole('button', { name: /显示密码|Show password/ }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await dialog.getByRole('button', { name: /隐藏密码|Hide password/ }).click();
    await expect(password).toHaveAttribute('type', 'password');
    await page.waitForTimeout(450);
    await dialog.screenshot({ path: testInfo.outputPath('token-plan-login-dialog.png') });
    await dialog.getByLabel(/用户名|Username/).fill(TOKEN_PLAN_USERNAME);
    await dialog.getByLabel(/密码|Password/).fill(TOKEN_PLAN_PASSWORD);
    await dialog.getByRole('button', { name: /^(登录|Sign in)$/ }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });

    await expect(stack).toContainText('$12.40', { timeout: 30_000 });
    await expect(stack).toContainText('$3.20');
    await expect(stack.locator('.dsh-invest-ai-models')).toContainText(TOKEN_PLAN_MODELS[0], { timeout: 30_000 });
    await expect(stack.locator('.dsh-invest-ai-models')).toContainText(TOKEN_PLAN_MODELS[1]);
    await expect(stack.locator('.dsh-invest-ai-section-note').last()).toContainText('3');
    await expect(stack).toContainText('sk-••••••••••••cdef');
    await expect(stack).toContainText('Pro', { timeout: 30_000 });
    await expect(stack.getByRole('button', { name: /Renew with balance|用余额续期/ })).toBeVisible({ timeout: 30_000 });
    await expect(stack.getByTestId('token-plan-site')).toHaveAttribute('href', /^http/);
    await expect(stack.getByTestId('token-plan-recharge')).toHaveAttribute('href', /\/wallet$/);
    await page.getByText(/Could not save chart appearance|Drawings not saved|外观设置未能保存/).waitFor({ state: 'hidden', timeout: 8_000 }).catch(() => undefined);
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('token-plan-desktop.png'), fullPage: true });

    // 模型选择器:宿主自己画的目录里出现本 provider 的模型。
    const trigger = page.getByRole('button', { name: /Select model|选择模型/ }).first();
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await trigger.click();
    // 有的宿主版本先给一个 Model / Effort 根菜单;当前版本直接列出模型。
    const modelCell = page.getByRole('menuitem', { name: /^(Model|模型)$/ });
    if (await modelCell.count() > 0) await modelCell.first().click();
    const providerModel = page.locator(`[data-provider-id="dsh-invest-ai"][data-model-id="${TOKEN_PLAN_MODELS[1]}"]`);
    await expect(providerModel).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('dsh-invest Token Plan').last()).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('token-plan-models.png'), fullPage: true });
    await page.keyboard.press('Escape');
  });

  test.describe('390px', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('手机:条目状态单行截断,详情页与登录弹窗可用', async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await ensureSignedOut(page);

      const { row, stack } = await openTokenPlan(page);
      await expect(stack.getByTestId('token-plan-sign-in')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 10_000 });

      const status = row.locator('.dsh-invest-me-row-status-text');
      const compact = await status.evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          whiteSpace: style.whiteSpace,
          overflow: style.overflow,
          textOverflow: style.textOverflow,
          lineHeight: Number.parseFloat(style.lineHeight),
          height: node.getBoundingClientRect().height,
        };
      });
      expect(compact.whiteSpace).toBe('nowrap');
      expect(compact.textOverflow).toBe('ellipsis');
      expect(compact.overflow).toBe('hidden');
      expect(compact.height).toBeLessThanOrEqual(compact.lineHeight * 1.5 + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath('token-plan-mobile-list.png'), fullPage: true });

      const opened = await openTokenPlan(page);
      await opened.stack.getByTestId('token-plan-sign-in').click();
      const dialog = page.getByRole('dialog', { name: /Token Plan/ });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('tab')).toHaveCount(0);
      await expect(dialog.getByTestId('token-plan-dialog-web-register')).toHaveAttribute('href', /\/sign-up$/);
      const card = await dialog.boundingBox();
      expect(card).not.toBeNull();
      expect(card?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect(card?.y ?? -1).toBeGreaterThanOrEqual(0);
      expect((card?.x ?? 0) + (card?.width ?? 0)).toBeLessThanOrEqual(390);
      expect((card?.y ?? 0) + (card?.height ?? 0)).toBeLessThanOrEqual(844);
      const inputFont = await dialog.getByLabel(/用户名|Username/).evaluate((node) => getComputedStyle(node).fontSize);
      expect(inputFont).toBe('16px');
      await page.waitForTimeout(450);
      await page.screenshot({ path: testInfo.outputPath('token-plan-mobile-dialog.png'), fullPage: true });

      await dialog.getByLabel(/用户名|Username/).fill(TOKEN_PLAN_USERNAME);
      await dialog.getByLabel(/密码|Password/).fill(TOKEN_PLAN_PASSWORD);
      await dialog.getByRole('button', { name: /^(登录|Sign in)$/ }).click();
      await expect(dialog).toBeHidden({ timeout: 30_000 });
      await expect(opened.stack).toContainText('$12.40', { timeout: 30_000 });
      await expect(opened.stack.locator('.dsh-invest-ai-models')).toContainText(TOKEN_PLAN_MODELS[0], { timeout: 30_000 });
      await expect(opened.stack).toContainText('Pro', { timeout: 30_000 });
      await expect(opened.stack.getByRole('button', { name: /Renew with balance|用余额续期/ })).toBeVisible({ timeout: 30_000 });
      await expect(opened.stack).toContainText('sk-••••••••••••cdef');
      const detailOverflow = await opened.stack.locator('.dsh-invest-ai-page').evaluate((node) => node.scrollWidth - node.clientWidth);
      expect(detailOverflow).toBeLessThanOrEqual(0);
      await page.waitForTimeout(450);
      await opened.stack.screenshot({ path: testInfo.outputPath('token-plan-mobile-detail.png') });

      // 关掉详情页:登录后的余额行在手机上仍然只占一行。
      await page.keyboard.press('Escape');
      await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 10_000 });
      const signedStatus = opened.row.locator('.dsh-invest-me-row-status-text');
      await expect(signedStatus).toContainText('$12.40');
      const signedCompact = await signedStatus.evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          whiteSpace: style.whiteSpace,
          textOverflow: style.textOverflow,
          lineHeight: Number.parseFloat(style.lineHeight),
          height: node.getBoundingClientRect().height,
        };
      });
      expect(signedCompact.whiteSpace).toBe('nowrap');
      expect(signedCompact.textOverflow).toBe('ellipsis');
      expect(signedCompact.height).toBeLessThanOrEqual(signedCompact.lineHeight * 1.5 + 1);
      await page.screenshot({ path: testInfo.outputPath('token-plan-mobile-list-signed-in.png'), fullPage: true });
    });
  });

  test('Turnstile: 挑战页回调后完成登录，模型进入页面', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const base = process.env.DSH_E2E_TOKEN_PLAN_BASE_URL;
    test.skip(base === undefined || base === '', '需要本地 token plan 替身');
    const control = await fetch(`${base}/__mock/turnstile`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    expect(control.ok).toBe(true);

    await ensureSignedOut(page);
    const { stack } = await openTokenPlan(page);
    await expect(stack).toContainText(/登录后可用模型|Sign in to use models/);
    // 站点开关在线改:刷新一次会重新读 /api/status,不需要重启宿主。
    await Promise.all([
      page.waitForResponse((response) => response.url().includes('/dsh-invest-ai/refresh')),
      stack.getByRole('button', { name: /^(Refresh|刷新)$/ }).click(),
    ]);
    await stack.getByTestId('token-plan-sign-in').click();
    const dialog = page.getByRole('dialog', { name: /Token Plan/ });
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(250);
    await dialog.screenshot({ path: testInfo.outputPath('token-plan-turnstile-form.png') });
    await dialog.getByLabel(/用户名|Username/).fill(TOKEN_PLAN_USERNAME);
    await dialog.getByLabel(/密码|Password/).fill(TOKEN_PLAN_PASSWORD);
    await dialog.getByRole('button', { name: /^(登录|Sign in)$/ }).click();

    const pending = dialog.getByTestId('token-plan-turnstile');
    await expect(pending).toBeVisible();
    await expect(dialog.getByTestId('token-plan-turnstile-open')).toHaveAttribute('href', /\/turnstile\.html\?redirect=/);
    await page.waitForTimeout(450);
    await dialog.screenshot({ path: testInfo.outputPath('token-plan-turnstile.png') });

    const challengeUrl = await dialog.getByTestId('token-plan-turnstile-open').getAttribute('href');
    expect(challengeUrl).toBeTruthy();
    const popup = await page.context().newPage();
    await popup.goto(challengeUrl ?? '');
    await popup.waitForURL(/127\.0\.0\.1/, { timeout: 20_000 }).catch(() => undefined);
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(stack).toContainText('$12.40', { timeout: 30_000 });
    await expect(stack.locator('.dsh-invest-ai-models')).toContainText(TOKEN_PLAN_MODELS[0], { timeout: 30_000 });
    await expect(stack).toContainText('sk-••••••••••••cdef');
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('token-plan-turnstile-done.png'), fullPage: true });
    await popup.close().catch(() => undefined);
  });
});
