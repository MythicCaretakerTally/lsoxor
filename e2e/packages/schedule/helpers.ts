// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 事件提醒页的用户故事共用动作。
 *
 * 入口与「我的」其他二级页相同:一级导航「我的」→ 条目 `event-alerts`。
 * 列表 → 任务详情 → 编辑器是三页页面栈,所以这里也按「压栈 / 回栈」来动作。
 *
 * @module e2e/packages/schedule/helpers
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { openMe, openMeEntry } from '../../support/me.ts';
import { appUrl, unique, workspaceDir } from '../../support/env.ts';

export { appUrl, unique, workspaceDir };

/** 事件提醒列表页。 */
export function eventAlertSurface(page: Page): Locator {
  // 全屏切换时宿主会同时挂新旧两棵页面树,取最后挂上的那棵。
  return page.locator('[data-testid="event-alert-page"]').last();
}

/** 任务详情页。 */
export function taskSurface(page: Page): Locator {
  return page.locator('[data-testid="schedule-task-page"]').last();
}

/** 编辑器页。 */
export function editorSurface(page: Page): Locator {
  return page.locator('[data-testid="schedule-editor-page"]').last();
}

/**
 * 打开「我的 → 事件提醒」列表页。
 * @param page - Playwright 页面。
 * @returns 列表页根节点。
 */
export async function openEventAlerts(page: Page): Promise<Locator> {
  await openMe(page);
  await openMeEntry(page, 'event-alerts');
  const surface = eventAlertSurface(page);
  await expect(surface).toBeVisible({ timeout: 20_000 });
  return surface;
}

/**
 * 清掉自己建的任务,让每条故事从空板开始(重跑时也不受上一条故事影响)。
 * 内置任务不归本包管,不动。
 * @param page - Playwright 页面。
 */
