// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户故事：图表页在手机上的 chrome。
 *
 * 轨迹：390×844（触屏）打开图表 → 一级导航翻到底部横排（图标上、文字下）
 * → Vela 从 desktop topbar 切成 mobile 底栏 → 打开布局弹层 / 更多抽屉
 * → 再压到 320、横屏 844×390、平板 768×1024。
 *
 * 断言的是「手机版是不是重新排布」而不是「缩小后还能看」：topbar 必须退场、
 * 底部导航与 Vela 底栏的入口必须都在、可点目标 ≥48px、整页没有横向溢出。
 * 桌面回归单独一条：1440 下仍是 topbar + 左侧竖排导航（图标上、文字下）。
 *
 * @module e2e/packages/chart/mobile
 */

import { expect, test, type Page } from '@playwright/test';
import { openChartTabs, revealRailNav } from '../../support/chart.ts';

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly right: number;
  readonly bottom: number;
}

interface NavItemFacts {
  readonly id: string | null;
  readonly label: string | null;
  readonly w: number;
  readonly h: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly labelDisplay: string;
}

interface MobileFacts {
  readonly layout: string | null;
  readonly topbar: string | null;
  readonly mobilebar: Rect | null;
  readonly bodyOverflowX: number;
  readonly pageOverflowX: number;
  readonly rootOverflowX: number;
  readonly navLayout: string | null;
  readonly navDirection: string;
  readonly navRadius: string;
  readonly navShadow: string;
  readonly nav: Rect | null;
  readonly app: Rect | null;
  readonly navItems: readonly NavItemFacts[];
  readonly settings: Rect | null;
  readonly tabClose: Rect | null;
  readonly mobileItems: readonly { label: string | null; h: number; hidden: boolean }[];
}

/** 读一次手机版布局事实。 */
async function factsOf(page: Page): Promise<MobileFacts> {
  return page.evaluate(() => {
    const rect = (selector: string): Rect | null => {
      const el = document.querySelector(selector);
      if (el === null) return null;
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y, w: box.width, h: box.height, right: box.right, bottom: box.bottom };
    };
    const root = document.querySelector('.dsh-invest-chart-root') as HTMLElement | null;
    const vela = document.querySelector('.dsh-invest-chart-canvas .vela-workspace') as HTMLElement | null;
    const topbar = document.querySelector('.vela-widget-topbar') as HTMLElement | null;
    const navEl = document.querySelector<HTMLElement>('.dsh-invest-nav');
    const appEl = document.querySelector<HTMLElement>('.dsh-invest-app');
    return {
      layout: vela?.dataset['layout'] ?? null,
      topbar: topbar === null ? null : getComputedStyle(topbar).display,
      mobilebar: rect('.vela-mobilebar'),
      bodyOverflowX: document.body.scrollWidth - document.body.clientWidth,
      pageOverflowX: document.documentElement.scrollWidth - innerWidth,
      rootOverflowX: root === null ? 0 : root.scrollWidth - root.clientWidth,
      navLayout: appEl?.getAttribute('data-layout') ?? null,
      navDirection: navEl === null ? '' : getComputedStyle(navEl).flexDirection,
      navRadius: navEl === null ? '' : getComputedStyle(navEl).borderRadius,
      navShadow: navEl === null ? '' : getComputedStyle(navEl).boxShadow,
      nav: rect('.dsh-invest-nav'),
      app: rect('.dsh-invest-app'),
      navItems: [...document.querySelectorAll<HTMLElement>('.dsh-invest-nav-item')].map((el) => {
        const box = el.getBoundingClientRect();
        const label = el.querySelector<HTMLElement>('.dsh-invest-nav-label');
        return {
          id: el.getAttribute('data-nav-id'),
          label: label?.textContent ?? null,
          w: box.width,
          h: box.height,
          centerX: box.x + box.width / 2,
          centerY: box.y + box.height / 2,
          labelDisplay: label === null ? '' : getComputedStyle(label).display,
        };
      }),
      settings: rect('.dsh-invest-chart-settings'),
      tabClose: rect('.dsh-invest-chart-tab-close'),
      mobileItems: [...document.querySelectorAll<HTMLElement>('.vela-mobilebar .vela-mb-item')].map((el) => {
        const box = el.getBoundingClientRect();
        return { label: el.getAttribute('aria-label'), h: box.height, hidden: el.hidden };
      }),
    };
  });
}

