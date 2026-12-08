// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「我的」二级页的页头。
 *
 * 钉住的是**跨页面的一致性**:四个二级页都用核心 `PageHeader`(同一个返回键、
 * 同一个标题类、同一套 sticky/底色),schedule 不再自己画一套。深色主题下
 * 页头底色必须跟页面栈同源,否则会出现白底浅字。
 *
 * @module e2e/packages/me/01-page-header
 */

import { expect, test, type Page } from '@playwright/test';
import { meSurface, openMe, openMeEntry } from '../../support/me.ts';

const DETAIL_ENTRIES = ['about', 'diagnostics', 'schedule', 'event-alerts'] as const;

/** 读一页的页头状态:位置、底色、标题色、返回键图标。 */
async function headerFacts(page: Page) {
  const header = page.locator('.dsh-invest-page-stack .dsh-invest-page-header').last();
  await expect(header).toBeVisible({ timeout: 20_000 });
  return header.evaluate((node) => {
    const title = node.querySelector('.dsh-invest-page-title');
    const back = node.querySelector('.dsh-invest-page-back');
    const backIcon = back?.querySelector('svg');
    const sheet = node.closest('.dsh-invest-page-stack-sheet');
    const headerStyle = getComputedStyle(node);
    const titleStyle = title === null ? undefined : getComputedStyle(title);
    return {
      position: headerStyle.position,
      background: headerStyle.backgroundColor,
      sheetBackground: sheet === null ? undefined : getComputedStyle(sheet).backgroundColor,
      titleColor: titleStyle?.color,
      hasBackIcon: backIcon !== null && backIcon !== undefined,
    };
  });
}

test.describe('US-91 「我的」二级页共用一套页头', () => {
  test('四条二级页都是图标返回键 + 同一个标题类', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await openMe(page);
    await page.getByText(/Could not save chart appearance|外观设置未能保存/).waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
    await page.screenshot({ path: testInfo.outputPath('me-list.png'), fullPage: true });

    for (const id of DETAIL_ENTRIES) {
      const row = meSurface(page).locator(`.dsh-invest-me-row[data-entry-id="${id}"]`);
      const title = (await row.locator('.dsh-invest-me-row-title').innerText()).trim();
      const stack = await openMeEntry(page, id);
      const header = stack.locator('.dsh-invest-page-header');
      await expect(header).toBeVisible({ timeout: 20_000 });
      await expect(header.locator('.dsh-invest-page-title')).toHaveText(title);
      await expect(header.locator('.dsh-invest-page-back svg')).toBeVisible();
      // schedule 不再画自己的页头。
      await expect(stack.locator('.dsh-invest-schedule-header')).toHaveCount(0);
      if (id === 'event-alerts') {
        await expect(header.locator('.dsh-invest-page-actions button')).toBeVisible();
      }
      if (id === 'diagnostics') {
        // 数据目录路径已合并进诊断页;宿主日志是其中不依赖 workspace 的一条。
        await expect(stack.getByText('$DSH_HOME/invest/logs')).toBeVisible();
      }
      const facts = await headerFacts(page);
      expect(facts.position).toBe('sticky');
      expect(facts.hasBackIcon).toBe(true);
      if (id === 'schedule' || id === 'event-alerts') {
        // 页头不跟内容滚:滚到底之后 y 不动。
        const before = await header.boundingBox();
        const body = stack.locator('.dsh-invest-schedule-body');
        await body.evaluate((node) => { node.scrollTop = node.scrollHeight; });
        await expect.poll(async () => (await header.boundingBox())?.y).toBe(before?.y);
        await body.evaluate((node) => { node.scrollTop = 0; });
      }
      await page.waitForTimeout(450); // 页面栈退场 180ms + 入场 120ms,等遮罩完全不透明再截
      await page.screenshot({ path: testInfo.outputPath(`me-${id}.png`), fullPage: true });
      await page.keyboard.press('Escape');
      await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 10_000 });
    }
  });

  test('关于页顶部优先展示 dsh-invest-workbench', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.route('**/dsh-invest/update-check*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          check: {
            state: 'up-to-date',
            bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' },
          },
          channel: 'latest',
          checkedAt: Date.now(),
          cached: false,
        }),
      });
    });
    await openMe(page);
    await page.getByText(/Could not save chart appearance|外观设置未能保存/).waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
    const stack = await openMeEntry(page, 'about');
    const hero = stack.locator('.dsh-invest-me-about-name');
    await expect(hero.locator('b')).toHaveText('dsh-invest-workbench', { timeout: 20_000 });
    await expect(hero.locator('span')).toHaveText('v0.2.0');
    await page.waitForTimeout(450);
    await stack.screenshot({ path: testInfo.outputPath('me-workbench-hero.png') });
  });

  test('深色主题:页头底色跟页面栈同源,标题不再白底浅字', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: 'dark' });
    await openMe(page);
    await page.getByText(/Could not save chart appearance|外观设置未能保存/).waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);

    for (const id of DETAIL_ENTRIES) {
      await openMeEntry(page, id);
      const facts = await headerFacts(page);
      expect(facts.background).toBe(facts.sheetBackground);
      expect(facts.background).not.toBe('rgb(255, 255, 255)');
      expect(facts.titleColor).not.toBe(facts.background);
      if (id === 'about' || id === 'schedule' || id === 'event-alerts') {
        await page.waitForTimeout(450);
        await page.screenshot({ path: testInfo.outputPath(`me-dark-${id}.png`), fullPage: true });
      }
      await page.keyboard.press('Escape');
      await expect(page.locator('.dsh-invest-page-stack')).toHaveCount(0, { timeout: 10_000 });
    }
  });

  test('390px:页头不横向溢出,返回键与「新建事件提醒」都在视口内', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 900 });
    await openMe(page);
    const stack = await openMeEntry(page, 'event-alerts');
    const header = stack.locator('.dsh-invest-page-header');
    await expect(header.locator('.dsh-invest-page-title')).toBeVisible();
    await expect(header.locator('.dsh-invest-page-actions button')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const body = stack.locator('.dsh-invest-schedule-body');
    const overflow = await body.evaluate((node) => node.scrollWidth <= node.clientWidth);
    expect(overflow).toBe(true);
    await page.waitForTimeout(450);
    await page.screenshot({ path: testInfo.outputPath('me-phone-event-alerts.png'), fullPage: true });
  });
});
