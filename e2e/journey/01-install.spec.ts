/**
 * 用户故事 J1：装好之后第一次打开，能不能找到投资面板。
 *
 * 「装包」本身是宿主插件管理器/命令行的事（e2e 由 `scripts/e2e.mjs` 完成），这里
 * 钉的是装完后的可观察结果：入口在左栏、七个页面都在、host 路由真的在应答。
 */
import { expect, test } from '@playwright/test';
import { NAV_IDS, openInvest } from './helpers.ts';

test.describe('US-41 装包后的第一眼', () => {
  test('左栏有入口，七个页面都在，health 正常', async ({ page }, testInfo) => {
    await openInvest(page);

    // 左栏全局面板的入口是默认路径；右侧栏 tab 是另一个席位。
    await expect(page.getByRole('button', { name: /^Invest$|^投资$/ }).first()).toBeVisible();

    const nav = page.locator('.dsh-invest-nav-item');
    await expect(nav).toHaveCount(NAV_IDS.length);
    for (const id of NAV_IDS) {
      await expect(page.locator(`.dsh-invest-nav-item[data-nav-id="${id}"]`)).toBeVisible();
    }

    // host 半装上了：版本与存储都读得到，而不是 404。
    const health = await page.evaluate(async () => {
      const response = await fetch('/dsh-invest/health');
      return { status: response.status, body: await response.json() as Record<string, unknown> };
    });
    expect(health.status).toBe(200);
    expect(health.body['ok']).toBe(true);
    expect(health.body['name']).toBe('dsh-invest');
    expect(typeof health.body['version']).toBe('string');

    await page.screenshot({ path: testInfo.outputPath('journey-installed.png'), fullPage: true });
  });
});
