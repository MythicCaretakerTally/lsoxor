/**
 * 用户故事 29：自选 AI 列。
 *
 * 值来自宿主 `/ai/values` 与 `/ai/refresh`，这里用 `page.route` 替身固定结果，
 * 覆盖：两指标一列两行、表头刷新、部分失败、新建/删除、上限、窄屏与「全部」视图。
 * 定义本身走真实的自选文档（PUT /dsh-invest/watchlist）。
 */

import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  columnIds,
  grid,
  gridHead,
  gridLayout,
  gridRows,
  openWatchlist,
  rowTexts,
  seedWatchlist,
  surface,
} from '../../support/watchlist.ts';

const SHOTS = 'artifacts/e2e';

const SCORE = {
  id: 'met-score',
  label: '评分',
  prompt: '按涨跌幅给 0-100 的分',
  mode: 'each',
  kind: 'number',
  decimals: 0,
  suffix: '分',
  direction: 'higher-is-up',
  provider: 'p',
  model: 'm',
};

const RISK = {
  id: 'met-risk',
  label: '风险',
  prompt: '给低/中/高风险',
  mode: 'group',
  kind: 'text',
  provider: 'p',
  model: 'm',
};

const COLUMN_A = { id: 'col-a', name: '多空判断', metrics: [SCORE, RISK] };
const COLUMN_B = { id: 'col-b', name: '新闻催化', metrics: [{ ...RISK, id: 'met-news', label: '催化', prompt: '一句话催化' }] };

const AI_IDS = ['dsh-invest-watchlist:ai.col-a', 'dsh-invest-watchlist:ai.col-b'];

const ITEMS = [
  { id: 'i-1', venue: 'binance', market: 'spot', ticker: 'BTCUSDT', name: 'BTC', groupId: 'g-ai', order: 0, addedAt: 1 },
  { id: 'i-2', venue: 'binance', market: 'spot', ticker: 'ETHUSDT', name: 'ETH', groupId: 'g-ai', order: 1, addedAt: 1 },
];

const VIEW = {
  sort: { key: 'order', dir: 'asc' },
  columns: [
    { id: 'dsh-invest-watchlist:name', order: 0, width: 140, visible: true },
    { id: AI_IDS[0], order: 1, width: 160, visible: true },
    { id: AI_IDS[1], order: 2, width: 140, visible: true },
  ],
};

function valuesPayload(options: { readonly failSecond?: boolean; readonly refreshed?: boolean } = {}): unknown {
  const score = options.refreshed ? 80 : 72;
  const values = [
    { columnId: 'col-a', metricIndex: 0, membershipId: 'i-1', num: score, status: 'ok', computedAt: 1_000 },
    { columnId: 'col-a', metricIndex: 1, membershipId: 'i-1', text: '低', status: 'ok', computedAt: 1_000 },
    { columnId: 'col-a', metricIndex: 0, membershipId: 'i-2', num: -12, status: 'ok', computedAt: 1_000 },
    options.failSecond === true
      ? { columnId: 'col-a', metricIndex: 1, membershipId: 'i-2', status: 'error', error: 'missing', computedAt: 0 }
      : { columnId: 'col-a', metricIndex: 1, membershipId: 'i-2', text: '高', status: 'ok', computedAt: 1_000 },
    { columnId: 'col-b', metricIndex: 0, membershipId: 'i-1', text: '利好', status: 'ok', computedAt: 1_000 },
    { columnId: 'col-b', metricIndex: 0, membershipId: 'i-2', text: '中性', status: 'ok', computedAt: 1_000 },
  ];
  const runs = [
    { columnId: 'col-a', metricIndex: 0, startedAt: 900, finishedAt: 1_000, calls: 2, usage: { inputTokens: 10, outputTokens: 4 }, status: 'ok' },
    options.failSecond === true
      ? { columnId: 'col-a', metricIndex: 1, startedAt: 900, finishedAt: 1_000, calls: 1, usage: { inputTokens: 8, outputTokens: 2 }, status: 'partial', error: 'missing' }
      : { columnId: 'col-a', metricIndex: 1, startedAt: 900, finishedAt: 1_000, calls: 1, usage: { inputTokens: 8, outputTokens: 2 }, status: 'ok' },
    { columnId: 'col-b', metricIndex: 0, startedAt: 900, finishedAt: 1_000, calls: 1, usage: { inputTokens: 5, outputTokens: 2 }, status: 'ok' },
  ];
  return { ok: true, groupId: 'g-ai', savedAt: 1_000, stale: [], values, runs };
}

