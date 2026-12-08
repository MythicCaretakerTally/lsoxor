// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 自选页的跨套件点击动作（support）。
 *
 * 这里只放“人真的会做的那几步”：打开右侧栏、打开自选、清空、输入代码、点添加。
 * 断言留在具体的故事文件里 —— 读故事时应能直接看到用户看到了什么。
 *
 * 主表是 canvas（Glide Data Grid）：单元格没有 DOM，但 DataEditor 会把可见行
 * 渲染成一棵给读屏用的 `<table role="grid">`（在 canvas 的 fallback 内容里）。
 * 读文字走那棵树；点行/点表头必须按几何算坐标 —— 那份几何由
 * `data-grid` 属性给出（见 `grid-table.tsx` 的 gridLayout）。
 *
 * @module e2e/support/watchlist
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { openChart } from './trading.ts';

export { appUrl } from './env.ts';
export { dismissStartupGates as passStartupGates } from './gates.ts';

/** DataEditor 的表头高度（`grid-table.tsx` 的 HEADER_HEIGHT）。 */
const HEADER_HEIGHT = 32;

/** 只要最后一张自选面（tab 与工作台窗口可能同时挂着两张）。 */
export function surface(page: Page): Locator {
  return page.getByTestId('watchlist-surface').last();
}

/** 主表容器（canvas + 读屏表）。 */
export function grid(page: Page): Locator {
  return surface(page).getByTestId('watchlist-grid').last();
}

/** 读屏表里的可见行。 */
export function gridRows(page: Page): Locator {
  return grid(page).locator('table[role="grid"] tbody tr');
}

/** 读屏表里的表头行。 */
export function gridHead(page: Page): Locator {
  return grid(page).locator('table[role="grid"] thead tr');
}

/** 真画表格的那块 canvas 的盒子；坐标要落在这上面，容器可能还有边框/内边距。 */
export async function canvasBox(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const canvas = grid(page).locator('canvas[data-testid="data-grid-canvas"]').first();
  const box = await canvas.boundingBox();
  if (box === null) throw new Error('自选表 canvas 不可见');
  return box;
}

/** `data-grid` 的投影：列宽、行高、分组标题行下标。 */
export interface GridLayout {
  readonly columns: ReadonlyArray<{ readonly id: string; readonly width: number }>;
  readonly rowHeight: number;
  readonly sections: readonly number[];
}

/** 读表格几何。 */
export async function gridLayout(page: Page): Promise<GridLayout> {
  const raw = await grid(page).getAttribute('data-grid');
  if (raw === null) throw new Error('自选表没有 data-grid（表格还没画出来？）');
  return JSON.parse(raw) as GridLayout;
}

/** 可见列的 id（按表格顺序）。 */
export async function columnIds(page: Page): Promise<string[]> {
  return (await gridLayout(page)).columns.map((column) => column.id);
}

/** 某一行在表格里的下标（读屏表的 data-testid 里带着）。 */
export async function rowIndexOf(page: Page, text: string | RegExp): Promise<number> {
  const cell = gridRows(page).filter({ hasText: text }).first().locator('[data-testid^="glide-cell-"]').first();
  const id = await cell.getAttribute('data-testid');
  const index = Number(id?.slice(id.lastIndexOf('-') + 1));
  if (!Number.isFinite(index)) throw new Error(`找不到含「${String(text)}」的行`);
  return index;
}

/** 一行票的读屏文本（用于断言内容/顺序）。 */
export function rowOf(page: Page, text: string | RegExp): Locator {
  return gridRows(page).filter({ hasText: text }).first();
}

/** 当前可见行的文本。 */
export async function rowTexts(page: Page): Promise<string[]> {
  return gridRows(page).evaluateAll((rows) => rows.map((row) =>
    (row.textContent ?? '').replace(/\s+/g, ' ').trim()));
}

