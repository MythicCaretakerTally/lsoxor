// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：窄屏上的首跑引导走页面栈整页，不是弹窗。
 *
 * 390 / 320 下是 workbench 的 `onboarding` 页：header + 三步分页表单，正文自己
 * 上下滚，翻页条固定；844×390 横屏（导航翻到底部）同样是整页。768×1024 是宽档，
 * 由 01/02 覆盖弹窗；这里只保证从整页缩到宽档不横向溢出。
 */

import { expect, test, type Locator, type Page } from '@playwright/test';
import { dismissHostGates } from '../support/gates.ts';
import { forgetOnboarding, onboardingDialog, onboardingPage } from '../support/onboarding.ts';
import { openChart } from '../support/trading.ts';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

/** 量一次版面：表单宽、正文滚动/横向溢出、整页横向溢出、翻页按钮高、底栏位置。 */
async function measure(page: Page): Promise<{
  formWidth: number;
  mainScrollHeight: number;
  mainClientHeight: number;
  mainOverflowX: number;
  pageOverflowX: number;
  nextHeight: number;
  footerBottom: number;
  viewportHeight: number;
}> {
  return page.evaluate(() => {
    const q = (selector: string): HTMLElement | null => document.querySelector(selector);
    const form = q('.dsh-invest-onboarding-form');
    const main = q('.dsh-invest-onboarding-main');
    const next = q('[data-testid="onboarding-next"]');
    const footer = q('.dsh-invest-onboarding-footer');
    const rect = (node: HTMLElement | null): DOMRect | undefined => node?.getBoundingClientRect();
    return {
      formWidth: rect(form)?.width ?? 0,
      mainScrollHeight: main?.scrollHeight ?? 0,
      mainClientHeight: main?.clientHeight ?? 0,
      mainOverflowX: main === null ? 0 : main.scrollWidth - main.clientWidth,
      pageOverflowX: document.documentElement.scrollWidth - window.innerWidth,
      nextHeight: rect(next)?.height ?? 0,
      footerBottom: rect(footer)?.bottom ?? 0,
      viewportHeight: window.innerHeight,
    };
  });
}

test.describe('首次引导（窄屏整页）', () => {
  test('390 三步分页；正文上下滚；320/横屏/平板都不横向溢出', async ({ page }, testInfo) => {
    await forgetOnboarding();
    await openChart(page, { suppressOnboarding: false });
    const onboarding = onboardingPage(page);
    await expect(onboarding).toBeVisible({ timeout: 20_000 });
    await dismissHostGates(page);
    /* 窄屏必须是页面栈整页，不是 Modal。 */
    await expect(onboardingDialog(page)).toHaveCount(0);

    const step = (index: number): Locator => onboarding.locator(`.dsh-invest-onboarding-step[data-step="${index}"]`);
    const progress = (): Locator => onboarding.getByTestId('onboarding-progress');

    await expect(step(0)).toBeVisible();
    await expect(step(1)).toBeHidden();
    await expect(step(2)).toBeHidden();
    await expect(progress()).toContainText(/1 \/ 3|Step 1 of 3/);

    const at390 = await measure(page);
    expect(at390.pageOverflowX).toBe(0);
    expect(at390.mainOverflowX).toBe(0);
    expect(at390.formWidth).toBeGreaterThan(0);
    expect(at390.formWidth).toBeLessThanOrEqual(390);
    expect(at390.nextHeight).toBeGreaterThanOrEqual(40);
    expect(at390.footerBottom).toBeLessThanOrEqual(at390.viewportHeight);
    await page.screenshot({ path: testInfo.outputPath('onboarding-mobile-390-step1.png') });

    await expect(onboarding.getByTestId('onboarding-next')).toBeDisabled();
    await onboarding.locator('[data-market="cn"]').click();
    await expect(onboarding.getByTestId('onboarding-next')).toBeEnabled();
    await onboarding.getByTestId('onboarding-next').click();
    await expect(step(0)).toBeHidden();
    await expect(step(1)).toBeVisible();
    await expect(progress()).toContainText(/2 \/ 3|Step 2 of 3/);
    await expect(onboarding.locator('[data-goal="watch"]')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('onboarding-mobile-390-step2.png') });

    await onboarding.getByTestId('onboarding-next').click();
    await expect(step(1)).toBeHidden();
    await expect(step(2)).toBeVisible();
    await expect(onboarding.getByTestId('onboarding-start')).toBeVisible();
    await expect(onboarding.getByTestId('onboarding-back')).toBeVisible();
    await expect(onboarding.getByTestId('onboarding-next')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('onboarding-mobile-390-step3.png') });

    // 问卷之后是模板卡：窄档里同样整屏可点，不横向溢出。
    await onboarding.getByTestId('onboarding-start').click();
    const templates = onboarding.getByTestId('onboarding-templates');
    await expect(templates).toBeVisible();
    await expect(templates.getByTestId('onboarding-template-watch')).toBeVisible();
    expect((await measure(page)).pageOverflowX).toBe(0);
    await page.screenshot({ path: testInfo.outputPath('onboarding-mobile-templates.png') });
    await templates.getByTestId('onboarding-templates-back').click();
    await expect(step(2)).toBeVisible();

    await onboarding.getByTestId('onboarding-back').click();
    await expect(step(1)).toBeVisible();

    // 320×568：正文必须真的能上下滚，且仍无横向溢出。
    await page.setViewportSize({ width: 320, height: 568 });
    await onboarding.getByTestId('onboarding-back').click();
    await expect(step(0)).toBeVisible();
    const at320 = await measure(page);
    expect(at320.pageOverflowX).toBe(0);
    expect(at320.mainOverflowX).toBe(0);
    expect(at320.formWidth).toBeLessThanOrEqual(320);
    /* 去插画后 320 也可能刚好放得下；能力仍在：正文是滚动容器，溢出时能滚。 */
    expect(at320.mainScrollHeight).toBeGreaterThanOrEqual(at320.mainClientHeight);
    expect(await page.evaluate(() => {
      const main = document.querySelector('.dsh-invest-onboarding-main');
      return main === null ? '' : getComputedStyle(main).overflowY;
    })).toMatch(/auto|scroll/);
    expect(at320.footerBottom).toBeLessThanOrEqual(at320.viewportHeight);
    await page.screenshot({ path: testInfo.outputPath('onboarding-mobile-320.png') });

    // 844×390 横屏：导航按高度翻到底部，引导仍是整页；投资 tab 可能仍窄，
    // 所以翻页条/开始按钮谁在，取决于 tab 实际宽度，不在这里钉死。
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(onboarding).toBeVisible();
    await expect(onboarding.locator('.dsh-invest-onboarding-form')).toBeVisible();
    const landscape = await measure(page);
    expect(landscape.pageOverflowX).toBe(0);
    expect(landscape.footerBottom).toBeLessThanOrEqual(landscape.viewportHeight);
    await page.screenshot({ path: testInfo.outputPath('onboarding-mobile-landscape.png') });

    // 768×1024 平板：缩到宽档不再横向溢出。宽档首开会弹窗，由 01/02 覆盖。
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(onboarding).toBeVisible();
    const tablet = await measure(page);
    expect(tablet.pageOverflowX).toBe(0);
    expect(tablet.mainOverflowX).toBe(0);
    await page.screenshot({ path: testInfo.outputPath('onboarding-mobile-tablet.png') });
  });
});
