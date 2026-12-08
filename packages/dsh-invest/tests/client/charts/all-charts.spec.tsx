// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「我的布局」管理弹窗：列表、排序、行尾菜单、详情与两步删除。
 *
 * 弹窗由宿主 `Modal` 挂到 `document.body`，所以断言从 `document` 查，不从挂载容器查
 * —— 这和设置对话框的用例是同一条口径。
 *
 * @module tests/client/charts/all-charts
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { AllChartsDialog, paneCountOf, sortLayouts } from '../../../src/client/components/all-charts-dialog.tsx';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import { mountShell, type FetchLike, type FetchResponseLike, type Shell } from '../../../src/client/shell.ts';
import type { WebSocketLike } from '../../../src/client/channel/client.ts';
import type { ChartSummary } from '../../../src/shared/charts.ts';
import { DEFAULT_CHART_DOCUMENT } from '../../../src/shared/document.ts';
import { TestCtx } from '../helpers/harness.ts';
import { flush, mount } from '../helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 弹窗挂在 body 上。 */
const q = <T extends Element = Element>(selector: string): T | null => document.querySelector<T>(selector);
const qa = <T extends Element = Element>(selector: string): T[] => [...document.querySelectorAll<T>(selector)];

/** 点一下并等 React 更新。 */
async function click(element: Element | null): Promise<void> {
  await flush(() => { element?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}

/** 行尾菜单里的某一项。 */
async function menuItem(slug: string, label: string): Promise<void> {
  const row = q(`.dsh-invest-all-charts-row[data-slug="${slug}"]`);
  await click(row?.querySelector('.dsh-invest-layouts-more') ?? null);
  const item = qa('[role="menuitem"]').find((one) => one.textContent === label);
  await click(item ?? null);
}

/** 一次响应。 */
function response(status: number, body: unknown): FetchResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** 不连网也不重连的 socket。 */
class SilentSocket implements WebSocketLike {
  readyState = 1;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  send(): void { /* 不是本文件的断言对象 */ }
  close(): void { /* 同上 */ }
  addEventListener(): void { /* 同上 */ }
  removeEventListener(): void { /* 同上 */ }
}

/** 一个只回答文档读取的壳。 */
function mountDocumentsShell(overrides: { status?: number; document?: unknown } = {}): Shell {
  const fetchImpl: FetchLike = async (input) => {
    if (input.startsWith('/dsh-invest/charts/')) {
      const status = overrides.status ?? 200;
      return response(status, status === 200
        ? {
            document: overrides.document ?? {
              ...DEFAULT_CHART_DOCUMENT,
              schemaVersion: 1,
              studies: [
                { id: 's1', language: 'pine', visible: true, title: 'CVD' },
                { id: 's2', language: 'native', visible: true, title: 'Volume', nativeType: 'volume' },
              ],
              workspace: { version: 1, layout: '4', charts: [{ id: 'c1' }, { id: 'c2' }] },
            },
            revision: 1,
            source: 'file',
          }
        : { code: 'internal', message: '读不到' });
    }
    return response(200, {});
  };
  return mountShell(new TestCtx(), {
    WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
    fetchImpl,
  });
}

/** 一条摘要。 */
function chart(slug: string, name: string, extra: Partial<ChartSummary> = {}): ChartSummary {
  return {
    slug, name, instrument: { venue: 'BINANCE', ticker: 'BTCUSDT' }, timeframe: '60', revision: 1, updatedAt: 1, source: 'file', ...extra,
  };
}

/** 默认 props。 */
function props(overrides: Partial<Parameters<typeof AllChartsDialog>[0]> = {}) {
  return {
    t,
    charts: [chart('btc', 'BTC Spot'), chart('old', 'Old Chart')],
    active: 'btc',
    onOpen: vi.fn(),
    onCreate: vi.fn(),
    onDuplicate: vi.fn(),
    onRename: vi.fn(),
    onDelete: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('sortLayouts', () => {
  it('按名称 / 最近修改 / 创建日期排序', () => {
    const charts = [
      chart('b', 'Beta', { updatedAt: 1, createdAt: 30 }),
      chart('a', 'Alpha', { updatedAt: 9, createdAt: 10 }),
      chart('c', 'Gamma', { updatedAt: 5, createdAt: 50 }),
    ];
    expect(sortLayouts(charts, 'name').map((one) => one.slug)).toEqual(['a', 'b', 'c']);
    expect(sortLayouts(charts, 'updated').map((one) => one.slug)).toEqual(['a', 'c', 'b']);
    expect(sortLayouts(charts, 'created').map((one) => one.slug)).toEqual(['c', 'b', 'a']);
    // 老摘要没有 createdAt 时退回 updatedAt，而不是排到 1970。
    expect(sortLayouts([chart('x', 'X', { updatedAt: 100 }), chart('y', 'Y', { updatedAt: 200 })], 'created')
      .map((one) => one.slug)).toEqual(['y', 'x']);
  });
});

describe('paneCountOf', () => {
  it('认不出 workspace 时按单窗格', () => {
    expect(paneCountOf(undefined)).toBe(1);
    expect(paneCountOf({ ...DEFAULT_CHART_DOCUMENT, workspace: 'nope' })).toBe(1);
    expect(paneCountOf({ ...DEFAULT_CHART_DOCUMENT, workspace: { version: 1, layout: '4', charts: [{ id: 'a' }, { id: 'b' }] } })).toBe(2);
  });
});

describe('AllChartsDialog', () => {
  it('列出全部图（按名称），当前图带活跃徽标，坏图带说明', () => {
    const view = mount(createElement(AllChartsDialog, props({
      charts: [chart('old', 'Old Chart'), chart('btc', 'BTC Spot'), chart('bad', 'Broken', { broken: 'not-implemented' })],
    })));
    const rows = qa('.dsh-invest-all-charts-row');
    expect(rows.map((row) => row.getAttribute('data-slug'))).toEqual(['bad', 'btc', 'old']);
    const activeRow = q('.dsh-invest-all-charts-row[data-slug="btc"]');
    expect(activeRow?.textContent).toContain(t('layouts.active'));
    expect(q('.dsh-invest-all-charts-row[data-slug="bad"]')?.textContent).toContain(t('chartTabs.broken'));
    // 当前行在视觉上被高亮。
    expect(activeRow?.getAttribute('data-active')).toBe('true');
    view.unmount();
  });

  it('坏图不给复制/导出（免得把默认文档当成原文件卖掉）', async () => {
    const onExport = vi.fn(async () => {});
    const view = mount(createElement(AllChartsDialog, props({
      charts: [chart('bad', 'Broken', { broken: 'not-implemented' })],
      onExport,
    })));
    await click(q('.dsh-invest-all-charts-row[data-slug="bad"] .dsh-invest-layouts-more'));
    const labels = qa('[role="menuitem"]').map((one) => one.textContent);
    expect(labels).toContain(t('chartTabs.open'));
    expect(labels).toContain(t('chartTabs.delete'));
    expect(labels).not.toContain(t('layouts.duplicate'));
    expect(labels).not.toContain(t('layouts.export'));
    view.unmount();
  });

  it('排序菜单真的改变行顺序，当前项高亮', async () => {
    const view = mount(createElement(AllChartsDialog, props({
      charts: [chart('a', 'Alpha', { updatedAt: 1 }), chart('b', 'Beta', { updatedAt: 9 })],
    })));
    expect(qa('.dsh-invest-all-charts-row').map((row) => row.getAttribute('data-slug'))).toEqual(['a', 'b']);
    const trigger = q<HTMLButtonElement>('.dsh-invest-layouts-sort');
    expect(trigger?.textContent).toContain(t('layouts.sort.name'));
    await click(trigger);
    const items = qa('[role="menuitem"]');
    expect(items.map((one) => one.textContent)).toEqual([
      t('layouts.sort.name'),
      t('layouts.sort.updated'),
      t('layouts.sort.created'),
    ]);
    await click(items.find((one) => one.textContent === t('layouts.sort.updated')) ?? null);
    expect(qa('.dsh-invest-all-charts-row').map((row) => row.getAttribute('data-slug'))).toEqual(['b', 'a']);
    expect(q('.dsh-invest-layouts-sort')?.textContent).toContain(t('layouts.sort.updated'));
    view.unmount();
  });

  it('行尾菜单：打开回调 onOpen', async () => {
    const given = props();
    const view = mount(createElement(AllChartsDialog, given));
    await menuItem('old', t('chartTabs.open'));
    expect(given.onOpen).toHaveBeenCalledWith('old');
    view.unmount();
  });

  it('行尾菜单：重命名（Enter 提交）', async () => {
    const given = props();
    const view = mount(createElement(AllChartsDialog, given));
    await menuItem('old', t('layouts.rename'));
    const input = q<HTMLInputElement>('.dsh-invest-all-charts-rename-input');
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await flush(() => {
      setter?.call(input, '新名字');
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush(() => { input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(given.onRename).toHaveBeenCalledWith('old', '新名字');
    view.unmount();
  });

  it('行尾菜单：改名留空交回自动跟随标的名称', async () => {
    const given = props();
    const view = mount(createElement(AllChartsDialog, given));
    await menuItem('old', t('layouts.rename'));
    const input = q<HTMLInputElement>('.dsh-invest-all-charts-rename-input');
    expect(input?.getAttribute('placeholder')).toBe(t('chartTabs.renamePlaceholder'));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await flush(() => {
      setter?.call(input, '');
      input?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush(() => { input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(given.onRename).toHaveBeenCalledWith('old', '');
    view.unmount();
  });

  it('行尾菜单：复制与导出', async () => {
    const onExport = vi.fn(async () => {});
    const given = props({ onExport });
    const view = mount(createElement(AllChartsDialog, given));
    await menuItem('old', t('layouts.duplicate'));
    expect(given.onDuplicate).toHaveBeenCalledWith('old');
    await menuItem('old', t('layouts.export'));
    expect(onExport).toHaveBeenCalledWith('old');
    view.unmount();
  });

  it('导出失败时弹窗内报错，不静默', async () => {
    const onExport = vi.fn(async () => { throw new Error('磁盘拒绝'); });
    const view = mount(createElement(AllChartsDialog, props({ onExport })));
    await menuItem('old', t('layouts.export'));
    await flush(() => {});
    expect(q('.dsh-invest-layouts-error')?.textContent).toContain('磁盘拒绝');
    view.unmount();
  });

  it('删除要二次确认；确认才回调 onDelete，取消不删', async () => {
    const given = props();
    const view = mount(createElement(AllChartsDialog, given));
    await menuItem('old', t('chartTabs.delete'));
    expect(given.onDelete).not.toHaveBeenCalled();
    expect(q('.dsh-invest-all-charts-confirm')?.textContent).toContain(t('chartTabs.deleteConfirm'));
    await click(q('.dsh-invest-all-charts-cancel'));
    expect(given.onDelete).not.toHaveBeenCalled();

    await menuItem('old', t('chartTabs.delete'));
    await click(q('.dsh-invest-all-charts-confirmed'));
    expect(given.onDelete).toHaveBeenCalledWith('old');
    view.unmount();
  });

  it('页面级失败说明画在弹窗里（否则被遮罩挡住，看起来像没反应）', () => {
    const view = mount(createElement(AllChartsDialog, props({ error: '删除失败' })));
    expect(q('.dsh-invest-layouts-error')?.textContent).toBe('删除失败');
    view.unmount();
  });

  it('点行进入详情：窗格数、指标、元信息与打开动作', async () => {
    mountDocumentsShell();
    const given = props();
    const view = mount(createElement(AllChartsDialog, given));
    await click(q('.dsh-invest-all-charts-row[data-slug="btc"] .dsh-invest-layouts-row-main'));
    await flush(() => {});
    expect(q('.dsh-invest-layouts-detail-title h2')?.textContent).toBe('BTC Spot');
    expect(q('.dsh-invest-layouts-preview')?.children).toHaveLength(2);
    expect(qa('.dsh-invest-layouts-indicator').map((row) => row.textContent)).toEqual([
      expect.stringContaining('CVD'),
      expect.stringContaining('volume'),
    ]);
    expect(q('.dsh-invest-layouts-detail-meta')?.textContent).toContain(t('layouts.meta.other', { count: 2, date: '1970-01-01' }));
    await click(q('.dsh-invest-layouts-open'));
    expect(given.onOpen).toHaveBeenCalledWith('btc');
    view.unmount();
  });

  it('详情里收藏写本机偏好，并带 aria-pressed', async () => {
    mountDocumentsShell();
    const view = mount(createElement(AllChartsDialog, props()));
    await click(q('.dsh-invest-all-charts-row[data-slug="btc"] .dsh-invest-layouts-row-main'));
    await flush(() => {});
    const star = q('.dsh-invest-layouts-detail-actions .dsh-invest-layouts-icon-button');
    expect(star?.getAttribute('aria-pressed')).toBe('false');
    await click(star);
    expect(star?.getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem('dsh-invest.chart-favorites')).toContain('btc');
    view.unmount();
  });

  it('收藏按工作区分片：同名布局在两个工作区各记各的', async () => {
    mountDocumentsShell();
    const first = mount(createElement(AllChartsDialog, props({ workspace: '/ws/a' })));
    await click(q('.dsh-invest-all-charts-row[data-slug="btc"] .dsh-invest-layouts-row-main'));
    await flush(() => {});
    await click(q('.dsh-invest-layouts-detail-actions .dsh-invest-layouts-icon-button'));
    expect(window.localStorage.getItem('dsh-invest.chart-favorites:/ws/a')).toContain('btc');
    first.unmount();

    const second = mount(createElement(AllChartsDialog, props({ workspace: '/ws/b' })));
    await click(q('.dsh-invest-all-charts-row[data-slug="btc"] .dsh-invest-layouts-row-main'));
    await flush(() => {});
    expect(q('.dsh-invest-layouts-detail-actions .dsh-invest-layouts-icon-button')?.getAttribute('aria-pressed')).toBe('false');
    second.unmount();
  });

  it('详情读不到文档时给出可重试的说明', async () => {
    mountDocumentsShell({ status: 500 });
    const view = mount(createElement(AllChartsDialog, props()));
    await click(q('.dsh-invest-all-charts-row[data-slug="btc"] .dsh-invest-layouts-row-main'));
    await flush(() => {});
    await flush(() => {});
    expect(q('.dsh-invest-layouts-detail-error')?.textContent).toContain(t('chartTabs.retry'));
    view.unmount();
  });

  it('返回按钮回到列表', async () => {
    mountDocumentsShell();
    const view = mount(createElement(AllChartsDialog, props()));
    await click(q('.dsh-invest-all-charts-row[data-slug="old"] .dsh-invest-layouts-row-main'));
    await flush(() => {});
    await click(q('.dsh-invest-layouts-back'));
    expect(q('.dsh-invest-layouts-list')).not.toBeNull();
    view.unmount();
  });

  it('云端能力关闭时不画「已发布」；开启时才画', () => {
    const view = mount(createElement(AllChartsDialog, props()));
    expect(qa('.dsh-invest-layouts-tab')).toHaveLength(1);
    view.unmount();

    const cloud = mount(createElement(AllChartsDialog, props({
      capabilities: { explore: false, publish: true },
    })));
    expect(qa('.dsh-invest-layouts-tab')).toHaveLength(2);
    cloud.unmount();
  });

  it('空列表给出空态与新建入口', async () => {
    const given = props({ charts: [] });
    const view = mount(createElement(AllChartsDialog, given));
    expect(q('.dsh-invest-layouts-empty')?.textContent).toContain(t('layouts.empty'));
    await click(q('.dsh-invest-layouts-empty .dsh-invest-layouts-text-button'));
    expect(given.onCreate).toHaveBeenCalled();
    view.unmount();
  });
});