/** 装 AI 值/刷新/模型三条替身。 */
async function stubAi(page: Page, options: { readonly failSecond?: boolean } = {}): Promise<{ refreshBodies: Array<Record<string, unknown>> }> {
  const refreshBodies: Array<Record<string, unknown>> = [];
  await page.route('**/dsh-invest-watchlist/ai/values*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(valuesPayload(options)) });
  });
  await page.route('**/dsh-invest-watchlist/ai/refresh', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    refreshBodies.push(body);
    const columnId = String(body['columnId'] ?? '');
    const payload = valuesPayload({ ...options, refreshed: true }) as { values: Array<Record<string, unknown>>; runs: unknown[]; savedAt: number };
    // 新列没有预置值:给它一份。
    if (!payload.values.some((value) => value['columnId'] === columnId)) {
      payload.values.push(
        { columnId, metricIndex: 0, membershipId: 'i-1', num: 66, status: 'ok', computedAt: 2_000 },
        { columnId, metricIndex: 0, membershipId: 'i-2', num: -3, status: 'ok', computedAt: 2_000 },
      );
      payload.runs.push({ columnId, metricIndex: 0, startedAt: 1_900, finishedAt: 2_000, calls: 2, usage: { inputTokens: 6, outputTokens: 2 }, status: 'ok' });
    }
    payload.savedAt = 2_000;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, ...payload, calls: 2, usage: { inputTokens: 12, outputTokens: 6 }, failed: 0, truncated: false }),
    });
  });
  await page.route('**/dsh-invest-watchlist/dynamic/models', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ models: [{ provider: 'p', id: 'm', name: 'Model' }], default: { provider: 'p', id: 'm' } }),
    });
  });
  return { refreshBodies };
}

/** 写入文档 + 视图;seedWatchlist 不覆盖 view,所以视图单独走一次 view op。 */
async function seedAiWatchlist(page: Page, options: {
  readonly columns?: readonly unknown[];
  readonly extraGroup?: boolean;
} = {}): Promise<void> {
  const workspace = process.env.DSH_E2E_WORKSPACE ?? '';
  const columns = options.columns ?? [COLUMN_A, COLUMN_B];
  await seedWatchlist(page, {
    groups: [
      { id: 'g-ai', name: 'AI 测试', parentId: null, order: 0, aiColumns: columns },
      ...(options.extraGroup === true ? [{ id: 'g-empty', name: '空组', parentId: null, order: 1 }] : []),
    ],
    items: ITEMS,
  });
  await page.evaluate(async ({ workspaceId, view }) => {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      ...(workspaceId === '' ? {} : { 'x-dsh-invest-workspace': workspaceId }),
    };
    const read = await fetch('/dsh-invest/watchlist', { headers });
    const payload = await read.json() as { revision?: number };
    await fetch('/dsh-invest/watchlist', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ baseRevision: payload.revision ?? 0, ops: [{ kind: 'view', view }] }),
    });
  }, { workspaceId: workspace, view: VIEW });
  // 文档与视图都落盘后整页重开:上一个用例留下的列/值状态不会带进这一条。
  await page.reload();
  await openWatchlist(page);
}

