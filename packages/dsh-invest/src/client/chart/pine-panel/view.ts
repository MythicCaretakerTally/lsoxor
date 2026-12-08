// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Pine 面板的五段式界面。
 *
 * @module dsh-invest/client/chart/pine-panel/view
 */

import type { WidgetContext } from '@luxalgo/vela/plugin';
import { PINE_PANEL_SYNC_EVENT, type PinePanelSyncDetail } from './events.ts';
import type { Report, Study } from '../../../shared/document.ts';
import { createPineEditor, DEFAULT_PINE } from './editor.ts';
import { PINE_PANEL_CSS } from './styles.ts';
import {
  bestWorstOf,
  drawdownSeries,
  longShortOf,
  money,
  monthlyReturns,
  pct,
  pnlBuckets,
  statsOf,
  tradeRows,
  type PineTradeRow,
} from './analytics.ts';
import type {
  PineInputField,
  PinePanelHost,
  PinePanelState,
  PineRunDetail,
  PineTab,
  PineIndicatorRun,
} from './types.ts';

/** 面板挂载依赖。 */
export interface PinePanelMountDeps {
  ctx: WidgetContext;
  body: HTMLElement;
  host: PinePanelHost;
  locale: 'zh' | 'en';
}

/** 挂载句柄。 */
export interface PinePanelHandle {
  onChart(): void;
  onOpen(): void;
  destroy(): void;
}

type RunPhase = 'idle' | 'preparing' | 'running' | 'applying' | 'committing' | 'done' | 'error';

interface LogEntry {
  at: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  text: string;
}

const SOURCE_EVENT = 'dsh-invest:pine-source';

const ICON = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  spinner: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.2-8.56" stroke-linecap="round"/></svg>',
  chevron: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m8 9-4 3 4 3M16 9l4 3-4 3M14 5l-4 14"/></svg>',
  back: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  log: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" stroke-linecap="round"/></svg>',
  error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3 2.5 20.5h19L12 3Z"/><path d="M12 9v5M12 17h.01" stroke-linecap="round"/></svg>',
  run: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M8 5.5 18 12 8 18.5V5.5Z" stroke-linejoin="round"/></svg>',
  expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m6 15 6-6 6 6" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 21h16" stroke-linecap="round"/></svg>',
  collapse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 3h16" stroke-linecap="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke-linecap="round"/></svg>',
};

