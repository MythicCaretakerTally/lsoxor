// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：插件详情页的「外部链接」开关，以及应用内打开后的浏览页。
 *
 * 轨迹：Plugins → 「投资」详情页 → 外部链接切到「应用内打开」→ 刷新后仍是应用内打开
 * → 左栏「投资」进工作台 → 设置 → 关于 → 点 GitHub → 关掉弹窗后，页面栈里压着一页
 * 应用内浏览器（地址是 github.com），返回回到底下那一页。
 *
 * 为什么点「关于」里的链接：它在**左栏全局面板**（`main` 席位）里、不依赖任何行情
 * 数据，是这条路径上最稳的一个外部链接。
 */
import { expect, test } from '@playwright/test';
import { appUrl, clickThroughGates, ensureRailNav, passModalGates, suppressOnboarding } from '../../../support/trading.ts';

/** 打开 Plugins 页并进入工作台详情页（桌面端装的就是这一页）。 */
async function openInvestPluginPage(page: import('@playwright/test').Page): Promise<void> {
  const plugins = page.getByRole('button', { name: /^Plugins$|^插件$/ }).first();
  await clickThroughGates(page, plugins);
  /*
   * 两种安装形态都认：桌面端装的是工作台组合包（`dsh-invest-workbench`，内核是它的
   * 一行），开发机/CI 的 e2e profile 装的是内核本身。偏好卡片现在两边都在，所以
   * 哪一个卡片在场就打开哪一个 —— 断言的是「插件详情页上有这张卡片」。
   */
  const workbenchCard = page.getByRole('button', { name: /^(View|查看) (DSH Invest Workbench|大烧货投资)/ }).first();
  const coreCard = page.getByRole('button', { name: /^(View|查看) (投资|Invest)$/ }).first();
  await expect(coreCard.or(workbenchCard)).toBeVisible({ timeout: 20_000 });
  const workbench = (await workbenchCard.count()) > 0;
  await clickThroughGates(page, workbench ? workbenchCard : coreCard, { timeout: 10_000 });
  await expect(page.getByTestId('settings-board')).toBeVisible({ timeout: 20_000 });
  // 工作台页上偏好卡片与数据源总览并存（卡片排在总览前面）；内核页没有总览。
  if (workbench) await expect(page.getByTestId('plugin-summary')).toBeVisible({ timeout: 20_000 });
}

/** 外部链接那一行的下拉触发按钮（可访问名称带当前取值）。 */
function externalLinksTrigger(page: import('@playwright/test').Page) {
  return page.getByRole('button', { name: /^(External links|外部链接):/ }).first();
}