/** 可见数据行数（读屏表的行数减去分组标题行）。空表没有 data-grid，按 0 行算。 */
export async function dataRowCount(page: Page): Promise<number> {
  const raw = await grid(page).getAttribute('data-grid');
  if (raw === null) return 0;
  const layout = JSON.parse(raw) as GridLayout;
  return (await gridRows(page).count()) - layout.sections.length;
}

/** 可见数据行的文本（不含分组标题行）。 */
export async function dataRowTexts(page: Page): Promise<string[]> {
  const raw = await grid(page).getAttribute('data-grid');
  if (raw === null) return [];
  const layout = JSON.parse(raw) as GridLayout;
  const sections = new Set(layout.sections);
  const rows = gridRows(page);
  const count = await rows.count();
  const out: string[] = [];
  for (let index = 0; index < count; index += 1) {
    if (sections.has(index)) continue;
    out.push(((await rows.nth(index).textContent()) ?? '').replace(/\s+/g, ' ').trim());
  }
  return out;
}

/** 可见分组标题行的文本。 */
export async function sectionTexts(page: Page): Promise<string[]> {
  const raw = await grid(page).getAttribute('data-grid');
  if (raw === null) return [];
  const layout = JSON.parse(raw) as GridLayout;
  const rows = gridRows(page);
  const out: string[] = [];
  for (const index of layout.sections) {
    out.push(((await rows.nth(index).textContent()) ?? '').replace(/\s+/g, ' ').trim());
  }
  return out;
}

/** 把表格滚到底（canvas 里没有可写 scrollTop 的元素，只能滚轮）。 */
export async function scrollGridBottom(page: Page): Promise<void> {
  const box = await grid(page).boundingBox();
  if (box === null) throw new Error('自选表不可见');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 1_000_000);
  await page.waitForTimeout(200);
}

/** 一行的中心坐标；`index` 是表格行号（含分组标题行）。 */
export async function rowCenter(page: Page, index: number): Promise<{ x: number; y: number }> {
  const box = await canvasBox(page);
  const { rowHeight } = await gridLayout(page);
  return {
    x: box.x + 60,
    y: box.y + HEADER_HEIGHT + index * rowHeight + rowHeight / 2,
  };
}

/** 点第 `index` 行（表格行号，含分组标题行）。 */
export async function clickRowIndex(page: Page, index: number): Promise<void> {
  await clickRowAt(page, surface(page), index);
}

/** 在指定的自选面里点第 `index` 行。 */
export async function clickRowAt(page: Page, panel: Locator, index: number): Promise<void> {
  const table = panel.getByTestId('watchlist-grid').last();
  const canvas = table.locator('canvas[data-testid="data-grid-canvas"]').first();
  const box = await canvas.boundingBox();
  if (box === null) throw new Error('自选表 canvas 不可见');
  const raw = await table.getAttribute('data-grid');
  if (raw === null) throw new Error('自选表没有 data-grid');
  const { rowHeight } = JSON.parse(raw) as GridLayout;
  await page.mouse.click(box.x + 60, box.y + HEADER_HEIGHT + index * rowHeight + rowHeight / 2);
}

/** 点一行（按文本找行号后落到 canvas 上）。 */
export async function clickRow(page: Page, text: string | RegExp): Promise<void> {
  await clickRowIn(page, surface(page), text);
}

/** 在指定的自选面里点一行（工作台窗口与 tab 可能同时存在）。 */
export async function clickRowIn(page: Page, panel: Locator, text: string | RegExp): Promise<void> {
  const table = panel.getByTestId('watchlist-grid').last();
  const cell = table.locator('table[role="grid"] tbody tr').filter({ hasText: text }).first()
    .locator('[data-testid^="glide-cell-"]').first();
  const id = await cell.getAttribute('data-testid');
  const index = Number(id?.slice(id.lastIndexOf('-') + 1));
  if (!Number.isFinite(index)) throw new Error(`找不到含「${String(text)}」的行`);
  const canvas = table.locator('canvas[data-testid="data-grid-canvas"]').first();
  const box = await canvas.boundingBox();
  if (box === null) throw new Error('自选表 canvas 不可见');
  const raw = await table.getAttribute('data-grid');
  if (raw === null) throw new Error('自选表没有 data-grid');
  const { rowHeight } = JSON.parse(raw) as GridLayout;
  await page.mouse.click(box.x + 60, box.y + HEADER_HEIGHT + index * rowHeight + rowHeight / 2);
}