/** 创建元素。 */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 转义文本。 */
function _esc(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 深拷贝输入。 */
function cloneInputs(inputs: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> {
  return { ...(inputs ?? {}) };
}

/** 程序化检测脚本名。 */
function declaredName(source: string): string | undefined {
  const match = /(?:indicator|strategy)\s*\(\s*["']([^"']+)["']/.exec(source);
  return match?.[1]?.trim() || undefined;
}

/** 输入是否可见。 */
function inputVisible(field: PineInputField, values: Record<string, unknown>): boolean {
  const gates = Array.isArray(field.when) ? field.when : field.when === undefined ? [] : [field.when];
  if (gates.length === 0) return true;
  for (const gate of gates) {
    if (typeof gate !== 'object' || gate === null) continue;
    const record = gate as { key?: unknown; equals?: unknown; anyOf?: unknown };
    if (typeof record.key !== 'string') continue;
    const current = values[record.key];
    if (record.equals !== undefined && current !== record.equals) return false;
    if (Array.isArray(record.anyOf) && !record.anyOf.includes(current)) return false;
  }
  return true;
}

/** 数字或文本。 */
function inputValue(field: PineInputField, values: Record<string, unknown>): string | number | boolean {
  const value = values[field.key];
  if (typeof value === 'string' || typeof value === 'number') return value;
  return field.defval;
}

/** 当前本地时间。 */
function nowLabel(): string {
  const date = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 日期。 */
function dateOf(ms: number | undefined): string {
  if (ms === undefined) return '—';
  const date = new Date(ms);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${String(date.getFullYear()).slice(2)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 挂载面板。 */
export function mountPinePanel(deps: PinePanelMountDeps): PinePanelHandle {
  const { body, host, locale } = deps;
  const copy = (zh: string, en: string): string => (locale === 'en' ? en : zh);
  ensureStyles();

  const panelState: PinePanelState = {
    tabs: [],
    drawer: { open: true, tab: 'run', height: 380 },
  };
  let tabs: PineTab[] = [];
  let activeId = '';
  let schema: readonly PineInputField[] = [];
  let diagnostics: Array<{ message: string; line?: number }> = [];
  let warnings: Array<{ message: string; line?: number }> = [];
  let logs: LogEntry[] = [];
  let reports: Report[] = [];
  let historyScope: 'current' | 'all' = 'current';
  let indicatorRuns: PineIndicatorRun[] = [];
  let indicatorResult: PineIndicatorRun | undefined;
  let runPhase: RunPhase = 'idle';
  let lastRunSource = '';
  let runStarted = 0;
  let runElapsed = 0;
  let runError: string | undefined;
  let resultRunId: string | undefined;
  let resultTab = 'overview';
  let resultDetail: PineRunDetail | undefined;
  let resultError: string | undefined;
  let resultLoading = false;
  let resultExpanded = false;
  let runDrawerHeight = panelState.drawer.height;
  let prepareTimer: ReturnType<typeof setTimeout> | undefined;
  let prepareVersion = 0;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let runTimer: ReturnType<typeof setInterval> | undefined;
  let pendingCloseId: string | undefined;
  let closeNotice: string | undefined;
  let closeNoticeTimer: ReturnType<typeof setTimeout> | undefined;
  let suppress = false;
  let disposed = false;

  const root = el('section', 'dsh-invest-pine-root');
  root.dataset.testid = 'pine-panel';
  const tabsBar = el('div', 'dsh-invest-pine-tabs');
  tabsBar.dataset.testid = 'pine-tabs';
  const tabScroll = el('div', 'dsh-invest-pine-tabscroll');
  const addButton = el('button', 'dsh-invest-pine-add', '+');
  addButton.type = 'button';
  addButton.dataset.pp = 'new';
  addButton.title = copy('新建脚本', 'New script');
  addButton.setAttribute('aria-label', copy('新建脚本', 'New script'));
  const spacer = el('span', 'dsh-invest-pine-spacer');
  const topRun = el('button', 'dsh-invest-pine-run');
  topRun.dataset.testid = 'pine-run-top';
  topRun.type = 'button';
  topRun.dataset.pp = 'run';
  tabsBar.append(tabScroll, addButton, spacer, topRun);
  const editorHost = el('div', 'dsh-invest-pine-editor');
  editorHost.dataset.testid = 'pine-editor';
  const status = el('div', 'dsh-invest-pine-status');
  status.dataset.testid = 'pine-status';
  const resizer = el('button', 'dsh-invest-pine-resizer');
  resizer.type = 'button';
  resizer.setAttribute('aria-label', copy('调整运行面板高度', 'Resize run panel'));
  const drawer = el('div', 'dsh-invest-pine-drawer');
  drawer.dataset.testid = 'pine-drawer';
  root.append(editorHost, status, resizer, drawer);
  body.classList.add('dsh-invest-ext-panel', 'dsh-invest-pine-body');
  body.append(root);
  root.style.setProperty('--dsh-pine-drawer-h', `${panelState.drawer.height}px`);
  const panelElement = body.parentElement?.classList.contains('vela-panel') === true
    ? body.parentElement
    : null;
  panelElement?.classList.add('dsh-invest-pine-panel');
  const panelHeader = panelElement?.querySelector<HTMLElement>('.vela-panel-header') ?? null;
  panelHeader?.classList.add('dsh-invest-pine-panel-header');
  const headerSlot = panelHeader?.querySelector<HTMLElement>('.vela-panel-header-slot') ?? null;
  if (headerSlot === null) root.prepend(tabsBar);
  else headerSlot.append(tabsBar);
  const panelHandle = el('button', 'dsh-invest-pine-panel-resizer');
  panelHandle.type = 'button';
  panelHandle.title = copy('拖动调整面板高度', 'Drag to resize the panel');
  panelHandle.setAttribute('aria-label', copy('调整 Pine 面板高度', 'Resize the Pine panel'));
  const sizeObserver = typeof ResizeObserver === 'undefined'
    ? undefined
    : new ResizeObserver(() => {
      fitDrawer();
      syncPanelHandle();
    });
  sizeObserver?.observe(body);

  const editor = createPineEditor(editorHost, DEFAULT_PINE, () => {
    if (disposed || suppress) return;
    const tab = activeTab();
    if (tab === undefined) return;
    const source = editor.state.doc.toString();
    if (source === tab.source) {
      renderStatus();
      return;
    }
    tab.source = source;
    tab.updatedAt = Date.now();
    if (runPhase === 'idle' || runPhase === 'done' || runPhase === 'error') runPhase = 'preparing';
    renderTabs();
    renderStatus();
    schedulePrepare();
    scheduleSave();
  });

  function ensureStyles(): void {
    if (document.getElementById('dsh-invest-pine-style') !== null) return;
    const style = document.createElement('style');
    style.id = 'dsh-invest-pine-style';
    style.textContent = PINE_PANEL_CSS;
    document.head.append(style);
  }

  function activeTab(): PineTab | undefined {
    return tabs.find((tab) => tab.id === activeId);
  }

  function heightStorageKey(kind: 'panel-height' | 'drawer-height'): string {
    return `dsh-invest:pine:${host.slug}:${kind}`;
  }

  function readStoredHeight(kind: 'panel-height' | 'drawer-height'): number | undefined {
    try {
      const raw = window.localStorage.getItem(heightStorageKey(kind));
      if (raw === null) return undefined;
      const value = Number(raw);
      return Number.isFinite(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }

  function storeHeight(kind: 'panel-height' | 'drawer-height', value: number): void {
    try {
      window.localStorage.setItem(heightStorageKey(kind), String(Math.round(value)));
    } catch {
      // 隐私模式或存储被禁用时,高度只在本次面板会话有效。
    }
  }

  function studyOf(tab: PineTab | undefined): Study | undefined {
    if (tab?.studyId === undefined) return undefined;
    return snapshotStudies.find((study) => study.id === tab.studyId);
  }

  let snapshotStudies: readonly Study[] = [];

  function baselineOf(tab: PineTab | undefined): { source: string; inputs: Record<string, unknown> } | undefined {
    const study = studyOf(tab);
    if (study === undefined) return undefined;
    return { source: study.source ?? '', inputs: cloneInputs(study.inputs) };
  }

  function isDirty(tab: PineTab | undefined): boolean {
    if (tab === undefined) return false;
    const base = baselineOf(tab);
    if (base === undefined) return tab.source.trim() !== '';
    return base.source !== tab.source || JSON.stringify(base.inputs) !== JSON.stringify(tab.inputs);
  }

  function dayOf(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function instantOf(day: string, endOfDay: boolean): number | undefined {
    if (day.trim() === '') return undefined;
    const value = Date.parse(`${day.trim()}T${endOfDay ? '23:59:59' : '00:00:00'}Z`);
    return Number.isFinite(value) ? value : undefined;
  }

  function validDay(day: string): boolean {
    const value = day.trim();
    if (value === '') return true;
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && instantOf(value, false) !== undefined;
  }

  function rangeOfTab(tab: PineTab | undefined): { from?: number; to?: number; valid: boolean } {
    const fromDay = tab?.fromDay ?? '';
    const toDay = tab?.toDay ?? '';
    const from = instantOf(fromDay, false);
    const to = instantOf(toDay, true);
    return {
      from,
      to,
      valid: validDay(fromDay) && validDay(toDay) && !(from !== undefined && to !== undefined && from > to),
    };
  }

  function loadSource(tab: PineTab): void {
    suppress = true;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: tab.source },
    });
    suppress = false;
    editor.dispatch({ selection: { anchor: 0 } });
    renderStatus();
  }

  function schedulePrepare(delay = 400): void {
    if (prepareTimer !== undefined) clearTimeout(prepareTimer);
    prepareTimer = setTimeout(() => { void prepareActive(); }, delay);
  }

  async function prepareActive(): Promise<void> {
    const tab = activeTab();
    if (tab === undefined) return;
    const version = ++prepareVersion;
    const keepDone = runPhase === 'done' && tab.source === lastRunSource;
    if (!keepDone && (runPhase === 'idle' || runPhase === 'done' || runPhase === 'error')) {
      runPhase = 'preparing';
    }
    renderStatus();
    try {
      const result = await host.prepare(tab.source);
      if (version !== prepareVersion || disposed) return;
      schema = result.inputs;
      diagnostics = [];
      warnings = [];
      tab.inputs = reconcileInputs(tab.inputs, result.inputs);
      tab.title = result.meta.title ?? declaredName(tab.source) ?? tab.title;
      const check = await host.validate(tab.source);
      if (version !== prepareVersion || disposed) return;
      if (!check.ok) {
        diagnostics = [{ message: check.message }];
        if (runPhase === 'preparing') runPhase = 'idle';
        renderAll();
        return;
      }
      if (runPhase === 'preparing') runPhase = 'idle';
      renderAll();
    } catch (error) {
      if (version !== prepareVersion || disposed) return;
      schema = [];
      diagnostics = [{ message: error instanceof Error ? error.message : String(error) }];
      warnings = [];
      if (runPhase === 'preparing') runPhase = 'idle';
      renderAll();
    }
  }

  function reconcileInputs(current: Record<string, unknown>, fields: readonly PineInputField[]): Record<string, unknown> {
    const next: Record<string, unknown> = {};
    for (const field of fields) {
      next[field.key] = current[field.key] !== undefined ? current[field.key] : field.defval;
    }
    return next;
  }

  function renderTabs(): void {
    tabScroll.replaceChildren();
    for (const tab of tabs) {
      const node = el('div', 'dsh-invest-pine-tab');
      node.setAttribute('role', 'tab');
      node.tabIndex = 0;
      node.dataset.pp = 'tab';
      node.dataset.id = tab.id;
      node.classList.toggle('is-active', tab.id === activeId);
      const label = declaredName(tab.source) ?? tab.title ?? copy('未命名脚本', 'Untitled script');
      node.title = label;
      const icon = el('span', 'icon');
      icon.innerHTML = ICON.code;
      const name = el('span', 'name', label);
      node.append(icon, name);
      if (isDirty(tab)) node.append(el('span', 'dot'));
      const close = el('button', 'close');
      close.type = 'button';
      close.innerHTML = ICON.close;
      close.dataset.pp = 'close';
      close.dataset.id = tab.id;
      close.setAttribute('aria-label', copy('关闭标签', 'Close tab'));
      node.append(close);
      tabScroll.append(node);
    }
    requestAnimationFrame(() => {
      const active = tabScroll.querySelector('.is-active');
      active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  function statusText(): string {
    if (runPhase === 'preparing') return copy('校验中', 'Checking');
    if (runPhase === 'running') return copy(`运行中 · ${runElapsed.toFixed(1)}s`, `Running · ${runElapsed.toFixed(1)}s`);
    if (runPhase === 'applying') return copy('应用中', 'Applying');
    if (runPhase === 'committing') return copy('记录中', 'Committing');
    if (runPhase === 'done') return copy('运行完成', 'Run complete');
    if (runPhase === 'error') return copy('运行失败', 'Run failed');
    if (diagnostics.length > 0) return copy('有错误', 'Has errors');
    return copy('就绪', 'Ready');
  }

  interface RunButtonState {
    running: boolean;
    disabled: boolean;
    html: string;
  }

  function runButtonState(): RunButtonState {
    const running = runPhase === 'running' || runPhase === 'applying'
      || runPhase === 'committing' || runPhase === 'preparing';
    const disabled = running || editor.state.doc.toString().trim() === ''
      || diagnostics.length > 0 || !rangeOfTab(activeTab()).valid;
    const html = `${running ? `<span class="dsh-invest-pine-spin">${ICON.spinner}</span>` : ICON.play}<span>${running ? copy('运行中', 'Running') : copy('运行', 'Run')}</span>`;
    return { running, disabled, html };
  }

  function paintRunButton(button: HTMLButtonElement | null, state: RunButtonState): void {
    if (button === null) return;
    const mode = state.running ? 'running' : 'idle';
    if (button.dataset.runMode !== mode) {
      button.dataset.runMode = mode;
      button.innerHTML = state.html;
    }
    button.disabled = state.disabled;
  }

  function renderStatus(): void {
    const head = editor.state.selection.main.head;
    const line = editor.state.doc.lineAt(head);
    const column = head - line.from + 1;
    const left = el('span', undefined, copy(`行 ${line.number} · 列 ${column}`, `Ln ${line.number}, Col ${column}`));
    const right = el('span', 'right');
    if (warnings.length > 0) {
      right.append(el('span', 'warn', copy(`警告 ${warnings.length}`, `Warnings ${warnings.length}`)));
    }
    if (diagnostics.length > 0) {
      right.append(el('span', 'bad', copy(`错误 ${diagnostics.length}`, `Errors ${diagnostics.length}`)));
    } else if (warnings.length === 0) {
      right.append(el('span', 'ok', '✓'));
    }
    const elapsed = runPhase === 'done' && runElapsed > 0 ? ` · ${Math.round(runElapsed * 1000)}ms` : '';
    const text = el(
      'span',
      closeNotice !== undefined ? 'warn' : runPhase === 'error' ? 'bad' : runPhase === 'done' ? 'ok' : undefined,
      closeNotice ?? `${statusText()}${elapsed}`,
    );
    right.append(text);
    status.replaceChildren(left, right);
    const state = runButtonState();
    paintRunButton(topRun, state);
    paintRunButton(drawer.querySelector<HTMLButtonElement>('[data-testid="pine-run"]'), state);
  }

  function renderAll(): void {
    renderTabs();
    renderStatus();
    renderDrawer();
    saveThemeHeight();
  }

  function renderDrawer(): void {
    drawer.classList.toggle('is-closed', !panelState.drawer.open);
    resizer.hidden = !panelState.drawer.open;
    root.style.setProperty('--dsh-pine-drawer-h', `${panelState.drawer.height}px`);
    const head = el('div', 'dsh-invest-pine-drawer-head');
    head.dataset.testid = 'pine-drawer-head';
    const chevron = el('button', 'dsh-invest-pine-chevron');
    chevron.type = 'button';
    chevron.dataset.pp = 'toggle-drawer';
    chevron.innerHTML = panelState.drawer.open ? ICON.collapse : ICON.expand;
    chevron.setAttribute('aria-expanded', String(panelState.drawer.open));
    chevron.setAttribute('aria-label', copy('展开或收起运行面板', 'Toggle run panel'));
    head.append(chevron);
    const tabDefs: Array<{ id: 'run' | 'log' | 'error'; zh: string; en: string; icon: string; count?: number }> = [
      { id: 'run', zh: '运行', en: 'Run', icon: ICON.run },
      { id: 'log', zh: '日志', en: 'Log', icon: ICON.log, count: logs.length },
      { id: 'error', zh: '错误', en: 'Errors', icon: ICON.error, count: diagnostics.length + warnings.length + (runError === undefined ? 0 : 1) },
    ];
    for (const def of tabDefs) {
      const button = el('button', 'dsh-invest-pine-dtab');
      button.type = 'button';
      button.dataset.pp = 'drawer-tab';
      button.dataset.tab = def.id;
      button.classList.toggle('is-active', panelState.drawer.tab === def.id);
      const icon = el('span', 'icon');
      icon.innerHTML = def.icon;
      const label = el('span', 'label', copy(def.zh, def.en));
      button.append(icon, label);
      if (def.count !== undefined && def.count > 0) {
        button.append(el('span', 'badge', String(def.count)));
      }
      head.append(button);
    }
    head.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('[data-pp="drawer-tab"]') !== null) return;
      if (target.closest('[data-pp="toggle-drawer"]') !== null) return;
      panelState.drawer.open = !panelState.drawer.open;
      renderDrawer();
      scheduleSave();
    });
    const body = el('div', 'dsh-invest-pine-drawer-body');
    if (panelState.drawer.open) {
      if (resultRunId !== undefined && panelState.drawer.tab === 'run') {
        body.append(renderResult());
      } else if (panelState.drawer.tab === 'log') {
        body.append(renderLog());
      } else if (panelState.drawer.tab === 'error') {
        body.append(renderErrors());
      } else {
        body.append(renderRun());
      }
    }
    drawer.replaceChildren(head, body);
  }

  function renderRun(): HTMLElement {
    const currentTab = activeTab();
    const wrap = el('div', 'dsh-invest-pine-runview');
    const form = el('div', 'dsh-invest-pine-form');
    form.append(renderRange(currentTab));
    const formHead = el('div', 'dsh-invest-pine-form-head');
    formHead.append(el('span', 't', copy('输入参数', 'Inputs')));
    formHead.append(el('span', 'n', copy(`${schema.length} 项`, `${schema.length} ${schema.length === 1 ? 'field' : 'fields'}`)));
    form.append(formHead);
    if (schema.length === 0) {
      form.append(el('div', 'dsh-invest-pine-empty', runPhase === 'preparing'
        ? copy('正在读取输入参数…', 'Reading inputs…')
        : copy('这段脚本没有输入参数', 'This script has no inputs')));
    } else {
      const tab = currentTab;
      const values = tab?.inputs ?? {};
      const visible = schema.filter((field) => inputVisible(field, values));
      const groups = new Map<string, PineInputField[]>();
      for (const field of visible) {
        const key = field.group ?? '';
        const list = groups.get(key) ?? [];
        list.push(field);
        groups.set(key, list);
      }
      for (const [group, fields] of groups) {
        const section = el('div', 'dsh-invest-pine-group');
        if (group !== '') section.append(el('div', 'dsh-invest-pine-group-title', group));
        const rows: PineInputField[][] = [];
        for (const field of fields) {
          const last = rows.at(-1);
          if (field.inline !== undefined && last?.[0]?.inline === field.inline) last.push(field);
          else rows.push([field]);
        }
        for (const row of rows) {
          if (row.length === 1 && row[0]?.inline === undefined) {
            section.append(renderField(row[0]!, values));
          } else {
            const inline = el('div', 'dsh-invest-pine-inline');
            for (const field of row) inline.append(renderField(field, values, true));
            section.append(inline);
          }
        }
        form.append(section);
      }
    }
    const action = el('div', 'dsh-invest-pine-run-action');
    const button = el('button', 'dsh-invest-pine-runbtn');
    button.type = 'button';
    button.dataset.pp = 'run';
    button.dataset.testid = 'pine-run';
    const state = runButtonState();
    paintRunButton(button, state);
    action.append(button);
    const history = renderHistory();
    wrap.append(form, action, history);
    return wrap;
  }

  function renderRange(tab: PineTab | undefined): HTMLElement {
    const section = el('div', 'dsh-invest-pine-range');
    const head = el('div', 'dsh-invest-pine-range-head');
    head.append(el('span', 't', copy('回测区间', 'Backtest range')));
    const today = dayOf(Date.now());
    const presets: Array<{ id: string; label: string; days?: number }> = [
      { id: '1m', label: copy('1 月', '1M'), days: 30 },
      { id: '3m', label: copy('3 月', '3M'), days: 90 },
      { id: '6m', label: copy('6 月', '6M'), days: 180 },
      { id: '1y', label: copy('1 年', '1Y'), days: 365 },
      { id: 'all', label: copy('全部', 'All') },
    ];
    const chips = el('div', 'dsh-invest-pine-range-presets');
    const current = rangeOfTab(tab);
    for (const preset of presets) {
      const button = el('button', preset.days === undefined ? 'is-active' : '', preset.label);
      button.type = 'button';
      if (preset.days !== undefined && tab?.fromDay === dayOf(Date.now() - preset.days * 86_400_000) && tab?.toDay === today) {
        button.classList.add('is-active');
      } else if (preset.days !== undefined) {
        button.classList.remove('is-active');
      }
      if (preset.days === undefined && (tab?.fromDay ?? '') === '' && (tab?.toDay ?? '') === '') {
        button.classList.add('is-active');
      }
      button.addEventListener('click', () => {
        const target = activeTab();
        if (target === undefined) return;
        if (preset.days === undefined) {
          delete target.fromDay;
          delete target.toDay;
        } else {
          target.fromDay = dayOf(Date.now() - preset.days * 86_400_000);
          target.toDay = today;
        }
        target.updatedAt = Date.now();
        renderDrawer();
        scheduleSave();
      });
      chips.append(button);
    }
    const fromInput = el('input', 'dsh-invest-pine-input');
    fromInput.type = 'date';
    fromInput.value = tab?.fromDay ?? '';
    fromInput.title = copy('开始日期', 'Start date');
    fromInput.setAttribute('aria-label', copy('开始日期', 'Start date'));
    fromInput.addEventListener('change', () => {
      const target = activeTab();
      if (target === undefined) return;
      if (fromInput.value === '') delete target.fromDay;
      else target.fromDay = fromInput.value;
      target.updatedAt = Date.now();
      renderDrawer();
      scheduleSave();
    });
    const toInput = el('input', 'dsh-invest-pine-input');
    toInput.type = 'date';
    toInput.value = tab?.toDay ?? '';
    toInput.title = copy('结束日期', 'End date');
    toInput.setAttribute('aria-label', copy('结束日期', 'End date'));
    toInput.addEventListener('change', () => {
      const target = activeTab();
      if (target === undefined) return;
      if (toInput.value === '') delete target.toDay;
      else target.toDay = toInput.value;
      target.updatedAt = Date.now();
      renderDrawer();
      scheduleSave();
    });
    const dates = el('div', 'dsh-invest-pine-range-dates');
    dates.append(fromInput, el('span', 'sep', '–'), toInput);
    section.append(head, chips, dates);
    if (!current.valid) {
      section.append(el('div', 'dsh-invest-pine-range-error', copy('开始日期不能晚于结束日期', 'Start date must be before end date')));
    }
    return section;
  }

  function renderField(field: PineInputField, values: Record<string, unknown>, compact = false): HTMLElement {
    const row = el('div', compact ? 'dsh-invest-pine-field is-inline' : 'dsh-invest-pine-field');
    const label = el('span', 'label', field.title);
    label.title = field.tooltip ?? field.title;
    const control = el('span', 'control');
    const value = inputValue(field, values);
    if (field.type === 'bool') {
      const wrap = el('label', 'dsh-invest-pine-switch');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = value === true;
      input.dataset.ppInput = field.key;
      wrap.append(input, el('span', undefined, value === true ? copy('开', 'On') : copy('关', 'Off')));
      input.addEventListener('change', () => {
        const tab = activeTab();
        if (tab === undefined) return;
        tab.inputs[field.key] = input.checked;
        tab.updatedAt = Date.now();
        renderTabs();
        scheduleSave();
        renderDrawer();
      });
      control.append(wrap);
    } else if (field.type === 'color') {
      const input = el('input', 'dsh-invest-pine-color');
      input.type = 'color';
      input.value = typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '#2962ff';
      input.dataset.ppInput = field.key;
      input.addEventListener('change', () => {
        const tab = activeTab();
        if (tab === undefined) return;
        tab.inputs[field.key] = input.value;
        renderTabs();
        scheduleSave();
      });
      control.append(input);
    } else if (Array.isArray(field.options) && field.options.length > 0) {
      const select = el('select', 'dsh-invest-pine-select');
      select.dataset.ppInput = field.key;
      for (const option of field.options) {
        const node = el('option', undefined, option);
        node.value = option;
        node.selected = option === value;
        select.append(node);
      }
      select.addEventListener('change', () => {
        const tab = activeTab();
        if (tab === undefined) return;
        tab.inputs[field.key] = select.value;
        renderTabs();
        scheduleSave();
      });
      control.append(select);
    } else {
      const input = el('input', 'dsh-invest-pine-input');
      input.dataset.ppInput = field.key;
      input.type = field.type === 'int' || field.type === 'float' || field.type === 'price' ? 'number' : 'text';
      input.value = String(value);
      if (field.min !== undefined) input.min = String(field.min);
      if (field.max !== undefined) input.max = String(field.max);
      if (field.step !== undefined) input.step = String(field.step);
      input.addEventListener('change', () => {
        const tab = activeTab();
        if (tab === undefined) return;
        tab.inputs[field.key] = input.type === 'number' ? Number(input.value) : input.value;
        renderTabs();
        scheduleSave();
      });
      control.append(input);
    }
    row.append(label, control);
    return row;
  }

  function renderHistory(): HTMLElement {
    const section = el('section', 'dsh-invest-pine-history');
    const head = el('div', 'dsh-invest-pine-history-head');
    const tab = activeTab();
    const strategy = /(^|\n)[ \t]*strategy\s*\(/.test(tab?.source ?? '');
    const all = historyScope === 'all';
    const reportRows = (all
      ? reports.filter((report) => report.studyId !== undefined)
      : tab?.studyId === undefined ? [] : reports.filter((report) => report.studyId === tab.studyId))
      .map((report) => ({ kind: 'report' as const, at: report.createdAt ?? 0, report }));
    const indicatorRows = (all
      ? indicatorRuns.filter((run) => run.studyId !== '')
      : tab?.studyId === undefined ? [] : indicatorRuns.filter((run) => run.studyId === tab.studyId))
      .map((run) => ({ kind: 'indicator' as const, at: run.at, run }));
    const rows = [...reportRows, ...indicatorRows].sort((left, right) => right.at - left.at).slice(0, 50);
    head.append(el('span', 't', all ? copy('全部回测', 'All backtests') : strategy ? copy('回测结果', 'Backtests') : copy('运行记录', 'Runs')));
    head.append(el('span', 'n', String(rows.length)));
    const scope = el('div', 'dsh-invest-pine-history-scope');
    for (const [value, zh, en] of [['current', '当前', 'Current'], ['all', '全部', 'All']] as const) {
      const button = el('button', 'dsh-invest-pine-history-scope-btn', copy(zh, en));
      button.type = 'button';
      button.dataset.pp = 'history-scope';
      button.dataset.scope = value;
      button.classList.toggle('is-active', historyScope === value);
      scope.append(button);
    }
    head.append(scope);
    const body = el('div', 'dsh-invest-pine-history-list');
    if (rows.length === 0) {
      body.append(el('div', 'dsh-invest-pine-empty', all || strategy
        ? copy('还没有回测结果', 'No backtests yet')
        : copy('还没有运行记录', 'No runs yet')));
    } else {
      for (const [index, row] of rows.entries()) {
        if (row.kind === 'indicator') {
          const node = el('button', 'dsh-invest-pine-hrow is-indicator');
          node.type = 'button';
          node.dataset.pp = 'open-indicator';
          node.dataset.id = row.run.id;
          node.dataset.testid = 'pine-history-row';
          node.classList.toggle('is-latest', index === 0);
          node.title = row.run.title;
          const date = el('span', 'date');
          date.append(el('span', undefined, dateOf(row.run.at).split(' ')[0] ?? '—'));
          date.append(el('span', undefined, dateOf(row.run.at).split(' ')[1] ?? ''));
          const main = el('span', 'ret', `${row.run.plots.length} 条线`);
          main.style.color = 'var(--dsh-pine-ink-2)';
          const trades = el('span', 'trades', `${row.run.ms}ms`);
          node.append(date, main, trades, el('span', 'go', '›'));
          body.append(node);
          continue;
        }
        const report = row.report;
        const node = el('button', 'dsh-invest-pine-hrow');
        node.type = 'button';
        node.dataset.pp = 'open-result';
        node.dataset.name = report.name;
        node.dataset.testid = 'pine-history-row';
        node.classList.toggle('is-latest', index === 0);
        const study = report.studyId === undefined ? undefined : snapshotStudies.find((item) => item.id === report.studyId);
        node.title = study?.title ?? report.name;
        const date = el('span', 'date');
        date.append(el('span', undefined, dateOf(report.createdAt).split(' ')[0] ?? '—'));
        date.append(el('span', undefined, dateOf(report.createdAt).split(' ')[1] ?? ''));
        const ret = el('span', 'ret', pct(report.metrics['totalReturnPct'] ?? 0));
        if ((report.metrics['totalReturnPct'] ?? 0) < 0) ret.classList.add('down');
        const dd = el('span', 'dd', `-${Math.abs(report.metrics['maxDrawdownPct'] ?? 0).toFixed(2)}%`);
        const trades = el('span', 'trades', `${report.metrics['trades'] ?? 0} 笔`);
        node.append(date, ret, dd, trades, el('span', 'go', '›'));
        body.append(node);
      }
    }
    section.append(head, body);
    return section;
  }

  function renderLog(): HTMLElement {
    const wrap = el('div', 'dsh-invest-pine-scroll');
    const list = el('div', 'dsh-invest-pine-log');
    if (logs.length === 0) {
      list.append(el('div', 'dsh-invest-pine-empty', copy('运行一次后会在这里看到日志', 'Logs appear after a run')));
    } else {
      for (const entry of logs.slice().reverse()) {
        const row = el('div', `dsh-invest-pine-log-row${entry.level === 'error' ? ' is-error' : entry.level === 'warn' ? ' is-warn' : ''}`);
        row.append(el('span', 'time', entry.at), el('span', 'src', entry.source), el('span', 'text', entry.text));
        list.append(row);
      }
    }
    wrap.append(list);
    return wrap;
  }

  function renderErrors(): HTMLElement {
    const wrap = el('div', 'dsh-invest-pine-scroll');
    const list = el('div', 'dsh-invest-pine-diag');
    if (diagnostics.length === 0 && warnings.length === 0 && runError === undefined) {
      list.append(el('div', 'dsh-invest-pine-empty', copy('没有诊断', 'No diagnostics')));
    }
    for (const diagnostic of diagnostics) {
      const row = el('div', 'dsh-invest-pine-diag-row');
      const head = el('div', 'head');
      if (diagnostic.line !== undefined) {
        const jump = el('button', 'line', `行 ${diagnostic.line}`);
        jump.type = 'button';
        jump.dataset.pp = 'jump';
        jump.dataset.line = String(diagnostic.line);
        head.append(jump);
      } else {
        head.append(el('span', 'line', '脚本'));
      }
      head.append(el('span', undefined, diagnostic.message));
      row.append(head);
      list.append(row);
    }
    for (const warning of warnings) {
      const row = el('div', 'dsh-invest-pine-diag-row is-warn');
      const head = el('div', 'head');
      if (warning.line !== undefined) {
        const jump = el('button', 'line', `行 ${warning.line}`);
        jump.type = 'button';
        jump.dataset.pp = 'jump';
        jump.dataset.line = String(warning.line);
        head.append(jump);
      } else {
        head.append(el('span', 'line', '脚本'));
      }
      head.append(el('span', undefined, warning.message));
      row.append(head);
      list.append(row);
    }
    if (runError !== undefined) {
      const row = el('div', 'dsh-invest-pine-diag-row');
      row.append(el('div', 'msg', runError));
      list.append(row);
    }
    wrap.append(list);
    return wrap;
  }

  function renderResult(): HTMLElement {
    const wrap = el('div', 'dsh-invest-pine-result');
    wrap.dataset.testid = 'pine-result';
    const top = el('div', 'dsh-invest-pine-result-top');
    const back = el('button', 'dsh-invest-pine-back');
    back.type = 'button';
    back.dataset.pp = 'back';
    back.innerHTML = `${ICON.back}<span>${copy('返回', 'Back')}</span>`;
    const tab = activeTab();
    if (indicatorResult !== undefined) {
      top.append(back, el('span', 'dsh-invest-pine-result-title', indicatorResult.title));
      top.append(el('span', 'dsh-invest-pine-result-meta', copy(`${indicatorResult.plots.length} 条线 · ${indicatorResult.bars} 根`, `${indicatorResult.plots.length} plots · ${indicatorResult.bars} bars`)));
      const tabs = el('div', 'dsh-invest-pine-result-tabs');
      const selected = resultTab === 'settings' ? 'settings' : 'overview';
      for (const [id, zh, en] of [
        ['overview', '概览', 'Overview'],
        ['settings', '设置', 'Settings'],
      ] as const) {
        const button = el('button', 'dsh-invest-pine-rtab', copy(zh, en));
        button.type = 'button';
        button.dataset.pp = 'result-tab';
        button.dataset.tab = id;
        button.classList.toggle('is-active', selected === id);
        tabs.append(button);
      }
      const scroll = el('div', 'dsh-invest-pine-result-scroll');
      scroll.append(selected === 'settings' ? indicatorSettings() : indicatorOverview());
      wrap.append(top, tabs, scroll);
      return wrap;
    }
    const report = reports.find((item) => item.name === resultRunId);
    const reportStudy = report?.studyId === undefined
      ? undefined
      : snapshotStudies.find((item) => item.id === report.studyId);
    const title = reportStudy?.title ?? tab?.title ?? report?.name ?? copy('回测结果', 'Backtest');
    top.append(back, el('span', 'dsh-invest-pine-result-title', title));
    if (resultDetail !== undefined) {
      top.append(el('span', 'dsh-invest-pine-result-meta', `${resultDetail.mode} · ${resultDetail.trades.length} 笔`));
    }
    const tabs = el('div', 'dsh-invest-pine-result-tabs');
    for (const [id, zh, en] of [
      ['overview', '概览', 'Overview'],
      ['performance', '表现', 'Performance'],
      ['trades', '成交', 'Trades'],
      ['settings', '设置', 'Settings'],
    ] as const) {
      const button = el('button', 'dsh-invest-pine-rtab', copy(zh, en));
      button.type = 'button';
      button.dataset.pp = 'result-tab';
      button.dataset.tab = id;
      button.classList.toggle('is-active', resultTab === id);
      tabs.append(button);
    }
    const scroll = el('div', 'dsh-invest-pine-result-scroll');
    if (resultLoading) {
      scroll.append(el('div', 'dsh-invest-pine-loading', copy('正在读取明细…', 'Loading details…')));
    } else if (resultError !== undefined) {
      scroll.append(el('div', 'dsh-invest-pine-error-text', resultError));
    } else if (resultDetail !== undefined) {
      if (resultTab === 'overview') scroll.append(resultOverview(resultDetail));
      else if (resultTab === 'performance') scroll.append(resultPerformance(resultDetail));
      else if (resultTab === 'trades') scroll.append(resultTrades(resultDetail));
      else scroll.append(resultSettings(resultDetail));
    }
    wrap.append(top, tabs, scroll);
    return wrap;
  }

  function indicatorStatsHtml(): HTMLElement {
    const run = indicatorResult;
    if (run === undefined) return el('div');
    const grid = el('div', 'dsh-invest-pine-stats is-four');
    const items: Array<[string, string]> = [
      [copy('输出线', 'Plots'), String(run.plots.length)],
      [copy('标记', 'Markers'), String(run.markers)],
      [copy('K 线', 'Bars'), String(run.bars)],
      [copy('耗时', 'Elapsed'), `${run.ms} ms`],
    ];
    for (const [key, value] of items) {
      const cell = el('div', 'dsh-invest-pine-stat');
      cell.append(el('div', 'k', key));
      cell.append(el('div', 'v', value));
      grid.append(cell);
    }
    return grid;
  }

  function indicatorOverview(): HTMLElement {
    const run = indicatorResult;
    const wrap = el('div');
    if (run === undefined) return wrap;
    wrap.append(indicatorStatsHtml());
    const card = el('div', 'dsh-invest-pine-card');
    const head = el('div', 'dsh-invest-pine-card-head');
    head.append(el('span', 't', copy('输出线', 'Output plots')));
    head.append(el('span', 's', copy(`${run.bars} 根`, `${run.bars} bars`)));
    const legend = el('div', 'dsh-invest-pine-settings');
    for (const plot of run.plots) {
      const row = el('div', 'row');
      const key = el('span', 'k');
      const dot = el('span');
      dot.style.display = 'inline-block';
      dot.style.width = '7px';
      dot.style.height = '7px';
      dot.style.borderRadius = '50%';
      dot.style.marginRight = '5px';
      dot.style.background = plot.color ?? 'var(--dsh-pine-accent)';
      key.append(dot, document.createTextNode(plot.title));
      row.append(key, el('span', 'v', copy(`${plot.values.filter((value) => value !== null).length} 点`, `${plot.values.filter((value) => value !== null).length} pts`)));
      legend.append(row);
    }
    card.append(head, legend);
    wrap.append(card);
    if (run.warnings.length > 0) {
      const warn = el('div', 'dsh-invest-pine-card');
      const warnHead = el('div', 'dsh-invest-pine-card-head');
      warnHead.append(el('span', 't', copy('告警', 'Warnings')));
      warnHead.append(el('span', 's', String(run.warnings.length)));
      const list = el('div', 'dsh-invest-pine-settings');
      for (const warning of run.warnings) {
        const row = el('div', 'row');
        row.append(el('span', 'k', warning.line === undefined ? 'script' : `line ${warning.line}`), el('span', 'v', warning.message));
        list.append(row);
      }
      warn.append(warnHead, list);
      wrap.append(warn);
    }
    wrap.append(el('div', 'dsh-invest-pine-loading', copy('指标脚本没有回测账本；运行摘要保留在运行记录里。', 'Indicator scripts have no backtest ledger; the run summary stays in Runs.')));
    return wrap;
  }

  function indicatorSettings(): HTMLElement {
    const run = indicatorResult;
    const wrap = el('div');
    if (run === undefined) return wrap;
    const card = el('div', 'dsh-invest-pine-card');
    const head = el('div', 'dsh-invest-pine-card-head');
    head.append(el('span', 't', copy('运行设置', 'Run settings')));
    const body = el('div', 'dsh-invest-pine-settings');
    for (const [key, value] of [
      [copy('脚本', 'Script'), run.title],
      [copy('周期', 'Timeframe'), run.timeframe],
      [copy('K 线', 'Bars'), String(run.bars)],
      [copy('耗时', 'Elapsed'), `${run.ms} ms`],
    ] as Array<[string, string]>) {
      const row = el('div', 'row');
      row.append(el('span', 'k', key), el('span', 'v', value));
      body.append(row);
    }
    card.append(head, body);
    wrap.append(card);
    const inputCard = el('div', 'dsh-invest-pine-card');
    const inputHead = el('div', 'dsh-invest-pine-card-head');
    inputHead.append(el('span', 't', copy('输入快照', 'Input snapshot')));
    const inputBody = el('div', 'dsh-invest-pine-settings');
    for (const [key, value] of Object.entries(run.inputs)) {
      const row = el('div', 'row');
      row.append(el('span', 'k', key), el('span', 'v', String(value)));
      inputBody.append(row);
    }
    inputCard.append(inputHead, inputBody);
    wrap.append(inputCard);
    return wrap;
  }

  function statsHtml(detail: PineRunDetail): HTMLElement {
    const stats = statsOf(detail);
    const grid = el('div', 'dsh-invest-pine-stats');
    const sortino = detail.metrics['sortino'];
    const items: Array<[string, string, string]> = [
      [copy('净收益', 'Net profit'), money(stats.netProfit), stats.netProfit >= 0 ? 'up' : 'down'],
      [copy('收益率', 'Return'), pct(stats.returnPct), stats.returnPct >= 0 ? 'up' : 'down'],
      [copy('最大回撤', 'Max DD'), `${stats.maxDrawdownPct.toFixed(2)}%`, 'down'],
      [copy('夏普', 'Sharpe'), stats.sharpe.toFixed(2), ''],
      [copy('索提诺', 'Sortino'), typeof sortino === 'number' && Number.isFinite(sortino) ? sortino.toFixed(2) : '—', ''],
      [copy('盈亏比', 'Profit factor'), Number.isFinite(stats.profitFactor) ? stats.profitFactor.toFixed(2) : '∞', ''],
      [copy('胜率', 'Win rate'), `${stats.winRate.toFixed(1)}%`, ''],
      [copy('交易', 'Trades'), String(stats.trades), ''],
    ];
    for (const [key, value, cls] of items) {
      const cell = el('div', 'dsh-invest-pine-stat');
      cell.append(el('div', 'k', key));
      const v = el('div', `v ${cls}`.trim(), value);
      cell.append(v);
      grid.append(cell);
    }
    return grid;
  }

  function chartOf(series: readonly { time: number; value: number }[], height: number, mode: 'line' | 'area' | 'dd' = 'line'): string {
    if (series.length < 2) return '<div class="dsh-invest-pine-empty">—</div>';
    const width = 300;
    const min = Math.min(...series.map((point) => point.value));
    const max = Math.max(...series.map((point) => point.value));
    const span = max - min || 1;
    const x = (index: number): number => (index / (series.length - 1)) * width;
    const y = (value: number): number => height - 4 - ((value - min) / span) * (height - 8);
    const points = series.map((point, index) => `${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(' ');
    const area = `0,${height} ${points} ${width},${height}`;
    const zeroY = mode === 'dd' ? y(0) : height;
    const cls = mode === 'dd' ? 'dsh-invest-pine-chart dd' : 'dsh-invest-pine-chart';
    return `<svg class="${cls}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
      ${mode === 'area' ? `<polygon points="${area}" fill="var(--dsh-pine-accent)" opacity=".12"/>` : ''}
      ${mode === 'dd' ? `<polygon points="0,${zeroY} ${points} ${width},${zeroY}" fill="var(--dsh-pine-down)" opacity=".14"/>` : ''}
      <polyline points="${points}" fill="none" stroke="${mode === 'dd' ? 'var(--dsh-pine-down)' : 'var(--dsh-pine-accent)'}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
    </svg>`;
  }

  function resultOverview(detail: PineRunDetail): HTMLElement {
    const wrap = el('div', 'dsh-invest-pine-result-overview');
    wrap.append(statsHtml(detail));
    const equity = el('div', 'dsh-invest-pine-card');
    const equityHead = el('div', 'dsh-invest-pine-card-head');
    equityHead.append(el('span', 't', copy('净值曲线', 'Equity')));
    equityHead.append(el('span', 's', money(detail.equity.at(-1)?.value ?? 0)));
    equity.innerHTML = chartOf(detail.equity, 112, 'area');
    equity.prepend(equityHead);
    wrap.append(equity);
    const dd = el('div', 'dsh-invest-pine-card');
    const ddHead = el('div', 'dsh-invest-pine-card-head');
    ddHead.append(el('span', 't', copy('回撤', 'Drawdown')));
    ddHead.append(el('span', 's', `${statsOf(detail).maxDrawdownPct.toFixed(2)}%`));
    dd.innerHTML = chartOf(drawdownSeries(detail), 72, 'dd');
    dd.prepend(ddHead);
    wrap.append(dd);
    const months = monthlyReturns(detail);
    if (months.length > 0) {
      const card = el('div', 'dsh-invest-pine-card');
      const head = el('div', 'dsh-invest-pine-card-head');
      head.append(el('span', 't', copy('月度收益', 'Monthly')));
      head.append(el('span', 's', String(months.length)));
      const heat = el('div', 'dsh-invest-pine-heatmap');
      const maxAbs = Math.max(...months.map((month) => Math.abs(month.value)), 1);
      for (const month of months) {
        const cell = el('div', 'dsh-invest-pine-heat');
        const intensity = Math.min(1, Math.abs(month.value) / maxAbs);
        cell.style.background = month.value >= 0
          ? `color-mix(in srgb, var(--dsh-pine-up) ${Math.round(intensity * 20)}%, var(--dsh-pine-bg))`
          : `color-mix(in srgb, var(--dsh-pine-down) ${Math.round(intensity * 20)}%, var(--dsh-pine-bg))`;
        cell.append(el('span', 'm', month.label.slice(5)));
        cell.append(document.createTextNode(pct(month.value)));
        heat.append(cell);
      }
      card.append(head, heat);
      wrap.append(card);
    }
    const ls = longShortOf(detail);
    const lsCard = el('div', 'dsh-invest-pine-card');
    const lsHead = el('div', 'dsh-invest-pine-card-head');
    lsHead.append(el('span', 't', copy('多空分析', 'Long / short')));
    lsHead.append(el('span', 's', `${ls.long} / ${ls.short}`));
    const lsBody = el('div', 'dsh-invest-pine-settings');
    const longRow = el('div', 'row');
    longRow.append(el('span', 'k', copy('多', 'Long')), el('span', 'v', `${ls.long} 笔 · ${ls.long === 0 ? 0 : ((ls.longWins / ls.long) * 100).toFixed(0)}%`));
    const shortRow = el('div', 'row');
    shortRow.append(el('span', 'k', copy('空', 'Short')), el('span', 'v', `${ls.short} 笔 · ${ls.short === 0 ? 0 : ((ls.shortWins / ls.short) * 100).toFixed(0)}%`));
    lsBody.append(longRow, shortRow);
    lsCard.append(lsHead, lsBody);
    wrap.append(lsCard);
    const buckets = pnlBuckets(detail);
    if (buckets.length > 0) {
      const card = el('div', 'dsh-invest-pine-card');
      const head = el('div', 'dsh-invest-pine-card-head');
      head.append(el('span', 't', copy('单笔盈亏分布', 'P&L distribution')));
      head.append(el('span', 's', `${detail.trades.length} 笔`));
      const bars = el('div', 'dsh-invest-pine-bars');
      const max = Math.max(...buckets.map((bucket) => bucket.count), 1);
      for (const bucket of buckets) {
        const bar = el('div', 'dsh-invest-pine-bar');
        const fill = el('div', 'bar');
        fill.style.height = `${Math.max(3, (bucket.count / max) * 38)}px`;
        fill.style.background = bucket.label.includes('亏') ? 'var(--dsh-pine-down)' : 'var(--dsh-pine-up)';
        bar.append(el('span', 'n', String(bucket.count)), fill, el('span', 'l', bucket.label));
        bars.append(bar);
      }
      card.append(head, bars);
      wrap.append(card);
    }
    const bw = bestWorstOf(detail);
    if (bw.best.length > 0) {
      const card = el('div', 'dsh-invest-pine-card');
      const head = el('div', 'dsh-invest-pine-card-head');
      head.append(el('span', 't', copy('最佳 / 最差交易', 'Best / worst')));
      const list = el('div', 'dsh-invest-pine-settings');
      for (const row of [...bw.best, ...bw.worst]) {
        const item = el('div', 'row');
        item.append(el('span', 'k', `${row.side === 'long' ? '多' : '空'} ${dateOf(row.entryTime).slice(0, 5)}`));
        const value = el('span', `v ${row.pnl >= 0 ? 'up' : 'down'}`, money(row.pnl));
        item.append(value);
        list.append(item);
      }
      card.append(head, list);
      wrap.append(card);
    }
    return wrap;
  }

  function resultPerformance(detail: PineRunDetail): HTMLElement {
    const wrap = el('div');
    wrap.append(statsHtml(detail));
    const equity = el('div', 'dsh-invest-pine-card');
    const head = el('div', 'dsh-invest-pine-card-head');
    head.append(el('span', 't', copy('净值曲线', 'Equity')));
    head.append(el('span', 's', money(detail.equity.at(-1)?.value ?? 0)));
    equity.innerHTML = chartOf(detail.equity, 170, 'area');
    equity.prepend(head);
    wrap.append(equity);
    const dd = el('div', 'dsh-invest-pine-card');
    const ddHead = el('div', 'dsh-invest-pine-card-head');
    ddHead.append(el('span', 't', copy('回撤', 'Drawdown')));
    dd.innerHTML = chartOf(drawdownSeries(detail), 72, 'dd');
    dd.prepend(ddHead);
    wrap.append(dd);
    const months = monthlyReturns(detail);
    if (months.length > 0) {
      const card = el('div', 'dsh-invest-pine-card');
      const mHead = el('div', 'dsh-invest-pine-card-head');
      mHead.append(el('span', 't', copy('月度收益明细', 'Monthly detail')));
      const table = el('table', 'dsh-invest-pine-trade');
      const thead = el('thead');
      const tr = el('tr');
      for (const label of [copy('月份', 'Month'), copy('收益', 'Return')]) tr.append(el('th', undefined, label));
      thead.append(tr);
      const tbody = el('tbody');
      for (const month of months) {
        const row = el('tr');
        row.append(el('td', undefined, month.label), el('td', month.value >= 0 ? 'up' : 'down', pct(month.value)));
        tbody.append(row);
      }
      table.append(thead, tbody);
      card.append(mHead, table);
      wrap.append(card);
    }
    return wrap;
  }

  function tradeTable(rows: readonly PineTradeRow[]): HTMLElement {
    const wrap = el('div');
    wrap.style.overflowX = 'auto';
    const table = el('table', 'dsh-invest-pine-trade');
    const thead = el('thead');
    const header = el('tr');
    for (const label of ['#', copy('方向', 'Side'), copy('进场', 'Entry'), copy('出场', 'Exit'), copy('数量', 'Qty'), copy('盈亏', 'P&L'), copy('持仓', 'Hold')]) {
      header.append(el('th', undefined, label));
    }
    thead.append(header);
    const tbody = el('tbody');
    for (const row of rows) {
      const tr = el('tr');
      tr.append(el('td', undefined, String(row.index)));
      tr.append(el('td', undefined, row.side === 'long' ? copy('多', 'Long') : copy('空', 'Short')));
      tr.append(el('td', undefined, dateOf(row.entryTime).slice(0, 10)));
      tr.append(el('td', undefined, dateOf(row.exitTime).slice(0, 10)));
      tr.append(el('td', undefined, String(row.qty)));
      tr.append(el('td', row.pnl >= 0 ? 'up' : 'down', money(row.pnl)));
      tr.append(el('td', undefined, `${row.holdingDays.toFixed(1)}d`));
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    return wrap;
  }

  function resultTrades(detail: PineRunDetail): HTMLElement {
    const wrap = el('div');
    const card = el('div', 'dsh-invest-pine-card');
    const head = el('div', 'dsh-invest-pine-card-head');
    head.append(el('span', 't', copy('成交明细', 'Trades')));
    head.append(el('span', 's', String(detail.trades.length)));
    card.append(head, tradeTable(tradeRows(detail)));
    wrap.append(card);
    return wrap;
  }

  function resultSettings(detail: PineRunDetail): HTMLElement {
    const wrap = el('div');
    const card = el('div', 'dsh-invest-pine-card');
    const head = el('div', 'dsh-invest-pine-card-head');
    head.append(el('span', 't', copy('运行设置', 'Run settings')));
    const body = el('div', 'dsh-invest-pine-settings');
    const rows: Array<[string, string]> = [
      [copy('脚本', 'Script'), activeTab()?.title ?? '—'],
      [copy('模式', 'Mode'), detail.mode],
      [copy('初始资金', 'Initial cash'), money(detail.initialCash)],
      [copy('区间', 'Range'), `${dateOf(detail.from)} — ${dateOf(detail.to)}`],
      [copy('成交', 'Trades'), String(detail.trades.length)],
      [copy('引擎', 'Engine'), 'pinets 0.13'],
      [copy('平均持仓', 'Avg hold'), `${statsOf(detail).avgHoldingDays.toFixed(1)} d`],
    ];
    for (const [key, value] of rows) {
      const row = el('div', 'row');
      row.append(el('span', 'k', key), el('span', 'v', value));
      body.append(row);
    }
    card.append(head, body);
    wrap.append(card);
    if (detail.inputs !== undefined) {
      const inputCard = el('div', 'dsh-invest-pine-card');
      const inputHead = el('div', 'dsh-invest-pine-card-head');
      inputHead.append(el('span', 't', copy('输入快照', 'Input snapshot')));
      const inputBody = el('div', 'dsh-invest-pine-settings');
      for (const [key, value] of Object.entries(detail.inputs)) {
        const row = el('div', 'row');
        row.append(el('span', 'k', key), el('span', 'v', String(value)));
        inputBody.append(row);
      }
      inputCard.append(inputHead, inputBody);
      wrap.append(inputCard);
    }
    return wrap;
  }

  function appendLog(level: LogEntry['level'], source: string, text: string): void {
    logs.push({ at: nowLabel(), level, source, text });
    if (logs.length > 200) logs.shift();
  }

  async function run(): Promise<void> {
    const tab = activeTab();
    if (tab === undefined || runPhase === 'running' || runPhase === 'applying' || runPhase === 'committing' || runPhase === 'preparing') return;
    const source = tab.source.trim();
    if (source === '') return;
    if (!rangeOfTab(tab).valid) return;
    panelState.drawer.open = true;
    panelState.drawer.tab = 'run';
    renderDrawer();
    if (diagnostics.length > 0) {
      panelState.drawer.tab = 'error';
      panelState.drawer.open = true;
      renderDrawer();
      return;
    }
    if (schema.length === 0) {
      await prepareActive();
    }
    if (diagnostics.length > 0) {
      runPhase = 'error';
      runError = diagnostics[0]?.message;
      panelState.drawer.tab = 'error';
      panelState.drawer.open = true;
      renderAll();
      return;
    }
    const studyId = tab.studyId ?? `s_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4).toString(36)}`;
    runError = undefined;
    resultRunId = undefined;
    resultDetail = undefined;
    panelState.drawer.tab = 'run';
    panelState.drawer.open = true;
    runPhase = 'running';
    runStarted = performance.now();
    runElapsed = 0;
    appendLog('info', copy('引擎', 'Engine'), copy('开始运行', 'Run started'));
    renderAll();
    runTimer = setInterval(() => {
      runElapsed = (performance.now() - runStarted) / 1000;
      renderStatus();
    }, 120);
    try {
      const isStrategy = /(^|\n)[ \t]*strategy\s*\(/.test(source);
      if (!isStrategy) {
        const analysis = await host.runIndicator(source, tab.inputs);
        warnings = analysis.warnings.map((warning) => ({
          message: warning.message,
          ...(warning.line === undefined ? {} : { line: warning.line }),
        }));
        for (const warning of analysis.warnings) appendLog('warn', copy('脚本', 'Script'), warning.message);
        runPhase = 'applying';
        renderStatus();
        await host.applyStudy({
          id: studyId,
          language: 'pine',
          visible: true,
          title: tab.title ?? declaredName(source) ?? 'Pine',
          source,
          inputs: tab.inputs,
        });
        tab.studyId = studyId;
        tab.updatedAt = Date.now();
        indicatorRuns.unshift({
          ...analysis,
          studyId,
          title: tab.title ?? declaredName(source) ?? 'Pine',
        });
        if (indicatorRuns.length > 50) indicatorRuns.length = 50;
        const applied = await host.snapshot();
        snapshotStudies = applied.studies;
        runPhase = 'done';
        lastRunSource = source;
        appendLog('info', copy('引擎', 'Engine'), copy('指标已应用到图表', 'Indicator applied to chart'));
        scheduleSave();
        renderAll();
        return;
      }
      const range = rangeOfTab(tab);
      const result = await host.stageRun({
        study: studyId,
        source,
        inputs: tab.inputs,
        ...(range.from === undefined ? {} : { from: range.from }),
        ...(range.to === undefined ? {} : { to: range.to }),
      });
      if (result.warnings !== undefined) {
        warnings = result.warnings.map((warning) => ({
          message: warning.message,
          ...(warning.line === undefined ? {} : { line: warning.line }),
        }));
        for (const warning of result.warnings) appendLog('warn', copy('脚本', 'Script'), warning.message);
      }
      runPhase = 'applying';
      renderStatus();
      await host.applyStudy({
        id: studyId,
        language: 'pine',
        visible: true,
        title: tab.title ?? declaredName(source) ?? 'Pine',
        source,
        inputs: tab.inputs,
      });
      tab.studyId = studyId;
      tab.updatedAt = Date.now();
      const applied = await host.snapshot();
      snapshotStudies = applied.studies;
      scheduleSave();
      runPhase = 'committing';
      renderStatus();
      await host.commitRun(result.name);
      tab.studyId = studyId;
      tab.updatedAt = Date.now();
      const fresh = await host.snapshot();
      snapshotStudies = fresh.studies;
      reports = [...fresh.reports];
      runPhase = 'done';
      lastRunSource = source;
      appendLog('info', copy('引擎', 'Engine'), copy(`完成 · ${result.metrics['trades'] ?? 0} 笔成交`, `Done · ${result.metrics['trades'] ?? 0} trades`));
      scheduleSave();
      renderAll();
    } catch (error) {
      runPhase = 'error';
      runError = error instanceof Error ? error.message : String(error);
      appendLog('error', copy('引擎', 'Engine'), runError);
      panelState.drawer.tab = 'error';
      panelState.drawer.open = true;
      renderAll();
    } finally {
      if (runTimer !== undefined) clearInterval(runTimer);
      runTimer = undefined;
      runElapsed = (performance.now() - runStarted) / 1000;
      renderAll();
    }
  }

  function expandForResult(): void {
    if (!resultExpanded) {
      runDrawerHeight = panelState.drawer.height;
      resultExpanded = true;
    }
    panelState.drawer.height = maxDrawerHeight();
  }

  function collapseFromResult(): void {
    if (!resultExpanded) return;
    resultExpanded = false;
    panelState.drawer.height = Math.min(runDrawerHeight, maxDrawerHeight());
  }

  async function openResult(name: string): Promise<void> {
    expandForResult();
    resultRunId = name;
    indicatorResult = undefined;
    resultTab = 'overview';
    resultDetail = undefined;
    resultError = undefined;
    resultLoading = true;
    panelState.drawer.tab = 'run';
    panelState.drawer.open = true;
    renderDrawer();
    try {
      resultDetail = await host.readRun(name);
    } catch (error) {
      resultError = error instanceof Error ? error.message : String(error);
    } finally {
      resultLoading = false;
      renderDrawer();
    }
  }

  function openIndicatorResult(id: string): void {
    const run = indicatorRuns.find((item) => item.id === id);
    if (run === undefined) return;
    expandForResult();
    indicatorResult = run;
    resultRunId = run.id;
    resultTab = 'overview';
    resultDetail = undefined;
    resultError = undefined;
    resultLoading = false;
    panelState.drawer.tab = 'run';
    panelState.drawer.open = true;
    renderDrawer();
  }

  function backToRun(): void {
    collapseFromResult();
    resultRunId = undefined;
    indicatorResult = undefined;
    resultDetail = undefined;
    resultError = undefined;
    renderDrawer();
  }

  function selectTab(id: string): void {
    if (id === activeId) return;
    const next = tabs.find((tab) => tab.id === id);
    if (next === undefined) return;
    activeId = id;
    collapseFromResult();
    resultRunId = undefined;
    indicatorResult = undefined;
    resultDetail = undefined;
    runError = undefined;
    schema = [];
    diagnostics = [];
    loadSource(next);
    renderTabs();
    renderDrawer();
    schedulePrepare(0);
    scheduleSave();
  }

  function newTab(): void {
    const tab: PineTab = {
      id: `draft_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4).toString(36)}`,
      source: DEFAULT_PINE,
      inputs: {},
      updatedAt: Date.now(),
    };
    tabs = [...tabs, tab];
    activeId = tab.id;
    loadSource(tab);
    renderAll();
    schedulePrepare(0);
    scheduleSave();
    editor.focus();
  }

  function setCloseNotice(message: string): void {
    closeNotice = message;
    renderStatus();
    if (closeNoticeTimer !== undefined) clearTimeout(closeNoticeTimer);
    closeNoticeTimer = setTimeout(() => {
      closeNoticeTimer = undefined;
      closeNotice = undefined;
      renderStatus();
    }, 2200);
  }

  function cancelCloseConfirm(): void {
    pendingCloseId = undefined;
    root.querySelector('.dsh-invest-pine-confirm')?.remove();
  }

  function renderCloseConfirm(): void {
    root.querySelector('.dsh-invest-pine-confirm')?.remove();
    if (pendingCloseId === undefined) return;
    const tab = tabs.find((item) => item.id === pendingCloseId);
    if (tab === undefined) {
      pendingCloseId = undefined;
      return;
    }
    const name = declaredName(tab.source) ?? tab.title ?? copy('未命名脚本', 'Untitled script');
    const overlay = el('div', 'dsh-invest-pine-confirm');
    overlay.dataset.testid = 'pine-close-confirm';
    const card = el('div', 'dsh-invest-pine-confirm-card');
    card.append(el('h3', 'dsh-invest-pine-confirm-title', copy('关闭脚本标签？', 'Close script tab?')));
    card.append(el('p', 'dsh-invest-pine-confirm-text', copy(
      `“${name}”有未保存的修改，关闭后不会保留。`,
      `"${name}" has unsaved changes that will be lost.`,
    )));
    const actions = el('div', 'dsh-invest-pine-confirm-actions');
    const cancel = el('button', 'dsh-invest-pine-confirm-btn', copy('取消', 'Cancel'));
    cancel.type = 'button';
    cancel.dataset.pp = 'close-cancel';
    cancel.dataset.testid = 'pine-close-cancel';
    const confirm = el('button', 'dsh-invest-pine-confirm-btn is-danger', copy('关闭标签', 'Close tab'));
    confirm.type = 'button';
    confirm.dataset.pp = 'close-confirm';
    confirm.dataset.testid = 'pine-close-confirm-ok';
    actions.append(cancel, confirm);
    card.append(actions);
    overlay.append(card);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) cancelCloseConfirm();
    });
    root.append(overlay);
    requestAnimationFrame(() => cancel.focus());
  }

  function requestClose(id: string): void {
    const tab = tabs.find((item) => item.id === id);
    if (tab === undefined) return;
    const activeRun = runPhase === 'preparing' || runPhase === 'running'
      || runPhase === 'applying' || runPhase === 'committing';
    if (activeId === id && activeRun) {
      setCloseNotice(copy('运行中，暂时不能关闭', 'Cannot close while running'));
      return;
    }
    const dirty = tab.studyId !== undefined
      ? isDirty(tab)
      : tab.source.trim() !== DEFAULT_PINE.trim() || Object.keys(tab.inputs).length > 0;
    if (dirty) {
      pendingCloseId = id;
      renderCloseConfirm();
      return;
    }
    closeTabNow(id);
  }

  function closeTabNow(id: string): void {
    const index = tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const closingActive = activeId === id;
    tabs = tabs.filter((item) => item.id !== id);
    if (closingActive) {
      resultRunId = undefined;
      indicatorResult = undefined;
      resultDetail = undefined;
      resultError = undefined;
      resultTab = 'overview';
      runError = undefined;
      schema = [];
      diagnostics = [];
      warnings = [];
    }
    if (tabs.length === 0) {
      const fresh: PineTab = { id: `draft_${Date.now().toString(36)}`, source: DEFAULT_PINE, inputs: {}, updatedAt: Date.now() };
      tabs = [fresh];
      activeId = fresh.id;
      loadSource(fresh);
    } else if (closingActive) {
      activeId = tabs[Math.min(index, tabs.length - 1)]!.id;
      loadSource(tabs.find((item) => item.id === activeId)!);
    }
    renderAll();
    schedulePrepare(0);
    scheduleSave();
  }

  function savePanelLater(): void {
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { void savePanel(); }, 500);
  }

  async function savePanel(): Promise<void> {
    if (disposed) return;
    const state: PinePanelState = {
      tabs: tabs.map((tab) => ({ ...tab, inputs: { ...tab.inputs } })),
      ...(activeId === '' ? {} : { activeId }),
      drawer: {
        ...panelState.drawer,
        height: resultExpanded ? runDrawerHeight : panelState.drawer.height,
      },
      ...(panelState.panelHeight === undefined ? {} : { panelHeight: panelState.panelHeight }),
    };
    try {
      await host.savePanel(state);
    } catch {
      // 面板状态只是界面偏好;保存失败不阻塞编辑。
    }
  }

  function scheduleSave(): void {
    savePanelLater();
  }

  function saveThemeHeight(): void {
    root.style.setProperty('--dsh-pine-drawer-h', `${panelState.drawer.height}px`);
  }

  function syncPanelHandle(): void {
    if (panelElement === null || disposed) return;
    const bottomDocked = !panelElement.hasAttribute('data-maximized')
      && getComputedStyle(panelElement).position === 'absolute';
    if (bottomDocked) {
      if (!panelHandle.isConnected) panelElement.append(panelHandle);
    } else {
      panelHandle.remove();
      panelElement.style.height = '';
      panelElement.style.maxHeight = '';
    }
  }

  function panelHeightLimit(): number {
    const parent = panelElement?.parentElement;
    const available = parent?.clientHeight ?? 0;
    return available > 240 ? Math.max(190, available - 120) : 0;
  }

  function applyPanelHeight(height: number | undefined): void {
    if (panelElement === null || height === undefined || !Number.isFinite(height)) return;
    if (panelElement.hasAttribute('data-maximized') || getComputedStyle(panelElement).position !== 'absolute') return;
    const limit = panelHeightLimit();
    if (limit === 0) return;
    const next = Math.max(190, Math.min(limit, height));
    panelElement.style.height = `${next}px`;
    panelElement.style.maxHeight = '100%';
  }

  function maxDrawerHeight(): number {
    const panelHeight = body.clientHeight > 0 ? body.clientHeight - 16 : root.clientHeight;
    // 抽屉可以一直顶到编辑区顶部：编辑区让位，只保留状态行与拖拽条。
    const available = panelHeight - 25 - 7;
    return Math.max(160, available);
  }

  function fitDrawer(): void {
    const next = Math.min(panelState.drawer.height, maxDrawerHeight());
    if (next !== panelState.drawer.height) {
      panelState.drawer.height = next;
      saveThemeHeight();
    }
  }

  function syncFromSnapshot(snapshot: Awaited<ReturnType<PinePanelHost['snapshot']>>, initial = false): void {
    snapshotStudies = snapshot.studies;
    const stored = snapshot.panel.tabs;
    const next: PineTab[] = stored.map((tab) => ({ ...tab, inputs: { ...tab.inputs } }));
    const referenced = new Set(next.map((tab) => tab.studyId).filter((id): id is string => id !== undefined));
    for (const study of snapshot.studies) {
      if (typeof study.source !== 'string' || study.source === '') continue;
      if (referenced.has(study.id)) continue;
      next.push({
        id: `study_${study.id}`,
        studyId: study.id,
        source: study.source,
        inputs: cloneInputs(study.inputs),
        title: study.title,
        updatedAt: Date.now(),
      });
    }
    for (const tab of next) {
      if (tab.studyId !== undefined && !snapshot.studies.some((study) => study.id === tab.studyId)) {
        delete tab.studyId;
      }
    }
    if (next.length === 0) {
      next.push({ id: `draft_${Date.now().toString(36)}`, source: snapshot.panel.tabs[0]?.source ?? DEFAULT_PINE, inputs: {}, updatedAt: Date.now() });
    }
    tabs = next;
    activeId = snapshot.panel.activeId !== undefined && next.some((tab) => tab.id === snapshot.panel.activeId)
      ? snapshot.panel.activeId
      : next[0]!.id;
    const storedDrawer = readStoredHeight('drawer-height');
    const storedPanel = readStoredHeight('panel-height');
    panelState.drawer = {
      ...snapshot.panel.drawer,
      ...(storedDrawer === undefined ? {} : { height: storedDrawer }),
      ...(initial ? { open: false } : { open: panelState.drawer.open }),
    };
    panelState.panelHeight = storedPanel ?? snapshot.panel.panelHeight;
    reports = [...snapshot.reports];
    applyPanelHeight(panelState.panelHeight);
  }


  /** 把宿主侧新写入的 studies 合并成标签;已存在的标签(含未保存草稿)原地保留。 */
  async function mergeExternalStudies(): Promise<void> {
    if (disposed) return;
    try {
      const snapshot = await host.snapshot();
      if (disposed) return;
      snapshotStudies = snapshot.studies;
      reports = [...snapshot.reports];
      const referenced = new Set(tabs.map((tab) => tab.studyId).filter((id): id is string => id !== undefined));
      let added: PineTab | undefined;
      for (const study of snapshot.studies) {
        if (typeof study.source !== 'string' || study.source === '') continue;
        if (referenced.has(study.id)) continue;
        const tab: PineTab = {
          id: `study_${study.id}`,
          studyId: study.id,
          source: study.source,
          inputs: cloneInputs(study.inputs),
          title: study.title,
          updatedAt: Date.now(),
        };
        tabs = [...tabs, tab];
        referenced.add(study.id);
        added = tab;
      }
      if (added !== undefined) {
        activeId = added.id;
        loadSource(added);
        renderAll();
        schedulePrepare(0);
        scheduleSave();
      } else {
        renderAll();
      }
    } catch {
      // 文档暂时读不到:保持当前编辑器内容,下一次快照再对齐。
    }
  }

  function bindEvents(): void {
    (panelElement ?? root).addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const action = target.closest<HTMLElement>('[data-pp]')?.dataset.pp;
      if (action === undefined) return;
      const element = target.closest<HTMLElement>('[data-pp]')!;
      if (action === 'tab') selectTab(element.dataset.id ?? '');
      else if (action === 'close') { event.stopPropagation(); requestClose(element.dataset.id ?? ''); }
      else if (action === 'close-cancel') { event.stopPropagation(); cancelCloseConfirm(); }
      else if (action === 'close-confirm') {
        event.stopPropagation();
        const id = pendingCloseId;
        pendingCloseId = undefined;
        root.querySelector('.dsh-invest-pine-confirm')?.remove();
        if (id !== undefined) closeTabNow(id);
      }
      else if (action === 'new') newTab();
      else if (action === 'run') void run();
      else if (action === 'toggle-drawer') {
        panelState.drawer.open = !panelState.drawer.open;
        renderDrawer();
        scheduleSave();
      } else if (action === 'drawer-tab') {
        panelState.drawer.tab = (element.dataset.tab as PinePanelState['drawer']['tab']) ?? 'run';
        panelState.drawer.open = true;
        resultRunId = panelState.drawer.tab === 'run' ? resultRunId : undefined;
        if (panelState.drawer.tab !== 'run') indicatorResult = undefined;
        renderDrawer();
        scheduleSave();
      } else if (action === 'open-result') void openResult(element.dataset.name ?? '');
      else if (action === 'open-indicator') openIndicatorResult(element.dataset.id ?? '');
      else if (action === 'back') backToRun();
      else if (action === 'result-tab') {
        resultTab = element.dataset.tab ?? 'overview';
        renderDrawer();
      } else if (action === 'history-scope') {
        historyScope = element.dataset.scope === 'all' ? 'all' : 'current';
        renderDrawer();
      } else if (action === 'jump') {
        const line = Number(element.dataset.line);
        if (Number.isFinite(line)) {
          const docLine = editor.state.doc.line(Math.min(Math.max(1, line), editor.state.doc.lines));
          editor.dispatch({ selection: { anchor: docLine.from }, scrollIntoView: true });
          editor.focus();
        }
      }
    });
    const onResizeStart = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startY = event.clientY;
      const startHeight = panelState.drawer.height;
      const max = maxDrawerHeight();
      const onMove = (move: PointerEvent): void => {
        panelState.drawer.height = Math.min(max, Math.max(240, startHeight - (move.clientY - startY)));
        saveThemeHeight();
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        storeHeight('drawer-height', resultExpanded ? runDrawerHeight : panelState.drawer.height);
        scheduleSave();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };
    resizer.addEventListener('pointerdown', onResizeStart);
    const onPanelResizeStart = (event: PointerEvent): void => {
      if (event.button !== 0 || panelElement === null) return;
      if (panelElement.hasAttribute('data-maximized')
        || getComputedStyle(panelElement).position !== 'absolute') return;
      event.preventDefault();
      const startY = event.clientY;
      const startHeight = panelElement.getBoundingClientRect().height;
      const limit = panelHeightLimit();
      const max = limit === 0 ? startHeight : limit;
      const onMove = (move: PointerEvent): void => {
        const next = Math.min(max, Math.max(190, startHeight - (move.clientY - startY)));
        panelElement.style.height = `${next}px`;
        panelElement.style.maxHeight = '100%';
        panelState.panelHeight = next;
        fitDrawer();
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (panelState.panelHeight !== undefined) storeHeight('panel-height', panelState.panelHeight);
        scheduleSave();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    };
    panelHandle.addEventListener('pointerdown', onPanelResizeStart);
    const onWindowResize = (): void => {
      syncPanelHandle();
      applyPanelHeight(panelState.panelHeight);
    };
    window.addEventListener('resize', onWindowResize);
    cleanupWindowResize = () => window.removeEventListener('resize', onWindowResize);
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && pendingCloseId !== undefined) {
        event.preventDefault();
        cancelCloseConfirm();
      }
    };
    window.addEventListener('keydown', onEscape);
    cleanupEscape = () => window.removeEventListener('keydown', onEscape);
    const onExternalStudies = (event: Event): void => {
      const detail = (event as CustomEvent<PinePanelSyncDetail>).detail;
      if (detail?.slug !== undefined && detail.slug !== host.slug) return;
      void mergeExternalStudies();
    };
    window.addEventListener(PINE_PANEL_SYNC_EVENT, onExternalStudies);
    cleanupPineSync = () => window.removeEventListener(PINE_PANEL_SYNC_EVENT, onExternalStudies);
    const onSource = (event: Event): void => {
      const detail = (event as CustomEvent<{ id?: unknown; source?: unknown }>).detail;
      if (typeof detail?.id !== 'string') return;
      const existing = tabs.find((tab) => tab.studyId === detail.id);
      if (existing !== undefined) {
        selectTab(existing.id);
        return;
      }
      const study = snapshotStudies.find((item) => item.id === detail.id);
      const tab: PineTab = {
        id: `study_${detail.id}`,
        studyId: detail.id,
        source: typeof detail.source === 'string' ? detail.source : study?.source ?? DEFAULT_PINE,
        inputs: cloneInputs(study?.inputs),
        title: study?.title,
        updatedAt: Date.now(),
      };
      tabs = [...tabs, tab];
      activeId = tab.id;
      loadSource(tab);
      renderAll();
      schedulePrepare(0);
      scheduleSave();
    };
    deps.ctx.host.addEventListener(SOURCE_EVENT, onSource);
    root.addEventListener('wheel', (event) => {
      if (event.ctrlKey || event.metaKey) event.stopPropagation();
    }, { passive: true });
    cleanupSource = () => deps.ctx.host.removeEventListener(SOURCE_EVENT, onSource);
  }

  let cleanupSource: (() => void) | undefined;
  let cleanupWindowResize: (() => void) | undefined;
  let cleanupEscape: (() => void) | undefined;
  let cleanupPineSync: (() => void) | undefined;

  void (async () => {
    try {
      const snapshot = await host.snapshot();
      syncFromSnapshot(snapshot, true);
      loadSource(tabs.find((tab) => tab.id === activeId)!);
      bindEvents();
      renderAll();
      requestAnimationFrame(() => {
        fitDrawer();
        syncPanelHandle();
        applyPanelHeight(panelState.panelHeight);
      });
      window.setTimeout(() => {
        fitDrawer();
        syncPanelHandle();
        applyPanelHeight(panelState.panelHeight);
      }, 250);
      schedulePrepare(0);
    } catch (error) {
      root.append(el('div', 'dsh-invest-pine-error-text', error instanceof Error ? error.message : String(error)));
    }
  })();

  return {
    onChart() {
      if (disposed) return;
      void (async () => {
        try {
          const snapshot = await host.snapshot();
          syncFromSnapshot(snapshot);
          loadSource(tabs.find((tab) => tab.id === activeId)!);
          renderAll();
          schedulePrepare(0);
        } catch { /* 切图时文档可能还没就绪 */ }
      })();
    },
    onOpen() {
      void mergeExternalStudies().then(() => { editor.focus(); });
    },
    destroy() {
      disposed = true;
      if (prepareTimer !== undefined) clearTimeout(prepareTimer);
      if (saveTimer !== undefined) clearTimeout(saveTimer);
      if (runTimer !== undefined) clearInterval(runTimer);
      cleanupSource?.();
      panelHandle.remove();
      sizeObserver?.disconnect();
      cleanupWindowResize?.();
      cleanupEscape?.();
      cleanupPineSync?.();
      if (closeNoticeTimer !== undefined) clearTimeout(closeNoticeTimer);
      void savePanel();
      editor.destroy();
      root.remove();
    },
  };
}