/**
 * 一级导航的页面清单与顺序。
 *
 * 随 e2e profile 装了哪些页面插件而变：核心注册图表/策略，home / market /
 * watchlist / asset 各注册自己那页；顺序由各插件的 order 决定。
 */
const NAV_IDS = ['home', 'chart', 'market', 'watchlist', 'assets', 'strategy', 'me'] as const;

test.describe('图表的手机 chrome', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('390 下导航翻到底部、切 Vela mobile 底栏；布局/更多/交易面板都能操作', async ({ page }, testInfo) => {
    test.slow();
    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-chart-canvas .vela-workspace')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.vela-mobilebar')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);

    const phone = await factsOf(page);
    expect(phone.layout).toBe('mobile');
    expect(phone.topbar).toBe('none');
    expect(phone.mobilebar).not.toBeNull();
    expect(phone.mobilebar!.w).toBeGreaterThan(300);
    expect(phone.bodyOverflowX).toBe(0);
    expect(phone.pageOverflowX).toBe(0);
    expect(phone.rootOverflowX).toBe(0);

    // 一级导航：底部横排、三个按钮、图标上文字下、每个 ≥48px。
    expect(phone.navLayout).toBe('bottom');
    expect(phone.navDirection).toBe('row');
    expect(phone.navItems.map((one) => one.id)).toEqual(NAV_IDS);
    for (const item of phone.navItems) {
      expect(item.label, item.id ?? 'item').not.toBe('');
      expect(item.labelDisplay, item.id ?? 'item').not.toBe('none');
      expect(item.h, item.id ?? 'item').toBeGreaterThanOrEqual(48);
      expect(item.w, item.id ?? 'item').toBeGreaterThanOrEqual(56);
    }
    // 水平排列：中心点在一条线上，x 递增。
    const first = phone.navItems[0]!;
    for (const item of phone.navItems) {
      expect(Math.abs(item.centerY - first.centerY)).toBeLessThan(2);
    }
    for (let index = 1; index < phone.navItems.length; index += 1) {
      expect(phone.navItems[index]!.centerX).toBeGreaterThan(phone.navItems[index - 1]!.centerX);
    }
    // 导航贴着面板底边的平面横栏：不是浮起的胶囊卡片，也不留左右外边距。
    expect(phone.nav).not.toBeNull();
    expect(phone.app).not.toBeNull();
    expect(phone.nav!.bottom).toBeCloseTo(phone.app!.bottom, 0);
    expect(phone.nav!.x).toBeCloseTo(phone.app!.x, 0);
    expect(phone.app!.right - phone.nav!.right).toBeLessThanOrEqual(1);
    expect(phone.navRadius).toBe('0px');
    expect(phone.navShadow).toBe('none');
    expect(phone.nav!.y).toBeGreaterThan(phone.app!.y + phone.app!.h / 2);
    // 设置按钮还在（图表页自己的动作），触控目标 40px。
    expect(phone.settings).not.toBeNull();
    expect(phone.settings!.w).toBeGreaterThanOrEqual(40);
    expect(phone.settings!.h).toBeGreaterThanOrEqual(40);

    expect(phone.tabClose).not.toBeNull();
    expect(phone.tabClose!.w).toBeGreaterThanOrEqual(40);
    expect(phone.tabClose!.h).toBeGreaterThanOrEqual(40);

    // Vela 底栏入口：布局、回放、更多都在；可见项一律 44px 高。
    const bar = page.locator('.vela-mobilebar');
    await expect(bar.getByRole('button', { name: /布局|Layout/ })).toBeVisible();
    await expect(bar.getByRole('button', { name: /回放|Replay/ })).toBeVisible();
    await expect(bar.getByRole('button', { name: /更多|More/ })).toBeVisible();
    for (const item of phone.mobileItems.filter((one) => !one.hidden)) {
      expect(item.h, item.label ?? 'item').toBeGreaterThanOrEqual(44);
    }
    // 底栏的 symbol 格要贴显示名/裸 ticker：Vela 写的是 parseSymbol().ticker，
    // 三段式标的（BINANCE:spot:BTC/USDT）漏改就会露出 `spot:` 市场段。
    await expect(bar.locator('.vela-mb-symbol')).not.toContainText(':');

    await page.screenshot({ path: testInfo.outputPath('chart-mobile-390.png') });

    // 标签菜单也是图表页的一部分：320 宽也装得下，行高 44 才点得中。
    await page.locator('.dsh-invest-chart-tabs-menu').click();
    const menu = page.locator('.dsh-invest-workspace-popover');
    await expect(menu).toBeVisible({ timeout: 10_000 });
    const menuBox = await menu.boundingBox();
    expect(menuBox).not.toBeNull();
    expect(menuBox!.x).toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(391);
    const menuItemHeights = await menu.locator('.dsh-invest-workspace-item').evaluateAll(
      (nodes) => nodes.map((node) => node.getBoundingClientRect().height),
    );
    expect(menuItemHeights.length).toBeGreaterThan(0);
    for (const height of menuItemHeights) expect(height).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: testInfo.outputPath('chart-mobile-menu.png') });
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0, { timeout: 10_000 });

    // 布局弹层：手机上没有 topbar 触发点，要贴边且不出视口；再点一次要能关掉。
    const layoutTrigger = bar.getByRole('button', { name: /布局|Layout/ });
    await layoutTrigger.click();
    const popover = page.locator('.dsh-invest-layout-popover');
    await expect(popover).toBeVisible({ timeout: 10_000 });
    const popoverBox = await popover.boundingBox();
    expect(popoverBox).not.toBeNull();
    expect(popoverBox!.x).toBeGreaterThanOrEqual(0);
    expect(popoverBox!.x + popoverBox!.width).toBeLessThanOrEqual(391);
    expect(popoverBox!.y + popoverBox!.height).toBeLessThanOrEqual(845);
    await page.screenshot({ path: testInfo.outputPath('chart-mobile-layout.png') });
    await layoutTrigger.click();
    await expect(popover).toHaveCount(0, { timeout: 10_000 });

    // 更多抽屉：桌面 topbar 的截图/面板/样式入口都搬到这里。
    await bar.getByRole('button', { name: /更多|More/ }).click();
    await expect(page.locator('.vela-md-actions')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.vela-md-list')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('chart-mobile-more.png') });
    await page.keyboard.press('Escape');

    // 320 回归档：仍不横向溢出，底部导航仍完整。
    await page.setViewportSize({ width: 320, height: 568 });
    await page.waitForTimeout(400);
    const small = await factsOf(page);
    expect(small.layout).toBe('mobile');
    expect(small.bodyOverflowX).toBe(0);
    expect(small.pageOverflowX).toBe(0);
    expect(small.rootOverflowX).toBe(0);
    expect(small.navLayout).toBe('bottom');
    for (const item of small.navItems) expect(item.h, item.id ?? 'item').toBeGreaterThanOrEqual(48);
    await page.screenshot({ path: testInfo.outputPath('chart-mobile-320.png') });

    // 横屏 844×390：够宽但很矮，导航仍走底部（高度比宽度更紧）。
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(400);
    const landscape = await factsOf(page);
    expect(landscape.layout).toBe('mobile');
    expect(landscape.pageOverflowX).toBe(0);
    expect(landscape.mobilebar).not.toBeNull();
    expect(landscape.navLayout).toBe('bottom');
    expect(landscape.navDirection).toBe('row');
    await page.screenshot({ path: testInfo.outputPath('chart-mobile-landscape.png') });

    // 平板 768×1024：Vela 仍是 mobile(粗指针)；右侧栏面板没有变宽到 720 以上，
    // 所以导航继续底部横排（左侧竖排由桌面全屏侧栏那条故事覆盖）。
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.waitForTimeout(400);
    const tablet = await factsOf(page);
    expect(tablet.layout).toBe('mobile');
    expect(tablet.pageOverflowX).toBe(0);
    expect(tablet.rootOverflowX).toBe(0);
    expect(tablet.navLayout).toBe('bottom');
    expect(tablet.navDirection).toBe('row');
    for (const item of tablet.navItems) expect(item.h, item.id ?? 'item').toBeGreaterThanOrEqual(48);
    await page.screenshot({ path: testInfo.outputPath('chart-mobile-tablet.png') });
  });

  test('390 下切换标的：行内加入自选先让位，标的名不被挤掉', async ({ page }, testInfo) => {
    test.slow();
    await openChartTabs(page);
    const bar = page.locator('.vela-mobilebar');
    await expect(bar).toBeVisible({ timeout: 20_000 });
    // 点导航「图表」会把快捷浮层带出来；触屏上没有悬停，点画布空白处收起它。
    const quickSwitch = page.locator('.dsh-invest-nav-popover');
    if (await quickSwitch.count() > 0) {
      const canvas = page.locator('.dsh-invest-chart-canvas');
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.click(box!.x + 40, box!.y + 40);
      await expect(quickSwitch).toBeHidden({ timeout: 10_000 });
    }
    await bar.locator('.vela-mb-symbol').click();

    const dialog = page.getByTestId('batch-dialog');
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    const row = dialog.locator('.dsh-invest-watchlist-add-row').first();
    await expect(row).toBeVisible({ timeout: 60_000 });

    // 名称吃满让出来的宽度：至少读得出十来个字，而不是只剩省略号。
    const name = row.locator('.dsh-invest-watchlist-add-name');
    await expect(name).toBeVisible();
    await expect.poll(
      () => name.evaluate((el) => el.getBoundingClientRect().width),
      { timeout: 20_000 },
    ).toBeGreaterThan(150);

    // 行内加入自选还在 DOM 里，只是窄屏收起来；价格留着。
    const save = row.locator('.dsh-invest-watchlist-add-save');
    await expect(save).toHaveCount(1, { timeout: 20_000 });
    await expect(save).toBeHidden();
    await expect(row.locator('.dsh-invest-watchlist-add-price')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('chart-mobile-symbol-search.png') });
  });
});