/** 点表头（按列 id 算 x；表头也是 canvas）。 */
export async function clickHeader(page: Page, columnId: string): Promise<void> {
  const box = await canvasBox(page);
  const layout = await gridLayout(page);
  let x = 0;
  for (const column of layout.columns) {
    if (column.id === columnId) {
      await page.mouse.click(box.x + x + column.width / 2, box.y + HEADER_HEIGHT / 2);
      return;
    }
    x += column.width;
  }
  throw new Error(`表头没有这一列：${columnId}`);
}

/** 拖某一列的右边界改变列宽（表头是 canvas，只有坐标）。 */
export async function resizeColumn(page: Page, columnId: string, deltaX: number): Promise<void> {
  const box = await canvasBox(page);
  const layout = await gridLayout(page);
  let x = 0;
  for (const column of layout.columns) {
    x += column.width;
    if (column.id === columnId) {
      const y = box.y + HEADER_HEIGHT / 2;
      // 先悬停到边界附近让 Glide 认出这是 resizer，再按下拖。
      await page.mouse.move(box.x + x - 12, y);
      await page.mouse.move(box.x + x - 1, y, { steps: 3 });
      await page.mouse.down();
      await page.mouse.move(box.x + x - 1 + deltaX, y, { steps: 8 });
      await page.mouse.up();
      return;
    }
  }
  throw new Error(`表头没有这一列：${columnId}`);
}

/**
 * 某格区域里有几种颜色（用来证明 canvas 真的画了走势/涨跌色，而不是空白）。
 *
 * @param columnId - 列 id；区域取该列整宽。
 * @param row - 表格行号。
 */
export async function cellColors(page: Page, columnId: string, row: number): Promise<number> {
  const layout = await gridLayout(page);
  let x = 0;
  for (const column of layout.columns) {
    if (column.id === columnId) break;
    x += column.width;
  }
  const column = layout.columns.find((one) => one.id === columnId);
  if (column === undefined) throw new Error(`表头没有这一列：${columnId}`);
  return grid(page).locator('canvas').first().evaluate((canvas, region) => {
    const surface = canvas as HTMLCanvasElement;
    const context = surface.getContext('2d');
    if (context === null) return 0;
    const scale = surface.width / surface.getBoundingClientRect().width;
    const data = context.getImageData(
      Math.round(region.x * scale),
      Math.round(region.y * scale),
      Math.max(1, Math.round(region.width * scale)),
      Math.max(1, Math.round(region.height * scale)),
    ).data;
    const seen = new Set<string>();
    for (let index = 0; index < data.length; index += 4) {
      seen.add(`${data[index]},${data[index + 1]},${data[index + 2]},${data[index + 3]}`);
    }
    return seen.size;
  }, {
    x,
    y: HEADER_HEIGHT + row * layout.rowHeight,
    width: column.width,
    height: layout.rowHeight,
  });
}

/**
 * 打开自选：先保证「投资」tab 在前台，再点一级导航的「自选」。
 *
 * 自选不再是独立 tab —— 它与图表/策略一样是投资 tab 内部的页面，所以入口
 * 从「点 tab 条上的自选股」变成了「点导航组」。
 */
