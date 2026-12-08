// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 文档截图套件的公共动作。
 *
 * 每条故事只负责说明「这张图要证明哪一页」，导航、全屏与等待都收在这里；
 * 图片同时写进本次 e2e 产物与 `apps/docs/content/_screenshots/`，
 * 后者是 Blume 的内容资源目录，会被 `./_screenshots/<编号>-<slug>.png` 引用。
 *
 * 截图一律在**全屏**的投资面板里拍：右栏默认只占窗口一半，另一半是空的聊天区，
 * 整窗截图会把空白也拍进去。部分界面（首页、图表、自选、策略、一级导航）还要
 * 宽 / 中 / 窄三档各拍一张，正文里并排展示响应式排布。
 *
 * @module e2e/docs/helpers
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { openChartTabs } from '../support/chart.ts';
import { openHome } from '../support/home.ts';
import { openManager } from '../packages/download/helpers.ts';
import { envelope, mockDetail, openDetail, seedTencentSymbol } from '../support/detail.ts';
import {
  createStrategy,
  clickThroughGates,
  openChart,
  openExchangeTab,
  openProviderSettings,
  openTrading,
  passModalGates,
} from '../support/trading.ts';
import { openWatchlist, seedWatchlist } from '../support/watchlist.ts';
import { appUrl } from '../support/env.ts';

const DOCS_DIR = resolve(process.cwd(), 'apps/docs/content/_screenshots');

/** 文档图的三个宽度档。宽档不带后缀，另两档加 `--medium` / `--narrow`。 */
const VIEWPORTS = {
  wide: { width: 1440, height: 900 },
  medium: { width: 1024, height: 768 },
  narrow: { width: 390, height: 844 },
} as const;

/** 宽度档名。 */
export type DocWidth = keyof typeof VIEWPORTS;

/** 截图对象：整个投资面板、设置对话框、整窗，或任意选择器。 */
export type DocTarget = 'app' | 'dialog' | 'viewport' | string;

/** 一条截图故事的取景参数。 */
export interface DocShotOptions {
  /** 需要拍的宽度档，默认只拍宽档。 */
  readonly widths?: readonly DocWidth[];
  /** 截图对象，默认整个投资面板。 */
  readonly target?: DocTarget;
  /** 只取目标顶部这么高（用来突出图表工具栏这类条状区域）。 */
  readonly clipHeight?: number;
  /** 从该元素顶部裁到视口底部（长页面里避开上方无关设置）。 */
  readonly clipFrom?: Locator;
  /** 配合 clipFrom 使用：裁到该元素顶部为止。 */
  readonly clipTo?: Locator;
  /** 目标状态稳定下来的额外等待，默认 900ms。 */
  readonly settle?: number;
}

/**
 * 拍一组文档图：每个宽度档一张，写进内容目录与本次产物。
 * @param page - Playwright 页面。
 * @param testInfo - 当前用例信息，用来落产物。
 * @param base - 基名，对应 `NN-<slug>`。
 * @param options - 见 {@link DocShotOptions}。
 */
export async function docShot(
  page: Page,
  testInfo: TestInfo,
  base: string,
  options: DocShotOptions = {},
): Promise<void> {
  const widths = options.widths ?? ['wide'];
  for (const width of widths) {
    await page.setViewportSize(VIEWPORTS[width]);
    await hideOverlays(page);
    await page.waitForTimeout(options.settle ?? 900);
    const name = width === 'wide' ? base : `${base}--${width}`;
    const png = await capture(page, options.target ?? 'app', options.clipHeight, options.clipFrom, options.clipTo);
    await mkdir(DOCS_DIR, { recursive: true });
    await writeFile(join(DOCS_DIR, `${name}.png`), png);
    await writeFile(testInfo.outputPath(`${name}.png`), png);
    await testInfo.attach(name, { body: png, contentType: 'image/png' });
  }
}

async function capture(
  page: Page,
  target: DocTarget,
  clipHeight?: number,
  clipFrom?: Locator,
  clipTo?: Locator,
): Promise<Buffer> {
  if (clipFrom !== undefined) {
    const box = await clipFrom.boundingBox({ timeout: 20_000 });
    const viewport = page.viewportSize();
    if (box === null || viewport === null) throw new Error('裁剪起点不可见');
    const end = clipTo === undefined ? undefined : await clipTo.boundingBox({ timeout: 20_000 });
    const top = box.y;
    const bottom = end === null || end === undefined
      ? (clipHeight === undefined ? viewport.height : box.y + clipHeight + 12)
      : end.y - 12;
    // 从内容列起裁，避免把左侧导航截成半截。
    const left = Math.max(0, box.x - 24);
    return page.screenshot({
      clip: { x: left, y: top, width: viewport.width - left, height: Math.max(0, bottom - top) },
    });
  }
  if (target === 'viewport') return page.screenshot();
  const selector = target === 'app' ? '.dsh-invest-app' : target === 'dialog' ? '.dsh-invest-dialog' : target;
  const locator = page.locator(selector).first();
  if (clipHeight === undefined) return locator.screenshot({ timeout: 20_000 });
  const box = await locator.boundingBox({ timeout: 20_000 });
  if (box === null) throw new Error(`截图目标不可见：${selector}`);
  return page.screenshot({
    clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, clipHeight) },
  });
}

