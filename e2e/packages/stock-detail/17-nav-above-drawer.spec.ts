/**
 * US-19：中等宽度的图表页里，导航条不被侧栏抽屉盖住。
 *
 * 轨迹：默认右侧栏打开标的详情 → 全屏侧栏 → 视口收到 800（图表容器仍在抽屉档，
 * 导航却已是左侧竖栏）→ 揭示导航 → 导航压在抽屉上面。
 *
 * 抽屉与导航都是浮层，但导航是应用 chrome：抽屉的 z-index 必须更低。这条故事
 * 量的是**点得到**，不是 CSS 里的数字：两者相交的那块，命中测试必须落在导航。
 *
 * @module e2e/packages/stock-detail/nav-above-drawer
 */

import { expect, test, type Page } from '@playwright/test';
import { envelope, mockDetail, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';

/** 应用自己的宽度与导航形态（`InvestApp` 量宽度后写到 app 根上）。 */
interface Layout {
  readonly width: number;
  readonly dock: string;
  readonly autohide: boolean;
  readonly covered: boolean;
}

async function layoutOf(page: Page): Promise<Layout> {
  return page.evaluate(() => {
    const app = document.querySelector('.dsh-invest-app');
    return {
      width: app === null ? 0 : app.getBoundingClientRect().width,
      dock: app?.getAttribute('data-layout') ?? '',
      autohide: app?.getAttribute('data-nav-autohide') === 'true',
      covered: app?.getAttribute('data-nav-covered') === 'true',
    };
  });
}

/** 揭示导航后，两者相交区域的中心命中的是谁。 */
async function overlapHit(page: Page): Promise<{ overlap: boolean; hitNav: boolean }> {
  return page.evaluate(() => {
    const nav = document.querySelector('.dsh-invest-nav');
    const panel = document.querySelector('.dsh-invest-chart-canvas .dsh-invest-stock-detail-panel');
    if (!(nav instanceof HTMLElement) || !(panel instanceof HTMLElement)) return { overlap: false, hitNav: false };
    const n = nav.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    const left = Math.max(n.left, p.left);
    const right = Math.min(n.right, p.right);
    const top = Math.max(n.top, p.top);
    const bottom = Math.min(n.bottom, p.bottom);
    if (right - left <= 2 || bottom - top <= 2) return { overlap: false, hitNav: false };
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return { overlap: true, hitNav: hit !== null && hit.closest('.dsh-invest-nav') !== null };
  });
}

test.describe('US-19 图表页导航不被抽屉盖住', () => {
  test('中等宽度下揭示左侧竖栏，抽屉让位', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await mockDetail(page, 'news', envelope('news', {
      items: [{ id: 'n1', title: '导航压层测试', source: '测试源', publishedAt: Date.now(), url: 'https://example.com/n1' }],
    }));
    await seedTencentSymbol(page, '600519');
    const panel = await openDetail(page);
    await expect(panel).toBeVisible();

    // 全屏侧栏（1400px 级），再把视口收进抽屉档的中段。
    const fullscreen = page.getByRole('button', { name: /^(Fullscreen|全屏)$/ }).first();
    await expect(fullscreen).toBeVisible({ timeout: 10_000 });
    await fullscreen.click();
    await page.waitForTimeout(800);
    await page.setViewportSize({ width: 800, height: 800 });
    await page.waitForTimeout(800);

    const layout = await layoutOf(page);
    // 800 宽落在两档之间：图表容器 ≤860（抽屉），应用宽度 >720（左侧竖栏）。
    expect(layout.width).toBeGreaterThan(720);
    expect(layout.dock).toBe('rail');
    expect(layout.autohide).toBe(true);
    expect(layout.covered).toBe(false);

    const drawer = await page.evaluate(() => {
      const main = document.querySelector('.dsh-invest-chart-canvas .vela-ws-main');
      const panel = document.querySelector('.dsh-invest-chart-canvas .dsh-invest-stock-detail-panel');
      if (!(main instanceof HTMLElement) || !(panel instanceof HTMLElement)) return null;
      const m = main.getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      return { mainX: m.x, mainRight: m.right, mainBottom: m.bottom, x: p.x, right: p.right, bottom: p.bottom, h: p.height, mainH: m.height };
    });
    expect(drawer).not.toBeNull();
    // 先确认它真是抽屉：全宽、贴画布下沿、只占下半屏。
    expect(Math.abs(drawer!.x - drawer!.mainX)).toBeLessThanOrEqual(2);
    expect(Math.abs(drawer!.right - drawer!.mainRight)).toBeLessThanOrEqual(2);
    expect(Math.abs(drawer!.bottom - drawer!.mainBottom)).toBeLessThanOrEqual(2);
    expect(drawer!.h).toBeLessThanOrEqual(drawer!.mainH * 0.6);

    /*
     * 竖栏自动收起时是位移 + 透明的隐藏态：用键盘焦点走产品自己的揭示路径，
     * 等过渡结束再取交点。隐藏态的导航 pointer-events 是 none，不揭示的话
     * 命中测试会落到抽屉上，测的就不是层级了。
     */
    await page.locator('.dsh-invest-nav-item').first().focus();
    await expect(page.locator('.dsh-invest-app')).toHaveAttribute('data-nav-revealed', 'true');
    await page.waitForTimeout(320);

    const hit = await overlapHit(page);
    // 800 宽下竖栏与抽屉必然相交；相交处必须命中导航。
    expect(hit.overlap).toBe(true);
    expect(hit.hitNav).toBe(true);
    await shot(page, testInfo, 's19-nav-over-drawer');

    // 收尾：退出全屏，别把放大状态留给后面的故事。
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(400);
    const exit = page.getByRole('button', { name: /^(Exit fullscreen|退出全屏)$/ }).first();
    if (await exit.isVisible().catch(() => false)) {
      await exit.click();
      await page.waitForTimeout(400);
    }
  });
});