export async function openWatchlist(page: Page): Promise<Locator> {
  // 必须在首次导航之前装:源表是页面启动时读的,晚了只能吃到失败缓存。
  await stubSources(page);
  await openChart(page);
  // 宿主的弹窗遮罩会盖住导航（首跑向导/公告）；先关掉再点。
  const mask = page.locator('[role="presentation"] [aria-hidden="true"]').first();
  if (await mask.isVisible().catch(() => false)) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  const nav = page.locator('.dsh-invest-nav-item[data-nav-id="watchlist"]');
  await expect(nav).toBeVisible({ timeout: 20_000 });
  await nav.click();
  const panel = surface(page);
  await expect(panel).toBeVisible({ timeout: 20_000 });
  // 面板先画 loading 壳；文档到达后分组栏/表格才存在（订阅也不再等下一个 tick）。
  await expect(panel.locator('.dsh-invest-watchlist-status')).toHaveCount(0, { timeout: 20_000 });
  return panel;
}

/**
 * 打开第二个自选面：工作台窗口。
 *
 * 自选菜单里没有这个入口了，用户路径是输入框的 `/watchlist` 命令（它与快捷键
 * 走同一个 openWatchlist）。
 */
export async function openWatchlistWindow(page: Page): Promise<void> {
  const composer = page.locator('[data-input-scroll] [contenteditable="true"]').first();
  await expect(composer).toBeVisible({ timeout: 30_000 });
  await composer.click();
  // Lexical 的 contenteditable：`fill` 不保证进编辑器状态。
  await page.keyboard.insertText('/watchlist');
  await composer.press('Enter');
  await expect(page.getByTestId('watchlist-surface')).toHaveCount(2, { timeout: 20_000 });
}

/**
 * 导入一份整份自选 JSON（替换，不追加）：分组栏末尾的 `+` → 导入 JSON…。
 * @param page - 页面。
 * @param document - 已序列化好的文档。
 * @param name - 文件名（只影响选择器里显示的名字）。
 */
export async function importWatchlistJson(page: Page, document: string, name = 'watchlist.json'): Promise<void> {
  await surface(page).getByTestId('group-create').click();
  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: /导入 JSON|Import JSON/ }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(document),
  });
}

/** 清空当前工作区自选，让每个故事从同一状态开始。 */
export async function resetWatchlist(page: Page): Promise<void> {
  // 直接写一份只含默认分组的空文档:点「重置」走的是同一条写路径,但会受
  // 当前分组/确认框/乐观回显的时序影响,故事不该先赌这些。
  await seedWatchlist(page, {
    groups: [{ id: 'g-default', name: '自选', parentId: null, order: 0 }],
    items: [],
  });
  const panel = surface(page);
  // 重置后搜索词还留着会显示「没有匹配」而不是空态；先清搜索。
  const search = panel.locator('input[aria-label*="搜索代码"], input[aria-label*="Search"]').first();
  if (await search.count()) await search.fill('');
  await expect(panel).toContainText(/自选为空|watchlist is empty/i, { timeout: 15_000 });
  await expect(grid(page).locator('table[role="grid"]')).toHaveCount(0);
}

/** 结构化标的的报价对齐键(与核心 `instrumentRefKey` 同规则)。 */
export function quoteKeyOf(venue: string, ticker: string, market?: string): string {
  return `${venue.trim().toLowerCase()}\u0000${(market ?? '').trim().toLowerCase()}\u0000${ticker.trim()}`;
}

/** 已经装过 `/sources` 替身的页面。 */
const stubbedSources = new WeakSet<Page>();

/**
 * 给 `/sources` 兜一份最小数据源表。
 *
 * 宿主启动时一次投影全部 provider,任何一个抛错整条 `/sources` 就是 500;
 * 这条链只会让「添加标的」弹窗说“数据源读取失败”。手动入口只需要 binance /
 * tencent 的 venue 声明，兜底不改变被测行为。
 */