/** 文档图不要悬停提示与浮层通知：它们会盖住正文区域，而且随鼠标位置漂移。 */
async function hideOverlays(page: Page): Promise<void> {
  await page.evaluate(() => {
    const id = 'dsh-docs-shot-style';
    if (document.getElementById(id) !== null) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = '.dsh-invest-toast-host,[role="tooltip"]{display:none!important}';
    document.head.append(style);
  }).catch(() => {});
}

/**
 * 把右栏的投资面板拉到整页宽。
 *
 * 按钮上的 `data-sidebar-right-mode` 写的是**下一档**：`fullscreen` 表示当前还能放大。
 * 窄档（<768px）由宿主自动全屏，所以这里只在宽档调用一次。
 */
export async function fullscreenInvest(page: Page): Promise<void> {
  const button = page.locator('[data-sidebar-right-mode="fullscreen"]').first();
  if (!(await button.isVisible().catch(() => false))) return;
  await button.click({ timeout: 8_000 }).catch(() => {});
  await page.waitForTimeout(800);
}

/** 打开 Plugins → 投资详情页。 */
async function openPlugin(page: Page): Promise<void> {
  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await passModalGates(page);
  const plugins = page.getByRole('button', { name: /^Plugins$|^插件$/ }).first();
  await clickThroughGates(page, plugins);
  // 用户装的是组合包 dsh-invest-workbench；核心插件的详情页不是要拍的界面。
  const card = page.getByText(/^DSH Invest Workbench$|^大烧货投资$/u).first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await clickThroughGates(page, card, { timeout: 10_000 });
  await expect(page.getByTestId('settings-board')).toBeVisible({ timeout: 20_000 });
  // 插件元数据与组件是异步读的，骨架屏会拍成一张只有灰条的图。
  await page.getByText(/Workbench preferences|工作台偏好/u).first().waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(1200);
}

/** 打开设置对话框并切到某个分区。 */
async function openSettingsTab(page: Page, tab: RegExp): Promise<void> {
  await openChart(page);
  await fullscreenInvest(page);
  const dialog = page.locator('.dsh-invest-dialog');
  if (!(await dialog.isVisible().catch(() => false))) {
    await page.locator('.dsh-invest-chart-settings').click({ timeout: 8_000 });
  }
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('tab', { name: tab }).first().click();
  await page.waitForTimeout(400);
}

/** 图表页：等 K 线画出来再截。 */
async function prepareChart(page: Page): Promise<void> {
  await openChartTabs(page);
  await fullscreenInvest(page);
  await expect(page.locator('.dsh-invest-chart-root')).toBeVisible({ timeout: 20_000 });
  // 首屏 chart.json 恢复、选源、bars 到达是异步的；空画布会拍成一张只剩工具栏的图。
  await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {});
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(8000);
}