test.describe('图表的桌面回归', () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false });

  test('1440 下仍是 Vela topbar；默认侧栏走底部导航，全屏侧栏才竖排到左侧', async ({ page }, testInfo) => {
    test.slow();
    await openChartTabs(page);
    await expect(page.locator('.dsh-invest-chart-canvas .vela-workspace')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(500);

    const desktop = await factsOf(page);
    expect(desktop.layout).toBe('desktop');
    expect(desktop.topbar).not.toBe('none');
    expect(desktop.mobilebar).not.toBeNull();
    expect(desktop.mobilebar!.w).toBe(0);
    expect(desktop.bodyOverflowX).toBe(0);
    expect(desktop.pageOverflowX).toBe(0);

    /*
     * 默认右侧栏约 600~660px：竖栏会吃掉 60px 并把 Vela 挤进手机布局，所以
     * 这一档走底部横排（图标上文字下），图表宽度保持与改动前一致。
     */
    expect(desktop.navLayout).toBe('bottom');
    expect(desktop.navDirection).toBe('row');
    expect(desktop.navItems.map((one) => one.id)).toEqual(NAV_IDS);
    for (const item of desktop.navItems) {
      expect(item.labelDisplay).not.toBe('none');
      expect(item.h).toBeGreaterThanOrEqual(48);
    }
    // 设置仍是小图标按钮（22px），没被手机档抬成 40px。
    expect(desktop.settings).not.toBeNull();
    expect(desktop.settings!.h).toBeLessThan(40);
    await page.screenshot({ path: testInfo.outputPath('chart-desktop.png') });

    /*
     * 宽档在**全屏侧栏**里出现：竖排、整组垂直居中、图标上文字下。默认 600 的侧栏
     * 不算宽屏 —— 判据跟随面板宽度，而不是视口。
     */
    const fullscreen = page.getByRole('button', { name: /^(Fullscreen|全屏)$/ }).first();
    await expect(fullscreen).toBeVisible({ timeout: 10_000 });
    await fullscreen.click();
    await page.waitForTimeout(600);

    /*
     * 宽档竖栏自动收起：从底部换到左侧时先亮 3 秒（让人看见导航在哪），之后才
     * 滑到屏幕外。先等这段 peek 结束，再从左边缘把它拉出来量。
     */
    const appLocator = page.locator('.dsh-invest-app');
    await expect(appLocator).toHaveAttribute('data-nav-revealed', 'true', { timeout: 10_000 });
    await expect(appLocator).toHaveAttribute('data-nav-revealed', 'false', { timeout: 6_000 });
    await page.waitForTimeout(300);
    const appBox = await appLocator.boundingBox();
    const hiddenNav = await page.locator('.dsh-invest-nav').boundingBox();
    expect(appBox).not.toBeNull();
    expect(hiddenNav).not.toBeNull();
    expect(hiddenNav!.x + hiddenNav!.width).toBeLessThanOrEqual(appBox!.x + 1);
    await revealRailNav(page);

    const wide = await factsOf(page);
    expect(wide.navLayout).toBe('rail');
    expect(wide.navDirection).toBe('column');
    expect(wide.nav).not.toBeNull();
    expect(wide.navItems.map((one) => one.id)).toEqual(NAV_IDS);
    const first = wide.navItems[0]!;
    for (const item of wide.navItems) {
      expect(Math.abs(item.centerX - first.centerX)).toBeLessThan(2);
      expect(item.h).toBeGreaterThanOrEqual(52);
      expect(item.labelDisplay).not.toBe('none');
    }
    for (let index = 1; index < wide.navItems.length; index += 1) {
      expect(wide.navItems[index]!.centerY).toBeGreaterThan(wide.navItems[index - 1]!.centerY);
    }
    // 竖栏收窄到 60px；再宽就会把 Vela 往手机布局挤。它离左缘有一小段间距。
    expect(wide.nav!.w).toBeLessThanOrEqual(60);
    expect(wide.nav!.x - wide.app!.x).toBeGreaterThanOrEqual(4);
    // 胶囊高度跟着条目走，不拉满整栏。
    expect(wide.nav!.h).toBeLessThan(wide.app!.h - 8);
    /*
     * 整组垂直居中：首项上沿到末项下沿的中线落在导航条中线上。
     * 不能只看第一项 —— 那在「贴顶」和「居中」两种排法下都可能成立。
     */
    const firstItem = wide.navItems[0]!;
    const lastItem = wide.navItems[wide.navItems.length - 1]!;
    const groupCenter = ((firstItem.centerY - firstItem.h / 2) + (lastItem.centerY + lastItem.h / 2)) / 2;
    expect(Math.abs(groupCenter - (wide.nav!.y + wide.nav!.h / 2))).toBeLessThan(2);
    await page.screenshot({ path: testInfo.outputPath('chart-desktop-fullscreen.png') });

    // 退出全屏，别把宽档布局留给后面的故事。
    const exit = page.getByRole('button', { name: /^(Exit fullscreen|退出全屏)$/ }).first();
    if (await exit.isVisible().catch(() => false)) {
      await exit.click();
      await page.waitForTimeout(400);
    }

    // 宽屏的搜索面板里行内加入自选仍在：收起只在窄档发生。
    await page.locator('.vela-widget-symbol').first().click();
    const picker = page.getByTestId('batch-dialog');
    await expect(picker).toBeVisible({ timeout: 20_000 });
    const save = picker.locator('.dsh-invest-watchlist-add-save').first();
    await expect(save).toHaveCount(1, { timeout: 20_000 });
    await expect(save).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('chart-desktop-symbol-search.png') });
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden({ timeout: 10_000 });
  });
});
