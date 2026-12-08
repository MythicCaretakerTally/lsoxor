/**
 * 用户故事：投资核心插件的详情页也有「通用 / 回放 / 代理」。
 *
 * 轨迹：打开 DSH → Plugins → 「投资 / Invest」详情页 → 看到偏好卡片新增的三个
 * 分组与控件 → 通用分区里的更新通道行切到 `next` 再切回 `latest`。断言分组标题、
 * 控件、代理输入框与通道名即 dist-tag，并留下整页截图。
 */
import { expect, test } from '@playwright/test';
import { appUrl, clickThroughGates, passModalGates } from '../../../support/trading.ts';

test('投资插件详情页里的通用、回放、代理分组', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2_000);
  await passModalGates(page);

  const plugins = page.getByRole('button', { name: /^Plugins$|^插件$/ }).first();
  await clickThroughGates(page, plugins);
  const card = page.getByRole('button', { name: /^(View|查看) (投资|Invest)$/ }).first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await clickThroughGates(page, card, { timeout: 10_000 });

  await expect(page.getByTestId('settings-board')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: /^(Appearance|外观)$/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^(General|通用)$/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^(Replay|回放)$/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^(Proxy|代理)$/ })).toBeVisible();

  await expect(page.getByTestId('settings-general-compact')).toBeVisible();
  await expect(page.getByTestId('settings-replay-speed')).toBeVisible();

  // 通用分区里的更新通道：右侧是更新按钮 + 通道下拉，通道名就是 npm dist-tag。
  const channelRow = page.getByTestId('settings-general-channel');
  await expect(channelRow).toBeVisible();
  await expect(channelRow.getByTestId('settings-channel-update')).toBeVisible();
  const channelMenu = channelRow.getByTestId('settings-channel-menu');
  await expect(channelMenu).toHaveText(/latest/);
  await channelMenu.click();
  await page.getByRole('menuitem', { name: 'next', exact: true }).click();
  await expect(channelMenu).toHaveText(/next/, { timeout: 30_000 });
  // 插件页是内部滚动容器:把这一行滚到视口中间再截图,别让它在底边被裁一半。
  await channelRow.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  await page.waitForTimeout(400);
  await page.screenshot({ path: testInfo.outputPath('invest-plugin-settings-channel.png'), fullPage: true });
  // 收尾：切回 latest，别把通道留给后面的故事。
  await channelMenu.click();
  await page.getByRole('menuitem', { name: 'latest', exact: true }).click();
  await expect(channelMenu).toHaveText(/latest/, { timeout: 30_000 });
  await expect(page.getByTestId('settings-proxy-url')).toBeVisible();
  await expect(page.getByTestId('settings-proxy-test')).toBeVisible();

  // 插件页是内部滚动容器：顶部与代理分组各拍一张，fullPage 不会替它滚。
  await page.getByTestId('settings-board').evaluate((element) => { element.scrollIntoView({ block: 'start' }); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: testInfo.outputPath('invest-plugin-settings-top.png'), fullPage: true });

  await page.getByTestId('settings-proxy').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: testInfo.outputPath('invest-plugin-settings.png'), fullPage: true });
});
