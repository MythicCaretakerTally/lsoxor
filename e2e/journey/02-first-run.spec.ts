// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事 J2：首跑引导。
 *
 * 干净 home 第一次打开投资 tab：引导会自己出现；没选市场时「开始引导」是禁用的，
 * 原因就贴在市场选项下面（不用滚到页脚才知道）；选完市场与目标后提示消失；
 * 关掉之后刷新不再弹。
 */
import { expect, test } from '@playwright/test';
import {
  appUrl, closeOnboarding, dismissHostGates, forgetOnboarding, onboardingPage,
} from './helpers.ts';
import { openChart } from '../support/trading.ts';

test.describe('US-42 首跑引导', () => {
  test('自动出现、市场提示贴着选项、关掉后刷新不再弹', async ({ page }, testInfo) => {
    await forgetOnboarding();
    await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
    await dismissHostGates(page);
    await openChart(page, { suppressOnboarding: false });

    const onboarding = onboardingPage(page);
    await expect(onboarding).toBeVisible({ timeout: 20_000 });

    // 没选市场：禁用原因就在市场网格下方。
    const need = onboarding.locator('.dsh-invest-onboarding-need-block');
    await expect(need).toBeVisible();
    await expect(need).toContainText(/至少选一个市场|Pick at least one market/);
    await expect(onboarding.getByTestId('onboarding-start')).toBeVisible();

    await onboarding.locator('[data-market="crypto"]').click();
    await onboarding.locator('[data-goal="paper-trade"]').click();
    await expect(need).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('journey-onboarding.png'), fullPage: true });

    await closeOnboarding(page);
    await expect(onboarding).toHaveCount(0, { timeout: 10_000 });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await dismissHostGates(page);
    await openChart(page, { suppressOnboarding: false });
    await expect(onboardingPage(page)).toHaveCount(0, { timeout: 10_000 });
  });
});
