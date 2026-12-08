// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事:首页头像右边的插件更新按钮。
 *
 * 检查请求由 `page.route` 替身回答(真装包会把 e2e 的 profile 改掉),更新过程本身
 * 由单测钉住;这里只证明**真页面里的位置、文案、确认弹窗、窄容器降级与一次性提示**。
 *
 * 行为轨迹:注入「有新版本」→ 按钮出现在头像右边 → 点开确认 → 取消 →
 * 种一条 pending 并重载(模拟更新把自己拆掉后重挂)→ 看到成功提示 →
 * 种一条失败结果 → 看到回滚提示 → 320 宽下只剩图标与强调点。
 */

import { expect, test } from '@playwright/test';
import { homeRoot, openHome } from '../../support/home.ts';

/** 替身回答的检查结论。 */
type Mode =
  | { readonly kind: 'available' }
  | { readonly kind: 'up-to-date' };

/** 安装包的展示数据。 */
const BUNDLE = { name: 'dsh-invest-workbench', title: { zh: '大烧货投资', en: 'Invest workbench' } };

test.describe('US-6 插件更新按钮', () => {
  test('有新版本 → 确认弹窗 → 重挂后的一次性提示 → 窄容器降级', async ({ page }, testInfo) => {
    let mode: Mode = { kind: 'available' };
    await page.route('**/dsh-invest/update-check*', async (route) => {
      const body = mode.kind === 'available'
        ? {
          check: { state: 'available', bundle: { ...BUNDLE, installed: '0.2.0' }, latest: '0.2.1' },
          checkedAt: Date.now(),
          cached: false,
        }
        : {
          check: { state: 'up-to-date', bundle: { ...BUNDLE, installed: '0.2.1' } },
          checkedAt: Date.now(),
          cached: false,
        };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });

    const root = await openHome(page);
    const button = root.locator('.dsh-invest-home-update');
    await expect(button).toBeVisible({ timeout: 20_000 });
    await expect(button).toHaveAttribute('aria-label', /0\.2\.0 → 0\.2\.1/);
    await expect(button).toContainText(/新版本|Update/);
    await page.screenshot({ path: testInfo.outputPath('update-available.png') });

    // ── 确认弹窗:版本、回滚说明与执行会话警告都在;取消不发安装 ──
    await button.click();
    const dialog = page.locator('.dsh-invest-home-update-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/0\.2\.0/);
    await expect(dialog).toContainText(/0\.2\.1/);
    await expect(dialog).toContainText(/重新装回|reinstalls/);
    await expect(dialog).toContainText(/执行会话|executor sessions/);
    await page.screenshot({ path: testInfo.outputPath('update-confirm.png') });
    await dialog.getByRole('button', { name: /取消|Cancel/ }).first().click();
    await expect(dialog).toHaveCount(0);

    /*
     * ── 更新把自己拆掉之后:新代码读 pending + 已装版本,补一条成功提示 ──
     * 真更新在 e2e 里不做,这里直接种 pending 并让替身说「已经是 0.2.1」。
     */
    mode = { kind: 'up-to-date' };
    await page.evaluate((name) => {
      localStorage.setItem('dsh-invest:update:v1', JSON.stringify({ bundle: name, from: '0.2.0', to: '0.2.1', at: Date.now() }));
      sessionStorage.removeItem('dsh-invest:update:receipt:v1');
    }, BUNDLE.name);
    await page.reload({ waitUntil: 'load' });
    const after = await openHome(page);
    const banner = after.locator('.dsh-invest-home-update-banner');
    await expect(banner).toBeVisible({ timeout: 20_000 });
    await expect(banner).toContainText(/已更新到 v0\.2\.1|Updated to v0\.2\.1/);
    await expect(banner).toHaveAttribute('data-outcome', 'applied');
    // 成功之后按钮不再说「有新版本」。
    await expect(after.locator('.dsh-invest-home-update')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('update-applied.png') });

    // 提示条是一次性的:关掉之后重挂也不再出现。
    await banner.locator('.dsh-invest-home-update-banner-close').click();
    await expect(after.locator('.dsh-invest-home-update-banner')).toHaveCount(0);

    // ── 失败且已回滚:下一次挂载的提示说「装回了旧版本」 ──
    await page.evaluate((name) => {
      sessionStorage.setItem('dsh-invest:update:receipt:v1', JSON.stringify({
        bundle: name, from: '0.2.0', to: '0.2.1', at: Date.now(), outcome: 'failed', restored: true, message: 'registry reset',
      }));
      localStorage.removeItem('dsh-invest:update:v1');
    }, BUNDLE.name);
    await page.reload({ waitUntil: 'load' });
    const failed = await openHome(page);
    const failedBanner = failed.locator('.dsh-invest-home-update-banner');
    await expect(failedBanner).toBeVisible({ timeout: 20_000 });
    await expect(failedBanner).toHaveAttribute('data-outcome', 'failed');
    await expect(failedBanner).toContainText(/装回|reinstalled/);
    await page.screenshot({ path: testInfo.outputPath('update-failed.png') });

    // ── 窄视图:文字标签让位给图标 + 强调点(容器查询) ──
    await page.setViewportSize({ width: 320, height: 640 });
    await page.waitForTimeout(400);
    const narrowButton = failed.locator('.dsh-invest-home-update');
    await expect(narrowButton).toBeVisible({ timeout: 20_000 });
    const styles = await narrowButton.evaluate((element) => {
      const label = element.querySelector('.dsh-invest-home-update-label');
      const dot = element.querySelector('.dsh-invest-home-update-dot');
      return {
        label: label === null ? 'missing' : getComputedStyle(label).display,
        dot: dot === null ? 'missing' : getComputedStyle(dot).display,
        width: Math.round(element.getBoundingClientRect().width),
      };
    });
    expect(styles.label).toBe('none');
    expect(styles.dot).not.toBe('none');
    expect(styles.width).toBeLessThanOrEqual(40);
    await page.screenshot({ path: testInfo.outputPath('update-narrow.png') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(homeRoot(page)).toBeVisible();
  });
});
