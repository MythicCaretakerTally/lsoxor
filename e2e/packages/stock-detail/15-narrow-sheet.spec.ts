// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * US-17：窄档底部抽屉，宽档回右栏。
 *
 * 轨迹：默认右侧栏（600px 出头）打开详情 → 面板贴着图表下沿、只占下半屏
 * → 全屏侧栏（1400px 级）→ 面板回到右侧竖栏 → 900 / 390 视口又是底部抽屉。
 *
 * 断言的是**位置关系**而不是像素：360px 的右栏在窄容器里会把画布压成一条，
 * 所以窄档必须改成底部抽屉；宽档保持原来的右栏，两者由同一个 CSS 容器查询切换。
 * header 高度同时钉住：它是 tab 条 + Vela 那层 header 的内边距，不是整页详情
 * 那套 40px 行高。
 *
 * @module e2e/packages/stock-detail/narrow-sheet
 */

import { expect, test, type Page } from '@playwright/test';
import { envelope, mockDetail, openDetail, seedTencentSymbol, shot } from '../../support/detail.ts';
import { closeVelaPanel, openVelaPanel } from '../../support/vela-panels.ts';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly right: number;
  readonly bottom: number;
}

interface PanelFacts {
  readonly main: Box | null;
  readonly panel: Box | null;
  readonly headerH: number;
  readonly tabH: number;
  readonly pageOverflowX: number;
}