export async function resetOwnTasks(page: Page): Promise<void> {
  const ids = await page.evaluate(async () => {
    const response = await fetch('/dsh-invest-schedule/tasks?status=all');
    if (!response.ok) return [];
    const body = await response.json() as { value?: { tasks?: readonly { id: string }[] } };
    return (body.value?.tasks ?? []).map((task) => task.id);
  });
  for (const id of ids) {
    await page.evaluate(async (taskId: string) => {
      await fetch(`/dsh-invest-schedule/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
    }, id);
  }
}

/** 编辑器里的表单(编辑器页只有一份)。 */
export function formOf(page: Page): Locator {
  return page.getByTestId('schedule-form');
}

/** 点事件提醒页头的「新建」进编辑器。 */
export async function openEventEditor(page: Page): Promise<Locator> {
  await page.getByTestId('event-alert-new').click();
  const editor = editorSurface(page);
  await expect(editor).toBeVisible({ timeout: 20_000 });
  return editor;
}

/** 从列表点一行进详情页。 */
export async function openTask(page: Page, title: string): Promise<Locator> {
  const row = page.locator('.dsh-invest-schedule-row[data-own="true"]', { hasText: title }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  const task = taskSurface(page);
  await expect(task).toBeVisible({ timeout: 20_000 });
  return task;
}

/** 回栈:点当前页页头的返回键。 */
export async function back(page: Page): Promise<void> {
  await page.locator('.dsh-invest-schedule-root .dsh-invest-page-back').last().click();
}

/**
 * 按故事的需要落投递目标：绑一个在线会话，或清空成只记录。
 * @param editor - 编辑器页根节点。
 * @param mode - `live` 或 `none`。
 */
async function applyTargets(editor: Locator, mode: 'live' | 'none'): Promise<void> {
  const removes = editor.locator('.dsh-invest-schedule-target-remove');
  for (let index = await removes.count(); index > 0; index -= 1) {
    await removes.first().click();
  }
  if (mode === 'none') return;
  await editor.getByTestId('session-targets-add').click();
  const option = editor.locator('[data-testid^="session-option-"][data-state="online"]').first();
  await expect(option).toBeVisible({ timeout: 10_000 });
  await option.click();
}

/**
 * 填完编辑器表单并保存,等回到上一页。
 *
 * 事件订阅是目前唯一有内置表单的处理器；传 `query` 时按事件表单保存，
 * 否则仍按「标题 + cron」填（供只读/内置任务的故事用）。
 * @param page - Playwright 页面。
 * @param options - 标题、查询与事件字段。
 */
export async function saveTask(
  page: Page,
  options: {
    readonly title: string;
    readonly query?: string;
    readonly expression?: string;
    readonly handler?: string;
    readonly everyMinutes?: string;
    readonly lookbackMinutes?: string;
    readonly sources?: readonly string[];
    readonly keywords?: string;
    readonly prompt?: string;
    /** `live` 绑一个在线会话；`none` 清空目标只记录。 */
    readonly targets?: 'live' | 'none';
  },
): Promise<void> {
  const editor = editorSurface(page);
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.locator('[data-field="title"]').fill(options.title);
  if (options.handler !== undefined) {
    await editor.locator(`[data-handler="${options.handler}"]`).click();
  }
  if (options.query !== undefined) {
    await editor.locator('[data-field="query"]').fill(options.query);
    if (options.everyMinutes !== undefined) {
      await editor.locator('[data-field="event-every"]').fill(options.everyMinutes);
    }
    if (options.lookbackMinutes !== undefined) {
      await editor.locator('[data-field="event-lookback"]').fill(options.lookbackMinutes);
    }
    for (const source of options.sources ?? []) {
      await editor.locator(`[data-source="${source}"]`).click();
    }
    if (options.keywords !== undefined) {
      await editor.locator('[data-field="keywords"]').fill(options.keywords);
    }
    if (options.prompt !== undefined) {
      await editor.locator('[data-field="judge-prompt"]').fill(options.prompt);
    }
    await applyTargets(editor, options.targets ?? 'live');
  } else if (options.expression !== undefined) {
    await editor.locator('[data-field="expression"]').fill(options.expression);
  }
  await editor.getByRole('button', { name: /^Save$|^保存$/ }).click();
  await expect(editor).toHaveCount(0, { timeout: 20_000 });
}

/** 价格预警列表页。 */
export function priceAlertSurface(page: Page): Locator {
  return page.locator('[data-testid="price-alert-page"]').last();
}

/** 价格预警详情页。 */
export function priceAlertDetailSurface(page: Page): Locator {
  return page.locator('[data-testid="price-alert-detail"]').last();
}

/** 价格预警编辑器。 */
export function priceAlertEditorSurface(page: Page): Locator {
  return page.locator('[data-testid="price-alert-editor"]').last();
}

/**
 * 打开「我的 → 价格预警」。
 * @param page - Playwright 页面。
 * @returns 列表页根节点。
 */
export async function openPriceAlerts(page: Page): Promise<Locator> {
  await openMe(page);
  await openMeEntry(page, 'price-alerts');
  const surface = priceAlertSurface(page);
  await expect(surface).toBeVisible({ timeout: 20_000 });
  return surface;
}

/** 清掉自己的价格预警。 */
export async function resetOwnPriceAlerts(page: Page): Promise<void> {
  const ids = await page.evaluate(async () => {
    const response = await fetch('/dsh-invest-schedule/alerts?status=all');
    if (!response.ok) return [];
    const body = await response.json() as { value?: { alerts?: readonly { record?: { id?: string } }[] } };
    return (body.value?.alerts ?? []).map((one) => one.record?.id).filter((id): id is string => typeof id === 'string');
  });
  for (const id of ids) {
    await page.evaluate(async (alertId: string) => {
      await fetch(`/dsh-invest-schedule/alerts/${encodeURIComponent(alertId)}`, { method: 'DELETE' });
    }, id);
  }
}

/** 点页头「新建」进价格预警编辑器。 */
export async function openPriceAlertEditor(page: Page): Promise<Locator> {
  await page.getByTestId('price-alert-new').click();
  const editor = priceAlertEditorSurface(page);
  await expect(editor).toBeVisible({ timeout: 20_000 });
  return editor;
}

/** 填价格预警表单并保存。 */
export async function savePriceAlert(
  page: Page,
  options: {
    readonly title: string;
    readonly ticker: string;
    readonly level: string;
    readonly timeframe?: string;
    readonly targets?: 'live' | 'none';
  },
): Promise<void> {
  const editor = priceAlertEditorSurface(page);
  await expect(editor).toBeVisible({ timeout: 20_000 });
  await editor.locator('[data-field="title"]').fill(options.title);
  await editor.locator('[data-field="ticker"]').fill(options.ticker);
  await editor.locator('[data-field="level"]').fill(options.level);
  if (options.timeframe !== undefined) await editor.locator(`[data-timeframe="${options.timeframe}"]`).click();
  await applyTargets(editor, options.targets ?? 'none');
  await editor.getByTestId('price-alert-save').click();
  await expect(editor).toHaveCount(0, { timeout: 20_000 });
}

/** 从列表点一行进价格预警详情。 */
export async function openPriceAlert(page: Page, title: string): Promise<Locator> {
  const row = page.locator('[data-testid="price-alert-row"]', { hasText: title }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  const detail = priceAlertDetailSurface(page);
  await expect(detail).toBeVisible({ timeout: 20_000 });
  return detail;
}