export async function stubSources(page: Page): Promise<void> {
  if (stubbedSources.has(page)) return;
  stubbedSources.add(page);
  await page.route('**/dsh-invest/sources*', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    // 真的源表能读到就原样放行；宿主启动期一个 provider 抛错时再兜底。
    const response = await route.fetch();
    if (response.ok()) {
      await route.fulfill({ response });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sources: [
          { id: 'binance', label: { zh: '币安', en: 'Binance' }, order: 0, venue: { capabilities: { enumerate: true, stream: true, symbolInfo: true } } },
          { id: 'tencent', label: { zh: '腾讯自选股', en: 'Tencent' }, order: 1, venue: { capabilities: { enumerate: true, stream: false, symbolInfo: true } } },
          { id: 'eastmoney.sh.etf', label: { zh: '东财沪市 ETF', en: 'Eastmoney SH ETF' }, order: 2, venue: { capabilities: { enumerate: true, stream: false, symbolInfo: true } } },
        ],
      }),
    });
  });
}

/**
 * 通过「Add by symbol」手动输入加入一只票，并等到读屏表出现这一行。
 *
 * 只等「这一行在了」；价格由需要的调用方自己等（行情是公网，不该把加入动作
 * 变成网络依赖）。行按 `match` 找（默认按 ticker）；A 股行不一定带着 ticker
 * 文本，传 `/600519|贵州茅台/` 这类名字或代码都能命中。
 */
