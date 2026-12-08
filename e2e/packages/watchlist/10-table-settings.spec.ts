/**
 * 用户故事 10：表格设置（列 / 外观 / 工具栏 / 自选分组）是一次连贯的调表。
 *
 * 行为轨迹：打开自选 → 加 BTC/ETH → 打开「表格设置」→ 在列里勾上换手/排序
 * → 外观里切单色、全名、symbol 面板、配色 → 工具栏里把「更多」提前再复位
 * → 自选分组里新建分组、选中它、用 Playwright 文件选择器导入 TradingView
 * 列表、设「首先打开」、重开页面、再把分组拖到最前 → 整页截图。
 *
 * 断言看的是**设置之外的界面**：表头真的多/少一列、根节点真的多一个类、
 * 工具栏顺序真的换了、表格里真的出现/只剩那几只票。只改弹层自己状态而没落到
 * 表格上的开关，在这里会立刻红。
 *
 * 表头/列宽读 `data-grid`（canvas 的几何投影），表头文案读读屏表的 thead。
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  addSymbol,
  columnIds,
  dataRowCount,
  gridHead,
  gridLayout,
  gridRows,
  openWatchlist,
  resetWatchlist,
  rowOf,
  surface,
  watchlistDocument,
} from '../../support/watchlist.ts';

/**
 * 截图固定落在 `artifacts/e2e/`（Plan A/B 的验收产物名）。
 *
 * 每次运行**覆盖同名文件**：这里要的是「这一次跑出来的终态」，不是历史版本。
 * 所以每一张都放在对应动作/断言**之后** —— 覆盖掉的必须是证据，不是待办。
 */
const SHOTS = 'artifacts/e2e';

/** 默认工具栏顺序（与 HOTBAR_KEYS 同序）。 */
const DEFAULT_HOTBAR = ['group', 'search', 'filter', 'rowmode', 'columns', 'more'];

/** 新建分组的名字；只用于测试，不依赖界面语言。 */
const GROUP_NAME = 'E2E TV';

/** 设置弹层（portal 到 body，不在 surface 里）。 */
function dialogOf(page: Page): Locator {
  return page.getByTestId('table-settings');
}

/** 打开设置；已经开着就复用。 */
async function openTableSettings(page: Page): Promise<Locator> {
  const dialog = dialogOf(page);
  if (!(await dialog.isVisible().catch(() => false))) {
    await page.getByTestId('table-settings-button').last().click();
    await expect(dialog).toBeVisible({ timeout: 15_000 });
  }
  return dialog;
}

/** 打开设置并切到某个分区。 */
async function openPane(
  page: Page,
  pane: 'columns' | 'appearance' | 'hotbar' | 'watchlists',
): Promise<Locator> {
  const dialog = await openTableSettings(page);
  await dialog.getByTestId(`settings-tab-${pane}`).click();
  const body = dialog.getByTestId(`settings-pane-${pane}`);
  await expect(body).toBeVisible();
  // 四个分区共用同一个滚动容器：切回来会继承上一次的滚动位置。截图与点击都从顶部开始。
  await body.evaluate((element) => { element.scrollTop = 0; });
  return dialog;
}

/** 关掉设置（没开就什么也不做）。 */
async function closeSettings(page: Page): Promise<void> {
  const dialog = dialogOf(page);
  if (!(await dialog.isVisible().catch(() => false))) return;
  await dialog.getByTestId('settings-close').click();
  await expect(dialog).toBeHidden();
}

/** 某个布尔呈现开关的 input。 */
function toggle(dialog: Locator, key: string): Locator {
  return dialog.getByTestId(`settings-toggle-${key}`).locator('input[type="checkbox"]');
}

/** 工具栏上的键顺序（data-hotbar-key 是顺序表的 DOM 投影；只看最后一张自选面）。 */
async function toolbarKeys(page: Page): Promise<string[]> {
  return surface(page).getByTestId('watchlist-toolbar').first().locator('[data-hotbar-key]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-hotbar-key') ?? ''));
}

/** 设置「表格中」列表的列 id 顺序。 */
async function columnRowIds(page: Page): Promise<string[]> {
  return dialogOf(page).locator('.dsh-invest-watchlist-settings-column.is-draggable')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-column-id') ?? ''));
}

/** 设置里分组行的 id 顺序（= 显示顺序）。 */
async function groupRowIds(page: Page): Promise<string[]> {
  return dialogOf(page).locator('.dsh-invest-watchlist-settings-watchlist')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-group-id') ?? ''));
}

