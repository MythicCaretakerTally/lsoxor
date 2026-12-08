// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：图表顶栏的指标选择器。
 *
 * 打开图表 → 点「指标」→ 默认热门 → 切全部看来源分组 → 搜 EMA → 添加原生指标 →
 * 已在图上移除 → 打开指标库管理。截图落在本次 e2e 的 results 目录。
 *
 * @module e2e/packages/chart/indicator-picker
 */

import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openChartTabs } from '../../support/chart.ts';

test.describe('US 指标选择器', () => {
  test('热门、全部与来源分组、搜索、添加与移除、指标库管理', async ({ page }, testInfo) => {
    await openChartTabs(page);
    const trigger = page.locator('[data-action-id="dsh-invest-indicator--picker"]:visible').first();
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await trigger.click();

    const dialog = page.locator('.dsh-invest-indicator-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByRole('tab', { name: /热门|Popular/ })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.locator('.dsh-invest-indicator-row')).toHaveCount(10, { timeout: 30_000 });
    const onChartTab = dialog.getByRole('tab', { name: /已在图上|On chart/ });
    const countOf = async (): Promise<number> => Number((await onChartTab.textContent())?.match(/\d+/)?.[0] ?? '0');
    await page.screenshot({ path: testInfo.outputPath('indicator-popular.png'), fullPage: true });
    const detail = dialog.locator('.dsh-invest-indicator-detail');
    await detail.locator('.dsh-invest-indicator-params').scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('indicator-params.png'), fullPage: true });
    await detail.evaluate((node) => { node.scrollTop = 0; });
    await dialog.getByRole('tab', { name: /热门|Popular/ }).hover();
    await expect(page.locator('.dsh-invest-indicator-tooltip')).toContainText(/常用指标|popular/i);
    await page.screenshot({ path: testInfo.outputPath('indicator-tooltip.png'), fullPage: true });
    await page.mouse.move(10, 10);

    await dialog.getByRole('tab', { name: /全部|All/ }).click();
    await expect(dialog.locator('.dsh-invest-indicator-section').first()).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toContainText(/内置|Built-in/);
    await expect(dialog).toContainText(/官方源|Official source/);
    await page.screenshot({ path: testInfo.outputPath('indicator-all.png'), fullPage: true });

    const search = dialog.getByRole('combobox', { name: /搜索指标|Search indicators/ });
    await search.fill('ema');
    await expect(dialog.locator('.dsh-invest-indicator-row').first()).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toContainText(/EMA|均线/);

    await search.fill('moving average');
    const row = dialog.locator('.dsh-invest-indicator-row').filter({ hasText: /Moving Average|移动平均/ }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.click();
    await expect(dialog.locator('.dsh-invest-indicator-preview')).toBeVisible();
    const before = await countOf();
    await row.locator('.dsh-invest-indicator-add').click();
    await expect.poll(countOf, { timeout: 20_000 }).toBe(before + 1);
    const rowRemove = row.locator('[data-action="remove"]');
    await expect(rowRemove).toBeVisible({ timeout: 10_000 });
    await expect(dialog.locator('.dsh-invest-indicator-footer .dsh-invest-indicator-btn.is-danger')).toContainText(/从图中移除|Remove from chart/);
    await page.screenshot({ path: testInfo.outputPath('indicator-added.png'), fullPage: true });
    await rowRemove.click();
    await expect.poll(countOf, { timeout: 10_000 }).toBe(before);
    await expect(row.locator('.dsh-invest-indicator-add')).toBeVisible();

    await row.locator('.dsh-invest-indicator-add').click();
    await expect.poll(countOf, { timeout: 20_000 }).toBe(before + 1);
    await onChartTab.click();
    const onChartRow = dialog.locator('.dsh-invest-indicator-row').first();
    await expect(onChartRow).toBeVisible();
    await onChartRow.locator('.dsh-invest-indicator-remove').click();
    await expect.poll(countOf, { timeout: 10_000 }).toBe(before);

    // 收藏：官方源 EMA 详情星标 → 收藏 tab 出现。
    await dialog.getByRole('tab', { name: /全部|All/ }).click();
    await search.fill('ema');
    const ema = dialog.locator('.dsh-invest-indicator-row').filter({ hasText: /EMA|指数均线/ }).first();
    await expect(ema).toBeVisible({ timeout: 20_000 });
    await ema.click();
    const star = dialog.locator('.dsh-invest-indicator-favorite');
    await expect(star).toBeVisible();
    if (await star.getAttribute('aria-pressed') === 'true') {
      await star.click();
      await expect(star).toHaveAttribute('aria-pressed', 'false', { timeout: 10_000 });
    }
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true', { timeout: 10_000 });
    await dialog.getByRole('tab', { name: /收藏|Favorites/ }).click();
    await expect(dialog.locator('.dsh-invest-indicator-row').first()).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('indicator-favorites.png'), fullPage: true });

    // 我的：当前没有保存的脚本，给空态。
    await dialog.getByRole('tab', { name: /我的|Mine/ }).click();
    await expect(dialog).toContainText(/还没有自己的脚本|No scripts yet/, { timeout: 10_000 });

    // 「我的」：从新建弹窗保存一条全局脚本，列表能读出、详情能删除。
    await dialog.locator('.dsh-invest-indicator-manage-trigger').click();
    const saveDialog = dialog.locator('.dsh-invest-source-dialog');
    await expect(saveDialog).toBeVisible({ timeout: 10_000 });
    await saveDialog.locator('input').fill('E2E 我的 EMA');
    await saveDialog.locator('textarea').fill('//@version=6\nindicator("E2E")\nplot(ta.ema(close, 20))');
    await saveDialog.getByRole('button', { name: /保存|Save/ }).click();
    await expect(saveDialog).toBeHidden({ timeout: 20_000 });
    const mineRow = dialog.locator('.dsh-invest-indicator-row').filter({ hasText: 'E2E 我的 EMA' }).first();
    await expect(mineRow).toBeVisible({ timeout: 20_000 });
    await mineRow.click();
    await expect(dialog).toContainText(/我的|Mine/);
    await page.screenshot({ path: testInfo.outputPath('indicator-mine.png'), fullPage: true });
    const editMine = dialog.locator('.dsh-invest-indicator-my-actions .dsh-invest-indicator-btn.is-outline').first();
    await editMine.click();
    await expect(saveDialog).toBeVisible({ timeout: 10_000 });
    await saveDialog.locator('input').fill('E2E 编辑后的 EMA');
    await saveDialog.getByRole('button', { name: /保存|Save/ }).click();
    await expect(saveDialog).toBeHidden({ timeout: 20_000 });
    await expect(dialog).toContainText('E2E 编辑后的 EMA', { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('indicator-mine-edited.png'), fullPage: true });
    const removeMine = dialog.locator('.dsh-invest-indicator-btn.is-danger');
    await expect(removeMine).toBeVisible();
    await removeMine.click();
    await expect(dialog).toContainText(/还没有自己的脚本|No scripts yet/, { timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('indicator-mine-empty.png'), fullPage: true });

    await dialog.getByRole('tab', { name: /热门|Popular/ }).click();
    await dialog.locator('.dsh-invest-indicator-manage-trigger').click();
    const source = dialog.locator('.dsh-invest-source-dialog');
    await expect(source).toBeVisible({ timeout: 10_000 });
    await expect(source).toContainText(/官方指标库|Official indicators/);
    await expect(source).toContainText(/第三方 Pine|Third-party Pine/);
    await page.screenshot({ path: testInfo.outputPath('indicator-sources.png'), fullPage: true });
    await source.locator('[aria-label="检查更新"], [aria-label="Check for updates"]').first().click();
    const preview = source.locator('.dsh-invest-source-preview');
    await expect(preview).toBeVisible({ timeout: 20_000 });
    await expect(preview).toContainText(/r1 → r1|r\d+ → r\d+/);
    await page.screenshot({ path: testInfo.outputPath('indicator-source-preview.png'), fullPage: true });
    await preview.locator('.dsh-invest-source-preview-head button').click();
    await source.locator('[aria-label="历史版本"], [aria-label="Version history"]').first().click();
    const history = source.locator('.dsh-invest-source-history');
    await expect(history).toBeVisible({ timeout: 20_000 });
    await expect(history).toContainText(/当前|Current/);
    await page.screenshot({ path: testInfo.outputPath('indicator-source-history.png'), fullPage: true });
    await history.locator('.dsh-invest-source-history-head button').click();

    // 第三方源：用仓库里的 OpenMarket fixture 走一次「填地址 → 添加 → chip → 只看该源」。
    const openmarket = pathToFileURL(join(process.cwd(), 'docs', 'indicators', 'openmarket', 'index.json')).toString();
    await source.locator('input').first().fill(openmarket);
    await source.getByRole('button', { name: /添加指标库|Add library/ }).click();
    await expect(source).toContainText(/OpenMarket/, { timeout: 30_000 });
    await source.locator('.dsh-invest-source-head .dsh-invest-indicator-close').click();
    const chip = dialog.locator('.dsh-invest-indicator-source-chip').filter({ hasText: 'OpenMarket' }).first();
    await expect(chip).toBeVisible({ timeout: 20_000 });
    await dialog.getByRole('tab', { name: /全部|All/ }).click();
    await search.fill('');
    await chip.click();
    await expect(dialog.locator('.dsh-invest-indicator-row').first()).toBeVisible({ timeout: 20_000 });
    await expect(dialog).toContainText(/OpenMarket/);
    await page.screenshot({ path: testInfo.outputPath('indicator-thirdparty.png'), fullPage: true });
    await dialog.locator('.dsh-invest-indicator-code-toggle').click();
    await expect(dialog.locator('.dsh-invest-indicator-pine')).toBeVisible({ timeout: 20_000 });
    await expect(dialog.locator('.dsh-invest-indicator-pine .tok-keyword').first()).toBeVisible();
    await dialog.locator('.dsh-invest-indicator-pine').scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('indicator-source.png'), fullPage: true });

    const thirdRow = dialog.locator('.dsh-invest-indicator-row').first();
    await thirdRow.locator('.dsh-invest-indicator-add').click();
    await expect(dialog).toContainText(/添加第三方指标|Add third-party indicator/, { timeout: 10_000 });
    await page.screenshot({ path: testInfo.outputPath('indicator-confirm.png'), fullPage: true });
    await dialog.getByRole('button', { name: /信任并添加|Trust and add/ }).click();
    await expect.poll(countOf, { timeout: 20_000 }).toBe(before + 1);
    await dialog.getByRole('button', { name: /代码编辑器|[Cc]ode editor/ }).click();
    await expect(page.locator('[data-testid="pine-panel"]')).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: testInfo.outputPath('indicator-pine.png'), fullPage: true });
  });

  test('390 窄屏走页面栈，5 个视图与来源下拉不出横向溢出', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openChartTabs(page);
    if (await page.locator('.dsh-invest-nav-popover').count() > 0) {
      await page.keyboard.press('Escape');
      await expect(page.locator('.dsh-invest-nav-popover')).toHaveCount(0, { timeout: 5_000 });
    }
    const trigger = page.locator('[data-action-id="dsh-invest-indicator--picker"]:visible').first();
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await trigger.click();
    const host = page.locator('.dsh-invest-chart-dialog-host.is-panel');
    await expect(host).toBeVisible({ timeout: 20_000 });
    const dialog = page.locator('.dsh-invest-indicator-dialog');
    const box = await dialog.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(370);
    await expect(dialog.getByRole('tab')).toHaveCount(5);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(dialog.locator('.dsh-invest-indicator-detail')).toBeHidden();
    const firstRow = dialog.locator('.dsh-invest-indicator-row').first();
    await expect(firstRow).toBeVisible({ timeout: 20_000 });
    await firstRow.click();
    await expect(dialog.locator('.dsh-invest-indicator-mobile-detail-head')).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: /搜索指标|Search indicators/ })).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('indicator-mobile-detail.png'), fullPage: true });
    await dialog.locator('.dsh-invest-indicator-mobile-detail-head .dsh-invest-indicator-mobile-back').click();
    await expect(firstRow).toBeVisible();
    await expect(dialog.locator('.dsh-invest-indicator-source-mobile')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('indicator-mobile-filters.png'), fullPage: true });
    await dialog.locator('.dsh-invest-indicator-source-mobile').click();
    await expect(dialog.locator('.dsh-invest-indicator-source-menu')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('indicator-mobile.png'), fullPage: true });

  });

  test('768 平板与 844 横屏都能打开且不裁切', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await openChartTabs(page);
    if (await page.locator('.dsh-invest-nav-popover').count() > 0) await page.keyboard.press('Escape');
    const trigger = page.locator('[data-action-id="dsh-invest-indicator--picker"]:visible').first();
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await trigger.click();
    const dialog = page.locator('.dsh-invest-indicator-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByRole('tab')).toHaveCount(5);
    await page.screenshot({ path: testInfo.outputPath('indicator-tablet.png'), fullPage: true });
    await dialog.locator('.dsh-invest-indicator-close').click();
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(300);
    const landscape = page.locator('[data-action-id="dsh-invest-indicator--picker"]:visible').first();
    await expect(landscape).toBeVisible({ timeout: 20_000 });
    await landscape.click();
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('indicator-landscape.png'), fullPage: true });
  });

  test('320 窄屏仍保留 5 个视图与来源行', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openChartTabs(page);
    if (await page.locator('.dsh-invest-nav-popover').count() > 0) {
      await page.keyboard.press('Escape');
    }
    const trigger = page.locator('[data-action-id="dsh-invest-indicator--picker"]:visible').first();
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await trigger.click();
    const dialog = page.locator('.dsh-invest-indicator-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByRole('tab')).toHaveCount(5);
    await expect(dialog.locator('.dsh-invest-indicator-source-mobile')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('indicator-mobile-320.png'), fullPage: true });
    const firstRow = dialog.locator('.dsh-invest-indicator-row').first();
    await firstRow.click();
    await expect(dialog.locator('.dsh-invest-indicator-mobile-detail-head')).toBeVisible();
    const detailOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(detailOverflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath('indicator-mobile-320-detail.png'), fullPage: true });
    await dialog.locator('.dsh-invest-indicator-mobile-detail-head .dsh-invest-indicator-mobile-back').click();
    await expect(firstRow).toBeVisible();
  });
});

