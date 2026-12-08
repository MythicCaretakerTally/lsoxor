// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事:手机上点左上角头像,在登录/注册弹窗里完成登录。
 *
 * 390×844 触摸屏是主档:宿主 `Modal` 只给到 342px 卡片、294px 正文。判据是
 * 「正文里的主操作整宽、输入框 16px(iOS 聚焦不放大)、触控目标不低于 40px」,
 * 以及注册入口在 320 回归档仍留在视口里。桌面的表单宽度是 332px,不会进窄档。
 */

import { expect, test } from '@playwright/test';
import { TOKEN_PLAN_PASSWORD, TOKEN_PLAN_USERNAME } from '../../fixtures/mock-token-plan.mjs';
import { openHome } from '../../support/home.ts';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

/** 量一次弹窗里表单的几何与输入样式。 */
async function measure(page: import('@playwright/test').Page): Promise<{
  card: number;
  body: number;
  inputHeight: number;
  inputFont: number;
  submitHeight: number;
  registerHeight: number;
  registerBorder: number;
  overflowX: number;
  bodyOverflowX: number;
}> {
  return await page.evaluate(() => {
    const rect = (selector: string): DOMRect | undefined =>
      document.querySelector(selector)?.getBoundingClientRect();
    const style = (selector: string): CSSStyleDeclaration | undefined => {
      const element = document.querySelector(selector);
      return element === null ? undefined : getComputedStyle(element);
    };
    const body = document.querySelector('.dsh-invest-ai-dialog-body');
    return {
      card: rect('.dsh-invest-home-account-dialog')?.width ?? 0,
      body: rect('.dsh-invest-ai-dialog-body')?.width ?? 0,
      inputHeight: rect('#dsh-invest-ai-username')?.height ?? 0,
      inputFont: Number.parseFloat(style('#dsh-invest-ai-username')?.fontSize ?? '0'),
      submitHeight: rect('.dsh-invest-ai-dialog-submit')?.height ?? 0,
      registerHeight: rect('[data-testid="token-plan-dialog-web-register"]')?.height ?? 0,
      registerBorder: Number.parseFloat(style('[data-testid="token-plan-dialog-web-register"]')?.borderTopWidth ?? '0'),
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      bodyOverflowX: body === null ? 0 : body.scrollWidth - body.clientWidth,
    };
  });
}

test.describe('US-14 手机上的头像账号弹窗', () => {
  test('登录/注册表单铺满窄屏,登录与退出都能完成', async ({ page }, testInfo) => {
    const root = await openHome(page);
    const avatar = root.locator('.dsh-invest-home-avatar');
    const dialog = page.getByRole('dialog').last();

    // 共享 profile 可能已经从上一个故事登录过:先退掉,故事才从匿名开始。
    if (await avatar.getAttribute('data-status') === 'authenticated') {
      await avatar.click();
      await dialog.getByRole('button', { name: /退出登录|Sign out/ }).click();
      await expect(avatar).toHaveAttribute('data-status', 'anonymous', { timeout: 20_000 });
      await dialog.getByRole('button', { name: /关闭账号面板|Close account panel/ }).click();
      await expect(dialog).toBeHidden();
    }

    await avatar.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAccessibleName(/Token Plan/);
    const username = dialog.getByLabel(/用户名|Username/);
    const password = dialog.getByLabel(/密码|Password/);
    await expect(username).toBeVisible();
    await expect(password).toBeVisible();
    await page.waitForTimeout(350);

    // ── 390:卡片 342、正文 294;输入 16px、主操作与注册入口都整宽够高 ──
    const phone = await measure(page);
    expect(phone.card).toBeLessThanOrEqual(342);
    expect(phone.body).toBeGreaterThan(260);
    expect(phone.inputFont).toBeGreaterThanOrEqual(16);
    expect(phone.inputHeight).toBeGreaterThanOrEqual(40);
    expect(phone.submitHeight).toBeGreaterThanOrEqual(44);
    expect(phone.registerHeight).toBeGreaterThanOrEqual(40);
    // 注册入口在窄档是次级按钮(有边框),不是一行小字。
    expect(phone.registerBorder).toBeGreaterThan(0);
    expect(phone.overflowX).toBe(0);
    expect(phone.bodyOverflowX).toBe(0);
    await page.screenshot({ path: testInfo.outputPath('us14-login-390.png') });

    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', ''); });
    await page.waitForTimeout(350);
    await page.screenshot({ path: testInfo.outputPath('us14-login-390-dark.png') });
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });

    // ── 320 回归档:注册入口仍在视口里,不横向溢出 ──────────────────
    await page.setViewportSize({ width: 320, height: 568 });
    await page.waitForTimeout(350);
    const register = dialog.getByTestId('token-plan-dialog-web-register');
    await expect(register).toBeInViewport();
    const narrow = await measure(page);
    expect(narrow.inputFont).toBeGreaterThanOrEqual(16);
    expect(narrow.registerHeight).toBeGreaterThanOrEqual(40);
    expect(narrow.overflowX).toBe(0);
    await page.screenshot({ path: testInfo.outputPath('us14-login-320.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);

    // ── 登录:表单真的能提交,成功后弹窗自己关 ──────────────────────
    await username.fill(TOKEN_PLAN_USERNAME);
    await password.fill(TOKEN_PLAN_PASSWORD);
    await dialog.getByRole('button', { name: /^(登录|Sign in)$/ }).click();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect(avatar).toHaveAttribute('data-status', 'authenticated', { timeout: 20_000 });

    // ── 已登录:退出键在窄屏也铺满,退出后回到匿名 ──────────────────
    await avatar.click();
    await expect(dialog).toContainText(TOKEN_PLAN_USERNAME);
    const signOut = dialog.getByRole('button', { name: /退出登录|Sign out/ });
    await expect(signOut).toBeVisible();
    const width = await signOut.evaluate((element) => element.getBoundingClientRect().width);
    expect(width).toBeGreaterThan(260);
    await page.waitForTimeout(250);
    await page.screenshot({ path: testInfo.outputPath('us14-signed-in-390.png') });
    await signOut.click();
    await expect(avatar).toHaveAttribute('data-status', 'anonymous', { timeout: 20_000 });
    await dialog.getByRole('button', { name: /关闭账号面板|Close account panel/ }).click();
    await expect(dialog).toBeHidden();
  });
});