export async function addSymbol(page: Page, symbol: string, match?: RegExp): Promise<void> {
  await stubSources(page);
  const panel = surface(page);
  await panel.getByTestId('batch-add-button').click();
  const dialog = page.getByTestId('batch-dialog');
  await expect(dialog).toBeVisible();
  // 手动输入行要等 /sources 到达才渲染；它就是目录不可用时的确定性入口。
  const input = dialog.getByTestId('batch-manual-input');
  await expect(input).toBeVisible({ timeout: 20_000 });
  const instrumentId = symbol.includes(':') ? symbol : `binance:${symbol}`;
  await input.fill(instrumentId);
  await dialog.getByTestId('batch-manual-add').click();
  const ticker = instrumentId.slice(instrumentId.indexOf(':') + 1);
  await expect(rowOf(page, match ?? ticker)).toContainText(match === undefined ? ticker : /./, { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden({ timeout: 10_000 });
}

/** 把列菜单里的某一列勾选/取消(按复选框的 aria-label 定位,不用标题文字)。 */
export async function setColumn(page: Page, title: string | RegExp, checked: boolean): Promise<void> {
  const panel = surface(page);
  const columns = panel.getByRole('button', { name: /^列$|^Columns$/ });
  // 列弹层 portal 到 body:它不在面板里,别按面板取。
  const popover = page.locator('.dsh-invest-watchlist-columns');
  if (await popover.count() === 0) await columns.click();
  // 复选框的 aria-label 就是列标题;`24H` 是 `24H 成交额` 的前缀,只能精确匹配。
  const box = popover.getByRole('checkbox', {
    name: title,
    ...(typeof title === 'string' ? { exact: true } : {}),
  });
  // 受控 checkbox 在服务端写回前不会立即翻转；点击后等状态/视图落定，不要用 check()。
  await box.click();
  await page.waitForTimeout(900);
  await page.keyboard.press('Escape');
}

/**
 * 打开宿主的设置。
 *
 * 侧栏那个入口不是每个宿主版本都渲染:2026-11-04 的 CI 上,DOM 快照里侧栏只有
 * New session / Plugins / Automation tasks / More / Account menu —— 没有任何设置
 * 按钮,于是按文本、按 role、按 aria-label 全都等不到元素,US-5 与 US-9 卡满 90s;
 * 同一份代码在本机(1440 宽、dsh@next 的另一版)却能点到。
 *
 * 所以这里分两步:入口在就点它;不在就**明确 skip**,并说清是宿主的能力差异 ——
 * 一条讲"窄屏"的故事不该因为"这台机器的宿主把设置入口收起来了"而红 90 秒。
 * @param page - 页面。
 * @param test - 当前用例(用于 skip)。
 */
export async function openSettings(page: Page, test?: { skip(condition: boolean, description: string): void }): Promise<void> {
  const entry = page.getByRole('button', { name: /^(设置|Settings)$/ }).first();
  if (await entry.count() === 0) {
    test?.skip(true, '这个宿主版本的侧栏没有设置入口(CI 的 DOM 里只有 Account menu),语言/主题切换无从点起');
    return;
  }
  await entry.click();
  await page.getByRole('dialog').first().waitFor({ state: 'visible', timeout: 10_000 });
}

/** 把界面恢复成干净 profile 的默认：英文 + 浅色（失败时也尽量恢复）。 */
export async function restorePreferences(page: Page): Promise<void> {
  try {
    const entry = page.getByRole('button', { name: /^(设置|Settings)$/ }).first();
    if (await entry.count() === 0) return;
    await entry.click();
    const dialog = page.getByRole('dialog');
    const lang = dialog.getByRole('button', { name: /中文|English/ }).first();
    if (await lang.count()) {
      const label = (await lang.textContent())?.trim();
      // 当前按钮显示“中文”说明界面正处中文；切回 English。
      if (label === '中文') {
        await lang.click();
        await page.getByText('English', { exact: true }).first().click();
      }
    }
    const light = dialog.getByRole('button', { name: /浅色|Light/ }).first();
    if (await light.count()) await light.click();
    await page.keyboard.press('Escape');
  } catch {
    // 恢复失败不应盖住断言错误本身。
  }
}

/** 读当前自选文档（宿主已落盘的那一份）。 */
export async function watchlistDocument(page: Page): Promise<Record<string, unknown>> {
  const workspace = process.env.DSH_E2E_WORKSPACE ?? '';
  return page.evaluate(async (workspace) => {
    const headers: Record<string, string> = workspace === '' ? {} : { 'x-dsh-invest-workspace': workspace };
    const response = await fetch('/dsh-invest/watchlist', { headers });
    const payload = await response.json() as { document?: Record<string, unknown> };
    return payload.document ?? {};
  }, workspace);
}

/**
 * 直接写一份自选文档（绕开目录/添加弹窗）。
 *
 * 只用于验证「表格/分组」界面：行情与列表都靠这份 membership，不依赖 catalog。
 * 必须在页面已经加载之后调用（页面里的 fetch 才带得上宿主的 token/工作区）。
 */
export async function seedWatchlist(
  page: Page,
  seed: { groups: unknown[]; items: unknown[] },
): Promise<void> {
  const workspace = process.env.DSH_E2E_WORKSPACE ?? '';
  await page.evaluate(async ({ groups, items, workspace }) => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(workspace === '' ? {} : { 'x-dsh-invest-workspace': workspace }),
    };
    const read = await fetch('/dsh-invest/watchlist', { headers });
    const payload = await read.json() as {
      revision?: number;
      document?: Record<string, unknown>;
    };
    const baseRevision = typeof payload.revision === 'number'
      ? payload.revision
      : (payload.document?.['revision'] as number | undefined) ?? 0;
    const existing = payload.document ?? {};
    const document: Record<string, unknown> = {
      createdAt: 1,
      view: { sort: { key: 'order', dir: 'asc' }, columns: [] },
      ...existing,
      schemaVersion: 3,
      revision: baseRevision,
      updatedAt: Date.now(),
      groups,
      items,
    };
    // v3 没有顶层 labels;旧文档里若带过来也必须丢掉,否则整份会被解析器拒绝。
    delete document['labels'];
    const response = await fetch('/dsh-invest/watchlist', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ document, baseRevision }),
    });
    if (!response.ok) {
      throw new Error(`seed watchlist failed: ${response.status} ${await response.text()}`);
    }
  }, { groups: seed.groups, items: seed.items, workspace });
}