/** 一行票（只看最后一张自选面）。 */
function rowIn(panel: Locator, symbol: string): Locator {
  return panel.getByTestId('watchlist-grid').last()
    .locator('table[role="grid"] tbody tr').filter({ hasText: symbol }).first();
}

/**
 * 断言 `first` 在 `second` 之前/之后。
 *
 * 两个 id 都必须**在列表里**（`indexOf` 的 -1 不能冒充「更靠前」），
 * 表格重画是异步的，所以顺序本身用 poll 等。
 */
async function expectColumnOrder(
  ids: () => Promise<string[]>,
  first: string,
  second: string,
  before: boolean,
): Promise<void> {
  await expect.poll(async () => {
    const list = await ids();
    const a = list.indexOf(first);
    const b = list.indexOf(second);
    if (a < 0 || b < 0) return null;
    return before ? a < b : a > b;
  }).toBe(true);
}

/**
 * runner 临时工作区里 `watchlist.json` 的分组顺序（文档才是权威）。
 *
 * 拖动后的 UI 顺序是乐观回显；写盘是异步的，所以要证明「排序真的存下来了」，
 * 得等文件。环境变量由 `scripts/e2e.mjs` 注入；缺省时返回空表，让 poll 失败而不是静默跳过。
 */
async function persistedGroupIds(): Promise<string[]> {
  const workspace = process.env.DSH_E2E_WORKSPACE;
  if (workspace === undefined || workspace === '') return [];
  try {
    const text = await readFile(join(workspace, '.dsh', 'invest', 'watchlist.json'), 'utf8');
    const raw = JSON.parse(text) as { groups?: Array<{ id?: unknown; order?: unknown }> };
    return (raw.groups ?? [])
      .map((group, index) => ({
        id: typeof group.id === 'string' ? group.id : '',
        order: typeof group.order === 'number' ? group.order : index,
      }))
      .sort((a, b) => a.order - b.order)
      .map((group) => group.id);
  } catch {
    return [];
  }
}

/** 读本地面板偏好（`table-prefs.ts` 的存储键）。 */
async function tablePrefs(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('dsh-invest-watchlist:table-prefs') ?? '{}') as
        Record<string, unknown>;
    } catch {
      return {};
    }
  });
}