test('指标库读取失败时原生仍可用，重试后恢复', async ({ page }, testInfo) => {
  await page.route('**/dsh-invest-indicator/search**', async (route) => {
    await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, message: 'boom' }) });
  });
  await openChartTabs(page);
  const trigger = page.locator('[data-action-id="dsh-invest-indicator--picker"]:visible').first();
  await expect(trigger).toBeVisible({ timeout: 20_000 });
  await trigger.click();
  const dialog = page.locator('.dsh-invest-indicator-dialog');
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog.locator('.dsh-invest-indicator-row').first()).toBeVisible({ timeout: 20_000 });
  await expect(dialog.locator('.dsh-invest-indicator-banner')).toContainText(/外部源读取失败|Library unavailable/);
  await page.screenshot({ path: testInfo.outputPath('indicator-library-failed.png'), fullPage: true });
  await page.unroute('**/dsh-invest-indicator/search**');
  await dialog.locator('.dsh-invest-indicator-retry').first().click();
  await expect(dialog.locator('.dsh-invest-indicator-banner')).toHaveCount(0, { timeout: 20_000 });
});

test.describe('深色主题', () => {
  test.use({ colorScheme: 'dark' });
  test('指标选择器在深色下仍可读', async ({ page }, testInfo) => {
    await openChartTabs(page);
    const trigger = page.locator('[data-action-id="dsh-invest-indicator--picker"]:visible').first();
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await trigger.click();
    const dialog = page.locator('.dsh-invest-indicator-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByRole('tab')).toHaveCount(5);
    await page.screenshot({ path: testInfo.outputPath('indicator-dark.png'), fullPage: true });
  });
});