/** 打开设置。 */
async function openSettings(page: Page): Promise<Locator> {
  const dialog = page.getByTestId('table-settings');
  if (!(await dialog.isVisible().catch(() => false))) {
    await page.getByTestId('table-settings-button').last().click();
    await expect(dialog).toBeVisible({ timeout: 15_000 });
  }
  // 宿主 Modal 的入场动画没跑完时截图,拿到的是半透明卡片。
  await dialog.evaluate(async (element) => {
    const card = element.parentElement;
    if (card === null) return;
    await Promise.all(card.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
  });
  return dialog;
}

/** 关闭设置（没开就跳过）。 */
async function closeSettings(page: Page): Promise<void> {
  const dialog = page.getByTestId('table-settings');
  if (!(await dialog.isVisible().catch(() => false))) return;
  await dialog.getByTestId('settings-close').click();
  await expect(dialog).toBeHidden();
}

/** 在 AI 列的表头刷新命中区里点一下。 */
async function clickAiRefresh(page: Page, columnIndex: number): Promise<void> {
  const layout = await gridLayout(page);
  const box = await grid(page).locator('canvas[data-testid="data-grid-canvas"]').first().boundingBox();
  if (box === null) throw new Error('canvas 不可见');
  const widthBefore = layout.columns.slice(0, columnIndex).reduce((sum, column) => sum + column.width, 0);
  const width = layout.columns[columnIndex]?.width ?? 120;
  await page.mouse.click(box.x + widthBefore + width - 14, box.y + 16);
}

/** 在 AI 列的表头排序命中区里点一下(刷新左边那一段)。 */
async function clickAiSort(page: Page, columnIndex: number): Promise<void> {
  const layout = await gridLayout(page);
  const box = await grid(page).locator('canvas[data-testid="data-grid-canvas"]').first().boundingBox();
  if (box === null) throw new Error('canvas 不可见');
  const widthBefore = layout.columns.slice(0, columnIndex).reduce((sum, column) => sum + column.width, 0);
  const width = layout.columns[columnIndex]?.width ?? 120;
  await page.mouse.click(box.x + widthBefore + width - 37, box.y + 16);
}

/**
 * 编辑器里的每个控件都必须落在自己的字段列里:输入框曾是 content-box,
 * 「宽 100% + 内边距」多出 20px,窄屏直接顶出卡片被裁掉。
 */
async function expectAiFieldsFit(settings: Locator): Promise<void> {
  const overflow = await settings.getByTestId('settings-pane-ai-editor').evaluate((pane) => {
    const results: Array<{ control: string; beyond: number }> = [];
    for (const field of pane.querySelectorAll('.dsh-invest-watchlist-ai-field')) {
      const control = field.querySelector<HTMLElement>(
        "input:not([type='checkbox']), textarea, .dsh-invest-watchlist-dynamic-select",
      );
      if (control === null) continue;
      const beyond = control.getBoundingClientRect().right - field.getBoundingClientRect().right;
      if (beyond > 0.5) results.push({ control: control.className, beyond });
    }
    return results;
  });
  expect(overflow).toEqual([]);
}

/** 文档里当前的排序(落盘的那一份)。 */
async function readSort(page: Page): Promise<unknown> {
  return page.evaluate(async (workspaceId) => {
    const headers: Record<string, string> = workspaceId === '' ? {} : { 'x-dsh-invest-workspace': workspaceId };
    const response = await fetch('/dsh-invest/watchlist', { headers });
    const payload = await response.json() as { document?: { view?: { sort?: unknown } } };
    return payload.document?.view?.sort;
  }, process.env.DSH_E2E_WORKSPACE ?? '');
}

test.describe('US-29 自选 AI 列', () => {
  // 首条用例要先冷启动整个 DSH;默认 180s 在慢机器上会卡在 beforeEach。
  test.setTimeout(240_000);

  test.beforeEach(async ({ page }) => {
    await stubAi(page);
    await openWatchlist(page);
  });

  test('两指标一列两行;表头带标签;设置行显示状态', async ({ page }) => {
    await seedAiWatchlist(page);
    await expect(gridHead(page)).toContainText('多空判断');
    await expect(gridHead(page)).toContainText('评分');
    await expect(gridHead(page)).toContainText('风险');
    await expect(gridRows(page).filter({ hasText: 'BTC' })).toContainText('72分');
    await expect(gridRows(page).filter({ hasText: 'BTC' })).toContainText('低');
    await surface(page).screenshot({ path: `${SHOTS}/29-ai-columns-table.png` });

    const settings = await openSettings(page);
    await expect(settings.getByTestId('settings-ai-sub-col-a')).toContainText('评分');
    await settings.screenshot({ path: `${SHOTS}/29-ai-columns-settings.png` });
    await closeSettings(page);
  });

  test('表头刷新只打一列;旧值换成新值', async ({ page }) => {
    const { refreshBodies } = await stubAi(page);
    await seedAiWatchlist(page);
    await expect(gridRows(page).filter({ hasText: 'BTC' })).toContainText('72分');
    await clickAiRefresh(page, 1);
    await expect.poll(() => refreshBodies.length).toBeGreaterThan(0);
    expect(refreshBodies[0]?.['columnId']).toBe('col-a');
    await expect(gridRows(page).filter({ hasText: 'BTC' })).toContainText('80分');
    await surface(page).screenshot({ path: `${SHOTS}/29-ai-columns-refreshed.png` });
  });

  test('表头排序:数值列可排序;文本列点了不动', async ({ page }) => {
    await seedAiWatchlist(page);
    await expect(gridRows(page).filter({ hasText: 'BTC' })).toContainText('72分');

    await clickAiSort(page, 1);
    await expect.poll(async () => readSort(page)).toMatchObject({ key: AI_IDS[0], dir: 'desc' });
    await clickAiSort(page, 1);
    await expect.poll(async () => readSort(page)).toMatchObject({ key: AI_IDS[0], dir: 'asc' });
    // 升序:ETH 的 -12 排在 BTC 的 72 前面。
    await expect.poll(async () => (await rowTexts(page))[0]).toContain('ETH');
    await surface(page).screenshot({ path: `${SHOTS}/29-ai-columns-sort.png` });

    // COLUMN_B 只有文本指标:同一段 x 不是排序命中区。
    const before = await readSort(page);
    await clickAiSort(page, 2);
    await expect.poll(async () => readSort(page)).toEqual(before);
  });

  test('部分失败:表头红点在 canvas 里,设置行给可断言的文字', async ({ page }) => {
    await stubAi(page, { failSecond: true });
    await seedAiWatchlist(page);
    const settings = await openSettings(page);
    await expect(settings.getByTestId('settings-ai-sub-col-a')).toContainText(/失败|failed/);
    await settings.screenshot({ path: `${SHOTS}/29-ai-columns-partial.png` });
    await closeSettings(page);
  });

  test('新建一列表:保存并刷新后出现在表头,删除后消失', async ({ page }) => {
    await seedAiWatchlist(page, { columns: [COLUMN_A] });
    let settings = await openSettings(page);
    await settings.getByTestId('settings-new-ai').click();
    await expect(settings.getByTestId('settings-pane-ai-editor')).toBeVisible();
    await settings.getByTestId('ai-column-name').fill('事件日历');
    await settings.getByTestId('ai-metric-label-0').fill('事件');
    await settings.getByTestId('ai-metric-prompt-0').fill('最近有无事件');
    await settings.getByTestId('ai-metric-kind-text-0').click();
    await expectAiFieldsFit(settings);
    await settings.screenshot({ path: `${SHOTS}/29-ai-columns-editor.png` });
    await expect(settings.getByTestId('ai-save')).toBeEnabled();
    await settings.getByTestId('ai-save').click();
    await expect(settings.getByTestId('ai-column-editor')).toBeHidden({ timeout: 20_000 });
    await closeSettings(page);
    await expect(gridHead(page)).toContainText('事件日历');

    settings = await openSettings(page);
    const row = settings.locator('.dsh-invest-watchlist-settings-column').filter({ hasText: '事件日历' });
    await row.locator('[data-testid^="settings-ai-edit-"]').last().click();
    await expect(settings.getByTestId('ai-column-editor')).toBeVisible();
    await expectAiFieldsFit(settings);
    await settings.screenshot({ path: `${SHOTS}/29-ai-columns-edit.png` });
    await settings.getByTestId('ai-delete').click();
    await settings.getByTestId('ai-delete-confirm').click();
    await expect(settings.getByTestId('ai-column-editor')).toBeHidden({ timeout: 10_000 });
    await closeSettings(page);
    await expect(gridHead(page)).not.toContainText('事件日历');
  });

  test('上限 20 列:新建禁用', async ({ page }) => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      ...COLUMN_B,
      id: `col-${String(index).padStart(2, '0')}`,
      name: `AI ${String(index + 1)}`,
    }));
    await stubAi(page);
    await seedAiWatchlist(page, { columns: many });
    const settings = await openSettings(page);
    await expect(settings.getByTestId('settings-new-ai')).toBeDisabled();
    await expect(settings).toContainText('20/20');
    await settings.screenshot({ path: `${SHOTS}/29-ai-columns-limit.png` });
    await closeSettings(page);
  });

  test('「全部」视图不显示 AI 列;切回分组恢复', async ({ page }) => {
    await seedAiWatchlist(page, { extraGroup: true });
    // 重开后默认落在「全部」;先切到有 AI 列的分组。
    await surface(page).locator('[data-group-id="g-ai"]').first().click();
    await expect.poll(async () => (await columnIds(page)).includes(AI_IDS[0] ?? '')).toBe(true);
    await surface(page).getByTestId('group-tab-all').click();
    await expect.poll(async () => (await columnIds(page)).includes(AI_IDS[0] ?? '')).toBe(false);
    await surface(page).locator('[data-group-id="g-ai"]').first().click();
    await expect.poll(async () => (await columnIds(page)).includes(AI_IDS[0] ?? '')).toBe(true);
  });

  test('390px:设置里的 AI 编辑器字段不溢出', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedAiWatchlist(page, { columns: [COLUMN_A] });
    const settings = await openSettings(page);
    await settings.getByTestId('settings-new-ai').click();
    await expect(settings.getByTestId('settings-pane-ai-editor')).toBeVisible();
    await expectAiFieldsFit(settings);
    const width = await settings.getByTestId('ai-column-name').evaluate((element) => element.getBoundingClientRect().width);
    expect(width).toBeGreaterThan(80);
    await settings.screenshot({ path: `${SHOTS}/29-ai-columns-390.png` });
  });
});