async function factsOf(page: Page): Promise<PanelFacts> {
  return page.evaluate(() => {
    const box = (el: Element | null): Box | null => {
      if (el === null) return null;
      const b = el.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
    };
    const main = document.querySelector('.dsh-invest-chart-canvas .vela-ws-main');
    const panel = document.querySelector('.dsh-invest-stock-detail-panel');
    const header = panel?.querySelector('.vela-panel-header') ?? null;
    const tab = panel?.querySelector('.dsh-invest-instrument-tab') ?? null;
    return {
      main: box(main),
      panel: box(panel),
      headerH: header === null ? 0 : header.getBoundingClientRect().height,
      tabH: tab === null ? 0 : tab.getBoundingClientRect().height,
      pageOverflowX: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

/**
 * 某个已注册面板作为抽屉时的几何事实。
 *
 * 面板元素由 Vela 的 dock 造出来（`vela-panel` + `vela-panel-<id>`），关掉的
 * 面板带 `hidden` 留在 DOM 里，所以按 id 定位、只量这一块。
 */
async function sheetFacts(page: Page, panelId: string): Promise<{ main: Box | null; panel: Box | null; body: Box | null }> {
  return page.evaluate((id) => {
    const box = (el: Element | null): Box | null => {
      if (el === null) return null;
      const b = el.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
    };
    const panel = document.querySelector(`.dsh-invest-chart-canvas .vela-panel.vela-panel-${id}`);
    return {
      main: box(document.querySelector('.dsh-invest-chart-canvas .vela-ws-main')),
      panel: box(panel),
      body: box(panel?.querySelector('.vela-panel-body') ?? null),
    };
  }, panelId);
}

/*
 * dock 会在 actions 刷新时重建已挂载的面板，元素可能在一帧里不存在 —— 量几何
 * 前先等到面板真的在。等不到就原样返回，让断言直接报出 null。
 */
async function waitSheetFacts(page: Page, panelId: string): Promise<Awaited<ReturnType<typeof sheetFacts>>> {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const facts = await sheetFacts(page, panelId);
    if (facts.main !== null && facts.panel !== null) return facts;
    await page.waitForTimeout(200);
  }
  return sheetFacts(page, panelId);
}

/**
 * 把宿主的 tab body 横向滚动归零。
 *
 * Playwright 的 `click()` 会把目标滚进视口，而图表页顶部「标的详情」开关贴着
 * 页面的最右边，于是宿主那层横向滚动容器被推走几百像素 —— 截图里整页只露出
 * 右半截。真人点同一个按钮时不会发生这件事，所以拍图前先还原。
 */
async function resetPaneScroll(page: Page): Promise<void> {
  await page.evaluate(() => {
    let el: Element | null = document.querySelector('.dsh-invest-chart-root')?.parentElement ?? null;
    while (el !== null) {
      if (el.scrollLeft > 0) el.scrollLeft = 0;
      el = el.parentElement;
    }
  });
  await page.waitForTimeout(200);
}

test.describe('US 标的详情 · 窄档底部抽屉', () => {
  test('窄容器贴底、宽容器回右栏，header 按控制条收高', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    await mockDetail(page, 'news', envelope('news', {
      items: [{ id: 'n1', title: '窄档资讯', source: '测试源', publishedAt: Date.now(), url: 'https://example.com/n1' }],
    }));
    await seedTencentSymbol(page, '600519');
    const panel = await openDetail(page);
    await expect(panel).toBeVisible();
    await page.waitForTimeout(400);
    await resetPaneScroll(page);

    // 默认右侧栏（600px 出头）就是窄档。
    const narrow = await factsOf(page);
    expect(narrow.main).not.toBeNull();
    expect(narrow.panel).not.toBeNull();
    // 左右贴满画布区域，下沿贴住画布底边。
    expect(Math.abs(narrow.panel!.x - narrow.main!.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(narrow.panel!.right - narrow.main!.right)).toBeLessThanOrEqual(2);
    expect(Math.abs(narrow.panel!.bottom - narrow.main!.bottom)).toBeLessThanOrEqual(2);
    // 只占下半屏：抽屉不超过画布高度的六成，上方仍露得出图。
    expect(narrow.panel!.h).toBeLessThanOrEqual(narrow.main!.h * 0.6);
    expect(narrow.panel!.y - narrow.main!.y).toBeGreaterThan(150);
    // header 是控制条高度（tab 条），不是整页详情那套 40px 行高。
    expect(narrow.headerH).toBeLessThan(44);
    expect(narrow.tabH).toBeGreaterThanOrEqual(24);
    expect(narrow.tabH).toBeLessThanOrEqual(32);
    expect(narrow.pageOverflowX).toBe(0);
    await shot(page, testInfo, 's17-narrow-sheet');

    /*
     * 不是只有详情面板：订单 / Pine 走同一条容器查询（Vela 自带的
     * 对象树、数据窗口也一样，但它们没有稳定入口，几何由这条规则兜住）。
     * 默认右侧栏（647）就是窄档，逐个开一遍，量到同一套贴底几何。
     */
    for (const id of ['dsh-invest-orders', 'dsh-invest-pine', 'dsh-invest-stock-detail']) {
      // 窄档的面板开关在「更多」菜单里;宽档在顶栏,入口差异由 helper 吸收。
      const surface = await openVelaPanel(page, id);
      await page.waitForTimeout(300);
      await resetPaneScroll(page);

      const sheet = await waitSheetFacts(page, id);
      expect(sheet.main, id).not.toBeNull();
      expect(sheet.panel, id).not.toBeNull();
      expect(Math.abs(sheet.panel!.x - sheet.main!.x), id).toBeLessThanOrEqual(2);
      expect(Math.abs(sheet.panel!.right - sheet.main!.right), id).toBeLessThanOrEqual(2);
      expect(Math.abs(sheet.panel!.bottom - sheet.main!.bottom), id).toBeLessThanOrEqual(2);
      expect(sheet.panel!.h, id).toBeLessThanOrEqual(sheet.main!.h * 0.6);
      /*
       * 抽屉里内容由 body 自己滚动：body 的底边不许越过面板底边（ext 面板的
       * min-height:100% 曾让 body 多出一个 header 的高度，内容画到面板外面）。
       */
      expect(sheet.body, id).not.toBeNull();
      expect(sheet.body!.bottom, id).toBeLessThanOrEqual(sheet.panel!.bottom + 1);
      if (id !== 'dsh-invest-stock-detail') {
        await shot(page, testInfo, `s17-${id.replace('dsh-invest-', '')}-sheet`);
      }

      // 关掉，让下一个面板拿到 dock，也不留一个抽屉盖在图上。
      await closeVelaPanel(page, id);
    }

    // 后面几档都量详情面板：重新打开它。
    await openVelaPanel(page, 'dsh-invest-stock-detail');
    await page.waitForTimeout(300);

    // 全屏侧栏（1400px 级）：回右侧竖栏，画布让出一列。
    const fullscreen = page.getByRole('button', { name: /^(Fullscreen|全屏)$/ }).first();
    await expect(fullscreen).toBeVisible({ timeout: 10_000 });
    await fullscreen.click();
    await page.waitForTimeout(800);

    const wide = await factsOf(page);
    expect(wide.main).not.toBeNull();
    expect(wide.panel).not.toBeNull();
    expect(wide.panel!.w).toBeGreaterThanOrEqual(320);
    expect(wide.panel!.w).toBeLessThanOrEqual(400);
    expect(wide.panel!.x).toBeGreaterThan(wide.main!.x + wide.main!.w * 0.6);
    expect(Math.abs(wide.panel!.h - wide.main!.h)).toBeLessThanOrEqual(2);
    await shot(page, testInfo, 's17-wide-column');

    // 900 视口：宽档退回抽屉，画布重新占满整行。
    await page.setViewportSize({ width: 900, height: 800 });
    await page.waitForTimeout(800);
    const mid = await factsOf(page);
    expect(mid.main).not.toBeNull();
    expect(mid.panel).not.toBeNull();
    expect(Math.abs(mid.panel!.x - mid.main!.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(mid.panel!.right - mid.main!.right)).toBeLessThanOrEqual(2);
    expect(Math.abs(mid.panel!.bottom - mid.main!.bottom)).toBeLessThanOrEqual(2);
    expect(mid.panel!.h).toBeLessThanOrEqual(mid.main!.h * 0.6);
    await shot(page, testInfo, 's17-900-sheet');

    // 手机视口：仍是底部抽屉，且不横向溢出。
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(800);
    const phone = await factsOf(page);
    expect(phone.main).not.toBeNull();
    expect(phone.panel).not.toBeNull();
    expect(Math.abs(phone.panel!.right - phone.main!.right)).toBeLessThanOrEqual(2);
    expect(Math.abs(phone.panel!.bottom - phone.main!.bottom)).toBeLessThanOrEqual(2);
    expect(phone.panel!.h).toBeLessThanOrEqual(phone.main!.h * 0.6);
    expect(phone.pageOverflowX).toBe(0);
    await shot(page, testInfo, 's17-phone-sheet');

    // 收尾：退出全屏，别把宽档/窄档留给后面的故事。
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(400);
    const exit = page.getByRole('button', { name: /^(Exit fullscreen|退出全屏)$/ }).first();
    if (await exit.isVisible().catch(() => false)) {
      await exit.click();
      await page.waitForTimeout(400);
    }
  });
});