test.describe('US-10 表格设置与自选分组', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page);
  });

  test('四个分区都真的改变表格、工具栏与分组', async ({ page }) => {
    test.setTimeout(180_000);
    await addSymbol(page, 'BTCUSDT');
    await addSymbol(page, 'ETHUSDT');

    const panel = surface(page);
    const grid = page.getByTestId('watchlist-grid');

    /* ── 列：分组、可拖列宽、显隐与排序 ─────────────────────────── */
    let dialog = await openPane(page, 'columns');

    // 「添加列」按 Symbol / Price / Volume / Trend / Status 分组（小标题被样式转大写）。
    const addGroupTitles = (await dialog
      .locator('.dsh-invest-watchlist-settings-column-group h5').allInnerTexts()).join('|');
    expect(addGroupTitles).toMatch(/symbol|代码/i);
    expect(addGroupTitles).toMatch(/price|价格/i);
    expect(addGroupTitles).toMatch(/volume|成交量/i);
    expect(addGroupTitles).toMatch(/trend|走势/i);
    expect(addGroupTitles).toMatch(/status|状态/i);

    // 可拖动列宽开关落盘（拖动本身由 Glide 的 canvas resizer 负责）。
    const resizable = toggle(dialog, 'resizable');
    await expect(resizable).toBeChecked();
    await resizable.click();
    await expect.poll(async () => (await tablePrefs(page))['resizable']).toBe(false);
    await resizable.click();
    await expect.poll(async () => (await tablePrefs(page))['resizable']).toBe(true);

    // 换手列默认隐藏：勾上后表头出现，取消后消失。
    const turnoverId = 'dsh-invest-watchlist:turnover';
    const turnoverToggle = dialog
      .locator(`.dsh-invest-watchlist-settings-column.is-add[data-column-id="${turnoverId}"] input`)
      .first();
    await expect(turnoverToggle).not.toBeChecked();
    await turnoverToggle.click();
    await expect(turnoverToggle).toBeChecked();
    await expect.poll(() => columnIds(page), { timeout: 15_000 }).toContain(turnoverId);
    await expect(gridHead(page)).toContainText(/Turnover|换手/);
    await turnoverToggle.click();
    await expect(turnoverToggle).not.toBeChecked();
    await expect.poll(() => columnIds(page), { timeout: 15_000 }).not.toContain(turnoverId);

    // Alt+↑ 把「走势」挪到「24H」前面：设置列表与真实表头都要跟着换。
    const sparkId = 'dsh-invest-watchlist:spark';
    const pctId = 'dsh-invest-watchlist:amount';
    const beforeColumns = await columnRowIds(page);
    expect(beforeColumns).toContain(sparkId);
    expect(beforeColumns).toContain(pctId);
    const beforeHeaders = await columnIds(page);
    expect(beforeHeaders).toContain(sparkId);
    expect(beforeHeaders).toContain(pctId);
    await expectColumnOrder(() => columnRowIds(page), sparkId, pctId, false);
    await expectColumnOrder(() => columnIds(page), sparkId, pctId, false);

    // 键盘移动写的是**全量列序**（含隐藏列）；可见列表不一定变，文档顺序一定变。
    const orderOfSpark = async (): Promise<number> => {
      const view = (await watchlistDocument(page))['view'] as {
        columns?: Array<{ id: string; order: number }>;
      } | undefined;
      return view?.columns?.find((one) => one.id === sparkId)?.order ?? -1;
    };
    const sparkBefore = await orderOfSpark();
    await dialog.locator(`.dsh-invest-watchlist-settings-column.is-draggable[data-column-id="${sparkId}"]`).focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(orderOfSpark).toBeLessThan(sparkBefore);

    // 终态截图：勾选/排序/列宽都落定之后，弹层里「表格中」的列表就是表头的事实。
    await dialog.screenshot({ path: `${SHOTS}/settings-columns-final.png` });

    /* ── 外观：图标、全名、详情、配色 ───────────────────────────── */
    dialog = await openPane(page, 'appearance');

    // 单色图标作用到 surface 根，而不是只亮一下分段按钮。
    await dialog.getByTestId('settings-icon-monochrome').click();
    await expect(dialog.getByTestId('settings-icon-monochrome')).toHaveClass(/is-active/);
    await expect(panel).toHaveClass(/is-monochrome-icons/);

    /*
     * 全名：控件与本地偏好落盘是真的；**长名渲染**这一行在这里不可达 ——
     * runner 的行情源把 `name` 写成 ticker（feed-quotes.ts），而 `displayNameOf`
     * 里行情优先于 labels，所以页面上永远没有「比代码更长的名字」。
     * 长名渲染由 grid.spec.ts 的单测钉住（「fullNames:代码下再显示完整名称」），
     * 这里不再留一个靠 `count()` 抽奖、读到 0 就静默跳过的一次性分支。
     */
    const fullNames = toggle(dialog, 'fullNames');
    if (await fullNames.isChecked()) await fullNames.click();
    await expect.poll(async () => (await tablePrefs(page))['fullNames']).not.toBe(true);
    await fullNames.click();
    await expect.poll(async () => (await tablePrefs(page))['fullNames']).toBe(true);
    expect((await tablePrefs(page))['fullNames']).toBe(true);
    // 打开全名不留后遗症：名字格仍然画代码，表没有因此空掉。
    await expect(rowOf(page, 'BTCUSDT')).toContainText('BTC');

    // Symbol 面板开关仍然可切换;空选中的占位提示已移除,详情只在选中行时出现。
    const symbolPanel = toggle(dialog, 'symbolPanel');
    if (!(await symbolPanel.isChecked())) await symbolPanel.click();
    await expect(symbolPanel).toBeChecked();
    await symbolPanel.click();
    await expect(symbolPanel).not.toBeChecked();
    await symbolPanel.click();
    await expect(symbolPanel).toBeChecked();

    // 四个配色开关都在；K 线配色落到表根类；现货没有资金费率时开关禁用并有注解。
    for (const key of ['colorBySign', 'colorStrength', 'redNegativeFunding', 'candleColors']) {
      await expect(dialog.getByTestId(`settings-toggle-${key}`)).toBeAttached();
    }
    await expect(toggle(dialog, 'colorBySign')).toBeChecked();
    const candleColors = toggle(dialog, 'candleColors');
    await candleColors.click();
    await expect(grid).toHaveClass(/is-candle-colors/, { timeout: 15_000 });
    await candleColors.click();
    await expect(grid).not.toHaveClass(/is-candle-colors/, { timeout: 15_000 });

    await expect(toggle(dialog, 'redNegativeFunding')).toBeDisabled();
    await expect(dialog.getByTestId('settings-note-redNegativeFunding'))
      .toContainText(/Requires a provider|需要数据源/);

    /*
     * 终态截图：COLOUR 段在弹层折叠线以下，先滚到底（滚动容器是
     * `settings-pane-appearance` 自己），再断言它真的进了视口 —— 否则
     * 拍到的还是顶部，配色证据就不在图里。
     */
    const appearancePane = dialog.getByTestId('settings-pane-appearance');
    await appearancePane.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(dialog.getByTestId('settings-toggle-candleColors')).toBeInViewport();
    await dialog.screenshot({ path: `${SHOTS}/settings-appearance-final.png` });

    /* ── 工具栏：预览、排序、真实工具栏顺序、复位 ───────────────── */
    dialog = await openPane(page, 'hotbar');
    await expect(dialog.getByTestId('hotbar-preview')).toBeVisible();
    await expect(dialog.locator('.dsh-invest-watchlist-settings-hotbar-row[data-hotbar-key="rowmode"]'))
      .toBeVisible();
    expect(await dialog.getByTestId('hotbar-preview').locator('[data-hotbar-key]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-hotbar-key'))))
      .toEqual(DEFAULT_HOTBAR);

    // Alt+↑ 把「更多」提到「列」前面，关掉弹层看真实工具栏。
    await dialog.locator('.dsh-invest-watchlist-settings-hotbar-row[data-hotbar-key="more"]').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(async () => (await dialog
      .getByTestId('hotbar-preview').locator('[data-hotbar-key]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-hotbar-key')))))
      .toEqual(['group', 'search', 'filter', 'rowmode', 'more', 'columns']);

    // 终态截图：预览已经是重排后的顺序（复位之前拍）。
    await dialog.screenshot({ path: `${SHOTS}/settings-hotbar-final.png` });

    await closeSettings(page);
    // 真实工具栏里「分组」入口只在有分组时渲染；只断言必然存在的键及其顺序。
    const EXPECTED_REAL = ['search', 'filter', 'rowmode', 'more', 'columns'];
    expect((await toolbarKeys(page)).filter((key) => EXPECTED_REAL.includes(key))).toEqual(EXPECTED_REAL);

    // 复位：预览与真实工具栏一起回到默认顺序。
    dialog = await openPane(page, 'hotbar');
    await dialog.getByTestId('settings-reset-hotbar').click();
    await expect.poll(async () => {
      const keys = await toolbarKeys(page);
      return keys.filter((key) => DEFAULT_HOTBAR.includes(key));
    }).toEqual(DEFAULT_HOTBAR.filter((key) => !key.startsWith('group')));
    await expect.poll(async () => (await dialog
      .getByTestId('hotbar-preview').locator('[data-hotbar-key]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-hotbar-key')))))
      .toEqual(DEFAULT_HOTBAR);

    /* ── 自选分组：新建、导入、首先打开、拖动排序 ───────────────── */
    dialog = await openPane(page, 'watchlists');

    // 用现有表单新建分组。
    await dialog.getByTestId('settings-new-group-name').fill(GROUP_NAME);
    await dialog.getByTestId('settings-create-group').click();
    const groupRow = dialog.locator('.dsh-invest-watchlist-settings-watchlist')
      .filter({ hasText: GROUP_NAME });
    await expect(groupRow).toHaveCount(1, { timeout: 15_000 });
    const groupId = (await groupRow.getAttribute('data-group-id')) ?? '';
    expect(groupId).not.toBe('');

    // 选中新分组，后续导入落到它里面（导入写当前分组）。
    await closeSettings(page);
    const groupItem = panel.getByTestId(`group-tab-${groupId}`);
    await expect(groupItem).toBeVisible();
    await groupItem.click();
    await expect(groupItem).toHaveAttribute('aria-selected', 'true');
    await expect(panel).toContainText(/has no instruments yet|还没有.*标的/);

    // 走 Playwright 的文件选择器导入 TradingView 纯文本：2 只可报价、1 只跳过。
    dialog = await openPane(page, 'watchlists');
    const chooserPromise = page.waitForEvent('filechooser');
    await dialog.getByTestId('settings-import-tradingview').click();
    const chooser = await chooserPromise;
    await chooser.setFiles({
      name: 'tradingview-watchlist.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('BINANCE:SOLUSDT\nBINANCE:XRPUSDT\nNASDAQ:AAPL\n', 'utf8'),
    });
    /*
     * 结果提示必须在**弹层里面**：toast 挂在面板根上（z-index 55），设置遮罩是
     * 1200 —— 只发 toast 的话它在弹层打开时是看不见的。两个计数一起钉住；这条
     * 提示不会自动消失，所以可以稳妥地读两次。
     */
    await expect(dialog.getByTestId('settings-import-notice')).toHaveText(
      /(2 added|新增 2 个).*(1 lines skipped|跳过 1 行)/,
      { timeout: 20_000 },
    );
    await expect(rowIn(panel, 'SOLUSDT')).toHaveCount(1, { timeout: 20_000 });
    await expect(rowIn(panel, 'XRPUSDT')).toHaveCount(1, { timeout: 20_000 });
    await expect(rowIn(panel, 'AAPL')).toHaveCount(0);
    await expect.poll(() => dataRowCount(page), { timeout: 20_000 }).toBe(2);

    // 「首先打开」指向新分组，并真的落进本地偏好。
    await dialog.getByTestId('settings-open-group').selectOption(groupId);
    await expect(dialog.getByTestId('settings-open-group')).toHaveValue(groupId);
    expect((await tablePrefs(page))['openGroupId']).toBe(groupId);

    // 重新打开页面：仍然先选中这个分组，表里还是导入的那两只。
    await openWatchlist(page);
    let reopened = surface(page);
    await expect(reopened.getByTestId(`group-tab-${groupId}`)).toHaveText(new RegExp(GROUP_NAME), { timeout: 20_000 });
    await expect(reopened.getByTestId(`group-tab-${groupId}`)).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => dataRowCount(page), { timeout: 20_000 }).toBe(2);
    await expect(rowIn(reopened, 'SOLUSDT')).toHaveCount(1);
    await expect(rowIn(reopened, 'XRPUSDT')).toHaveCount(1);

    /*
     * 分组排序：用真实的 HTML5 拖动（`dragTo` 触发 dragstart/dragover/drop），
     * 把新分组拖到第一行。Alt+↑/↓ 是同一个写入路径的第二入口，留在这里当附加路径。
     */
    dialog = await openPane(page, 'watchlists');
    const orderBefore = await groupRowIds(page);
    expect(orderBefore).toContain(groupId);
    expect(orderBefore[0]).not.toBe(groupId);
    const draggedGroup = dialog.locator(`.dsh-invest-watchlist-settings-watchlist[data-group-id="${groupId}"]`);
    const firstGroup = dialog.locator('.dsh-invest-watchlist-settings-watchlist').first();
    await expect(draggedGroup).toBeVisible();
    await draggedGroup.dragTo(firstGroup);
    await expect.poll(async () => (await groupRowIds(page))[0]).toBe(groupId);
    const orderAfter = await groupRowIds(page);
    expect(orderAfter).not.toEqual(orderBefore);
    expect(orderAfter).toContain(groupId);
    expect(orderAfter).toHaveLength(orderBefore.length);

    // 键盘路径仍在：Alt+↓ 挪到第二，Alt+↑ 回到第一。
    await draggedGroup.focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(async () => (await groupRowIds(page)).indexOf(groupId)).toBe(1);
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(async () => (await groupRowIds(page)).indexOf(groupId)).toBe(0);

    // 拖动顺序真的写进文档（文件是权威），不只是乐观回显。
    await expect.poll(persistedGroupIds, { timeout: 20_000 }).toContain(groupId);
    await expect.poll(async () => (await persistedGroupIds())[0], { timeout: 20_000 }).toBe(groupId);

    /*
     * 终态截图（页面级）：弹层里新分组在最上面、计数是导入的 2 只；弹层外面
     * 的表里还是 SOL/XRP。导入结果仍钉在弹层里（上面那条断言就是证据）。
     */
    await page.screenshot({ path: `${SHOTS}/settings-watchlists-final.png` });

    // 刷新后分组顺序仍在：分组下拉的第一项就是新分组，表里还是那两只。
    await closeSettings(page);
    await openWatchlist(page);
    reopened = surface(page);
    await expect(reopened.getByTestId(`group-tab-${groupId}`)).toHaveText(new RegExp(GROUP_NAME), { timeout: 20_000 });
    const menuIds = (await reopened.locator('[data-testid="group-tabs"] [data-group-id]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-group-id') ?? '')))
      // 「全部 / 持仓」不算分组，它们排在分组之前；排序只看分组。
      .filter((id) => id !== '__all__' && id !== '__positions__');
    expect(menuIds).toContain(groupId);
    expect(menuIds[0]).toBe(groupId);
    await reopened.getByTestId(`group-tab-${groupId}`).click();
    await expect.poll(() => dataRowCount(page), { timeout: 20_000 }).toBe(2);

    /* ── 收尾：整页截图 ─────────────────────────────────────────── */
    await expect(reopened).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/settings-final.png`, fullPage: true });
  });
});