/** 自选：先写两条 membership，再打开面板。 */
async function prepareWatchlist(page: Page): Promise<void> {
  await openChart(page);
  await fullscreenInvest(page);
  await seedWatchlist(page, {
    groups: [{ id: 'g-doc', name: '核心', parentId: null, order: 0, color: 'accent' }],
    items: [
      { id: 'i-btc', venue: 'binance', ticker: 'BTCUSDT', family: 'spot', groupId: 'g-doc', order: 0, addedAt: 1 },
      { id: 'i-eth', venue: 'binance', ticker: 'ETHUSDT', family: 'spot', groupId: 'g-doc', order: 1, addedAt: 1 },
    ],
  });
  const panel = await openWatchlist(page);
  await expect(panel.locator('tbody tr')).toHaveCount(2, { timeout: 20_000 });
  // 等报价真的回来；「Waiting for quotes / —」不是可用的文档图。
  await expect(panel).not.toContainText(/Waiting for quotes|等待行情/, { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(2500);
}

/** 各页面要拍的界面。 */
export type DocsSurface =
  | 'home' | 'chart' | 'watchlist' | 'trading'
  | 'providers-form' | 'providers-list' | 'accounts' | 'plugin' | 'plugin-channel'
  | 'symbol-search' | 'detail' | 'downloads'
  | 'settings-general' | 'settings-about';

/** 打开并等待某个界面稳定。 */
export async function prepareSurface(page: Page, surfaceName: DocsSurface): Promise<void> {
  switch (surfaceName) {
    case 'home':
      await openHome(page);
      await fullscreenInvest(page);
      await page.waitForTimeout(2500);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1200);
      await openHome(page);
      await fullscreenInvest(page);
      await page.waitForTimeout(2500);
      return;
    case 'chart':
      await prepareChart(page);
      return;
    case 'watchlist':
      await prepareWatchlist(page);
      return;
    case 'trading': {
      await openTrading(page);
      await fullscreenInvest(page);
      /* 建完策略后会停在创建表单上（表单、成功提示、半空的执行会话区）。
         退回列表，拍出来的是策略行本身，而不是一次性的创建过程。 */
      const back = page.getByRole('button', { name: /Back to strategies|返回策略/i }).first();
      const fill = [
        ['btc-momentum', 'BTC 动量策略'],
        ['eth-breakout', 'ETH 突破策略'],
        ['a-share-rotate', 'A 股轮动策略'],
      ] as const;
      for (const [id, name] of fill) {
        await createStrategy(page, id, name);
        if (await back.isVisible().catch(() => false)) await back.click({ timeout: 8_000 });
        await page.waitForTimeout(600);
      }
      await page.waitForTimeout(1200);
      return;
    }
    case 'providers-form':
    case 'providers-list': {
      await openChart(page);
      await fullscreenInvest(page);
      const list = await openProviderSettings(page);
      await expect(list).toBeVisible({ timeout: 20_000 });
      const trigger = page.getByTestId('provider-config-picker-trigger');
      for (let attempt = 0; attempt < 12; attempt += 1) {
        if (await trigger.isVisible().catch(() => false)) break;
        const retry = page.getByRole('button', { name: /重试|Retry/i }).first();
        if (await retry.count()) await retry.click().catch(() => {});
        await page.waitForTimeout(1000);
      }
      await expect(trigger).toBeVisible({ timeout: 30_000 });
      await trigger.click();
      const search = page.getByTestId('provider-config-search');
      await expect(search).toBeVisible({ timeout: 10_000 });
      await search.fill('binance');
      const option = page.getByTestId('provider-config-picker-option-binance');
      await expect(option).toBeVisible({ timeout: 20_000 });
      if (surfaceName === 'providers-form') {
        await option.click();
        await expect(page.getByTestId('provider-config-form-apiKey')).toBeVisible({ timeout: 20_000 });
      }
      await page.waitForTimeout(500);
      return;
    }
    case 'accounts':
      await openChart(page);
      await fullscreenInvest(page);
      await openExchangeTab(page);
      await page.waitForTimeout(600);
      return;
    case 'plugin':
      await openPlugin(page);
      await page.waitForTimeout(600);
      return;
    case 'plugin-channel': {
      await openPlugin(page);
      const row = page.getByTestId('settings-general-channel');
      await expect(row).toBeVisible({ timeout: 20_000 });
      await row.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
      return;
    }
    case 'symbol-search': {
      await prepareChart(page);
      await page.locator('.vela-widget-symbol').first().click();
      // 图表顶栏的标的搜索复用自选插件的搜索面板（Vela 自带的 `.vela-sp-input` 已不是当前界面）。
      await expect(page.locator('.dsh-invest-watchlist-adddialog')).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(800);
      return;
    }
    case 'detail': {
      await mockDetail(page, 'news', envelope('news', {
        items: [{ id: 'n1', title: '示例资讯', source: '示例源', publishedAt: Date.now(), url: 'https://example.com' }],
      }));
      await mockDetail(page, 'profile', envelope('profile', {
        title: '贵州茅台',
        subtitle: '600519 · 白酒',
        sections: [{ id: 'overview', title: '公司概况', kind: 'facts', facts: [{ label: '公司全称', value: '贵州茅台酒股份有限公司' }] }],
      }));
      await prepareChart(page);
      await seedTencentSymbol(page, '600519');
      await openDetail(page);
      await page.waitForTimeout(800);
      return;
    }
    case 'downloads': {
      const manager = await openManager(page);
      await fullscreenInvest(page);
      await expect(manager).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(600);
      return;
    }
    case 'settings-general':
      await openSettingsTab(page, /通用|General/);
      return;
    case 'settings-about':
      await openSettingsTab(page, /关于|About/);
      return;
  }
}

/** 把某个界面滚到视口里再拍（插件页这类长页面用）。 */
export async function scrollTo(page: Page, target: Locator | string): Promise<void> {
  const locator = typeof target === 'string' ? page.locator(target).first() : target;
  await locator.scrollIntoViewIfNeeded({ timeout: 20_000 });
  await page.mouse.move(4, 4);
  await page.waitForTimeout(600);
}
