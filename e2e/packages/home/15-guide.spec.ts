/**
 * 用户故事 15:首页「引导」tab —— 用创造模式给投资面板加页面。
 *
 * 断言分四段:三步与五条示例都在;复制提示词真的进了剪贴板;深色/390 窄容器下
 * 可读且不横向溢出;主按钮真的开出一个新任务,并把开场提示词预填进输入框。
 *
 * 上游不取数(引导页不订阅 dataset),所以这一条不需要公网。
 */

import { expect, test } from '@playwright/test';
import { openHome } from '../../support/home.ts';

test.describe('US-15 引导页', () => {
  test('三步、示例提示词、复制、深色/窄屏、在创造模式里新建任务', async ({ page }, testInfo) => {
    const root = await openHome(page);

    // ── 第三个内建 tab:引导 ──────────────────────────────────────────
    const tab = root.getByRole('tab', { name: /引导|Guide/ }).first();
    await expect(tab).toBeVisible({ timeout: 20_000 });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    const guide = root.locator('[data-testid="guide-page"]');
    await expect(guide).toBeVisible({ timeout: 20_000 });

    // ── 三步 + 五条示例,示例写清了位置与验收 ──────────────────────────
    await expect(guide.locator('.dsh-invest-home-guide-step')).toHaveCount(3);
    const examples = guide.locator('.dsh-invest-home-guide-example');
    await expect(examples).toHaveCount(5);
    await expect(examples.first()).toContainText(/复盘|Review/);
    await expect(examples.first()).toContainText(/位置|Place/);
    await expect(examples.first().locator('.dsh-invest-home-guide-prompt'))
      .toContainText(/验收|Check/);
    await expect(examples.last()).toContainText(/策略迭代循环|Strategy iteration loop/);
    await expect(examples.last().locator('.dsh-invest-home-guide-prompt'))
      .toContainText(/最大回撤|max drawdown/i);
    await expect(examples.last().locator('.dsh-invest-home-guide-prompt'))
      .toContainText(/夏普|Sharpe/);
    await expect(guide.locator('.dsh-invest-home-guide-note')).toContainText(/token/);
    await examples.last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath('guide-loop.png') });
    await page.screenshot({ path: testInfo.outputPath('guide.png') });

    // ── 复制提示词:整段进剪贴板,并在原地给「已复制」 ────────────────
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    const copy = examples.first().getByRole('button', { name: /复制提示词|Copy prompt/ });
    await copy.click();
    await expect(guide).toContainText(/已复制|Copied/);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/验收|Check/);
    expect(copied.trim().length).toBeGreaterThan(80);

    // ── 深色:只换令牌,标题、步骤与提示词仍可读 ──────────────────────
    await page.evaluate(() => { document.body.setAttribute('data-ds-dark-theme', ''); });
    await page.waitForTimeout(400);
    await expect(guide.locator('.dsh-invest-home-guide-title')).toBeVisible();
    await expect(examples.first()).toContainText(/复盘|Review/);
    await page.screenshot({ path: testInfo.outputPath('guide-dark.png') });
    await page.evaluate(() => { document.body.removeAttribute('data-ds-dark-theme'); });

    // ── 390 窄容器:动作按钮铺满整行,页面不横向溢出 ──────────────────
    await page.setViewportSize({ width: 390, height: 820 });
    await root.evaluate((element) => { element.scrollTop = 0; });
    await page.waitForTimeout(500);
    const overflowX = await root.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflowX).toBeLessThanOrEqual(0);
    const ctaBox = await guide.locator('.dsh-invest-home-guide-hero .dsh-invest-home-guide-action')
      .boundingBox();
    const heroBox = await guide.locator('.dsh-invest-home-guide-hero').boundingBox();
    expect(ctaBox).not.toBeNull();
    expect(heroBox).not.toBeNull();
    expect(ctaBox!.width).toBeGreaterThan(heroBox!.width * 0.8);
    await page.screenshot({ path: testInfo.outputPath('guide-narrow.png') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(300);

    // ── 主按钮:真的开出新任务,提示词已预填进输入框 ──────────────────
    const cta = guide.getByRole('button', { name: /在创造模式里新建任务|Start a Creator mode task/ });
    await expect(cta).toBeEnabled();
    await cta.click();
    const composer = page.locator('[data-input-scroll] [contenteditable="true"]').first();
    await expect(composer).toBeVisible({ timeout: 30_000 });
    await expect(composer).toContainText(/加一个新的页面|Add a new page/, { timeout: 30_000 });
    await page.screenshot({ path: testInfo.outputPath('guide-creator-task.png') });
  });
});