test('外部链接开关写进宿主偏好，左栏全局面板里点链接压一页应用内浏览器', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await suppressOnboarding(page);
  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2_000);
  await passModalGates(page);

  // 1. 默认是「浏览器打开」：升级后点链接的去向不变。
  await openInvestPluginPage(page);
  const trigger = externalLinksTrigger(page);
  await trigger.scrollIntoViewIfNeeded();
  await expect(trigger).toContainText(/Open in browser|浏览器打开/);
  await page.screenshot({ path: testInfo.outputPath('external-links-default.png'), fullPage: true });

  // 2. 切到「应用内打开」，按钮上立刻显示新取值（乐观回显）。
  await trigger.click();
  await page.getByRole('menuitem', { name: /^(Open in app|应用内打开)$/ }).click();
  await expect(trigger).toContainText(/Open in app|应用内打开/);
  await page.screenshot({ path: testInfo.outputPath('external-links-in-app.png'), fullPage: true });

  // 3. 刷新后还是它：说明写进了宿主的偏好（volatile 字段），不只是屏幕上的状态。
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1_500);
  await passModalGates(page);
  await openInvestPluginPage(page);
  await expect(externalLinksTrigger(page)).toContainText(/Open in app|应用内打开/);

  // 4. 从左栏入口进工作台（main 席位）→ 图表页 → 设置 → 关于。
  const entry = page.getByRole('button', { name: /^(Invest|投资)$/ }).first();
  await expect(entry).toBeVisible({ timeout: 20_000 });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await passModalGates(page);
    try {
      await entry.click({ timeout: 5_000 });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      await page.waitForTimeout(600);
    }
  }
  await expect(page.locator('.dsh-invest-home-root, .dsh-invest-chart-root').first())
    .toBeVisible({ timeout: 20_000 });
  const chartNav = page.locator('.dsh-invest-nav-item[data-nav-id="chart"]');
  if (await chartNav.isVisible().catch(() => false)) {
    await ensureRailNav(page);
    await chartNav.click({ timeout: 8_000 });
  }

  const dialog = page.locator('.dsh-invest-dialog');
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await passModalGates(page);
    if (await dialog.isVisible().catch(() => false)) break;
    await page.locator('.dsh-invest-chart-settings').click({ timeout: 2_000 }).catch(() => {});
    await page.waitForTimeout(300);
  }
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('tab', { name: /^(About|关于)$/ }).click({ timeout: 10_000 });
  const github = dialog.locator('.dsh-invest-dialog-link', { hasText: 'GitHub' }).first();
  await expect(github).toBeVisible({ timeout: 10_000 });

  /*
   * 右键：宿主的链接菜单（我们注册的 `dsh-invest.link` 目标族）给出三个动作。
   * 「在应用内打开」此刻可用（左侧栏全局面板就是 main 席位），点它 —— 与左键按偏好
   * 打开是同一条落点，但这次是用户的显式选择。
   */
  await github.click({ button: 'right', timeout: 10_000 });
  await expect(page.getByRole('menu')).toBeVisible({ timeout: 10_000 });
  const inAppItem = page.getByRole('menuitem', { name: /^(Open in app|在应用内打开)$/ });
  const browserItem = page.getByRole('menuitem', { name: /^(Open in browser|在浏览器打开)$/ });
  const copyItem = page.getByRole('menuitem', { name: /^(Copy link|复制链接)$/ });
  await expect(inAppItem).toBeVisible();
  await expect(browserItem).toBeVisible();
  await expect(copyItem).toBeVisible();
  // 每一项都有图标（我们自己注册在宿主 contextMenu.icon 席位上的渲染器）。
  for (const item of [inAppItem, browserItem, copyItem]) {
    await expect(item.locator('svg').first()).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath('external-links-menu.png') });
  await inAppItem.click({ timeout: 8_000 });

  // 应用内打开：没有弹出新页面，弹窗还在（我们只是往页面栈里压了一页）。
  await page.waitForTimeout(400);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^(Close|关闭)$/i }).first().click({ timeout: 8_000 });
  await expect(dialog).toBeHidden({ timeout: 10_000 });

  const browserPage = page.locator('.dsh-invest-browser-page');
  await expect(browserPage).toBeVisible({ timeout: 10_000 });
  await expect(browserPage.locator('.dsh-invest-browser-page-address')).toContainText('github.com');
  await expect(browserPage.locator('.dsh-invest-page-title')).toContainText('GitHub');
  /*
   * GitHub 对所有页面回 `X-Frame-Options: DENY`：探测必须判死并给替代面板，
   * 而不是一帧空白。这一条同时验证 host 的 `/browser-probe` 真的被调用、
   * 响应头被读对。
   */
  const blocked = browserPage.locator('[data-testid="browser-page-blocked"]');
  await expect(blocked).toBeVisible({ timeout: 25_000 });
  await expect(blocked).toContainText('github.com');
  await page.screenshot({ path: testInfo.outputPath('external-links-embed-blocked.png') });

  // 「仍然加载」是用户明确的绕过：iframe 放回来，站点自己的策略仍可能不给内容。
  const frame = browserPage.locator('[data-testid="browser-page-frame"]');
  await browserPage.getByRole('button', { name: /^(Load anyway|仍然加载)$/ }).click({ timeout: 8_000 });
  await expect(frame).toBeVisible({ timeout: 10_000 });
  expect(await frame.getAttribute('src')).toContain('github.com');
  await page.screenshot({ path: testInfo.outputPath('external-links-browser-page.png') });

  // 5. 返回回到底下的工作台。
  await browserPage.locator('.dsh-invest-page-back').click({ timeout: 8_000 });
  await expect(page.locator('.dsh-invest-browser-page')).toHaveCount(0);
  await expect(page.locator('.dsh-invest-chart-root')).toBeVisible({ timeout: 15_000 });
});
