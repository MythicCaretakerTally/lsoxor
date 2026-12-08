// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：管理工作区。
 *
 * 用户从「策略 → 更多 → 管理工作区」进来，这里只管理执行会话：头部给出计数与
 * 新建策略入口，正文是执行会话卡与它自己的创建表单。策略列表与手动创建卡在
 * 策略 tab 里，不在这一页重复。
 *
 * 版式验收：侧栏宽度、全屏、深色与 390px 手机四种形态都截一张，
 * 并断言手机宽度下不出现横向溢出。
 */
import { expect, test } from '@playwright/test';
import { openManageWorkspace, openTrading, seedJsonlSession, unique } from '../../support/trading.ts';
import { shot } from '../../support/shot.ts';

/** 宿主深浅色由 html/body 的属性驱动；切换后等一帧让 CSS 变量生效。 */
async function setTheme(page: import('@playwright/test').Page, dark: boolean): Promise<void> {
  await page.evaluate((enabled) => {
    for (const element of [document.documentElement, document.body]) {
      if (enabled) {
        element.setAttribute('data-ds-dark-theme', '');
        element.setAttribute('data-theme', 'dark');
      } else {
        element.removeAttribute('data-ds-dark-theme');
        element.removeAttribute('data-theme');
      }
    }
  }, dark);
  await page.waitForTimeout(200);
}

test.describe('US-50 管理工作区', () => {
  test('只管理执行会话，侧栏/全屏/深色/手机重排', async ({ page }, testInfo) => {
    await openTrading(page);
    // 列表工具栏比策略数据晚到；openTrading 可能刚好停在列表上，这里等到「更多」再进。
    await openManageWorkspace(page);
    const manage = page.getByTestId('manage-page');
    await expect(manage).toBeVisible({ timeout: 30_000 });

    // 页面标题与汇总先回答这一页现在有什么。返回按钮在页面头部，与标题同一行。
    await expect(manage.getByRole('heading', { name: /管理工作区|Manage workspace/i })).toBeVisible();
    await expect(manage.locator('.dsh-invest-manage-head').getByTestId('manage-back')).toBeVisible();
    await expect(manage.locator('.dsh-invest-manage-summary')).toContainText(/个执行会话|executor session/i);
    await expect(manage.getByTestId('manage-new-strategy')).toBeVisible();
    await expect(manage.getByRole('heading', { name: /^(执行会话|Executor Sessions)$/ })).toBeVisible();

    // 策略列表与手动创建卡已经移出这一页；策略只在建会话的下拉里出现。
    await expect(manage.getByRole('heading', { name: /^(策略|Strategies)$/ })).toHaveCount(0);
    await expect(manage.getByTestId('strategy-id')).toHaveCount(0);
    await expect(manage.getByTestId('strategy-name')).toHaveCount(0);
    await expect(manage.getByTestId('strategy-create')).toHaveCount(0);

    // 执行会话卡自带创建路径：策略、风控与执行目标。
    await expect(manage.getByTestId('session-strategy')).toBeVisible();
    await expect(manage.getByTestId('session-risk')).toBeVisible();
    // 新工作区没有交易账户时表单会落到本地模拟盘;两侧都要能切回来。
    await manage.locator('#manage-target-account').click();
    await expect(manage.getByTestId('session-account')).toBeVisible();
    await expect(manage.getByTestId('session-create')).toBeVisible();
    await manage.locator('#manage-target-paper').click();
    await expect(manage.getByTestId('session-paper-executor')).toBeVisible();
    await shot(page, testInfo, 'manage-sidebar-light');

    // 用 HTTP seed 落一条策略与它的一条 paper 执行会话；刷新后卡里要有这一行。
    const name = unique('Manage Strategy');
    const seeded = await seedJsonlSession(page, name, 'e2e-manage');
    await manage.getByTestId('manage-refresh').click();
    const sessionRow = manage.locator('.dsh-invest-manage-item', { hasText: seeded.executorSessionId }).first();
    await expect(sessionRow).toBeVisible({ timeout: 20_000 });
    await expect(sessionRow).toContainText(name);
    await expect(sessionRow.locator('.dsh-invest-status')).toBeVisible();
    await expect(sessionRow.getByTestId(`manage-session-open-${seeded.executorSessionId}`)).toBeVisible();
    await shot(page, testInfo, 'manage-sidebar-rows');

    // 全屏也只铺一张卡：单列，不再并排。
    await page.locator('[data-sidebar-right-mode="fullscreen"]').click();
    await page.waitForTimeout(500);
    // 宽档的导航是自动收起的浮层,切档时先亮 3s;等它自己收回去再截图。
    await page.waitForTimeout(3600);
    await expect(manage).toBeVisible();
    const columns = await manage.locator('.dsh-invest-manage-grid').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length);
    expect(columns).toBe(1);
    await shot(page, testInfo, 'manage-wide-light');

    await setTheme(page, true);
    await shot(page, testInfo, 'manage-wide-dark');
    await setTheme(page, false);
    await page.locator('[data-sidebar-right-mode="push"]').click();
    await page.waitForTimeout(400);

    // 手机：单列、表单控件可点、页面不横向溢出。
    await page.setViewportSize({ width: 390, height: 900 });
    await page.waitForTimeout(450);
    await expect(manage).toBeVisible();
    const single = await manage.locator('.dsh-invest-manage-grid').evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length);
    expect(single).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, testInfo, 'manage-phone');

    await page.setViewportSize({ width: 1440, height: 900 });

    // 头部返回按钮回到策略列表。
    await manage.getByTestId('manage-back').click();
    await expect(manage).toBeHidden({ timeout: 15_000 });
    await expect(page.locator('.dsh-invest-strategy-list')).toBeVisible({ timeout: 20_000 });
  });
});
