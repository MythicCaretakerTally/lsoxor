// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 导入别人的 `chart.json`：先看清单，再落地。
 *
 * 三道闸都在请求之前：太大（>1 MB）、不是 JSON、形状不对。落在磁盘上的每一张图
 * 都该是用户确认过的那一张 —— 所以「确认页」必须把**脚本指标数**说出来：恢复
 * studies 会在浏览器里真的跑它们。
 * @module tests/client/charts/import
 */

import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { ImportChartDialog } from '../../../src/client/components/import-chart-dialog.tsx';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import { mountShell, type FetchLike, type FetchResponseLike } from '../../../src/client/shell.ts';
import type { WebSocketLike } from '../../../src/client/channel/client.ts';
import { DEFAULT_CHART_DOCUMENT } from '../../../src/shared/document.ts';
import { TestCtx } from '../helpers/harness.ts';
import { flush, mount } from '../helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 不连网的 socket。 */
class SilentSocket implements WebSocketLike {
  readyState = 1;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  send(): void {}
  close(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

/** 一次响应。 */
function response(status: number, body: unknown): FetchResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** 朋友发来的那份文档：2 个脚本指标 + 1 个原生指标 + 1 条画线。 */
const friendDoc = {
  ...DEFAULT_CHART_DOCUMENT,
  name: 'Fabio 5m',
  studies: [
    { id: 's1', language: 'pine', visible: true, title: 'EMA', source: 'plot(close)' },
    { id: 's2', language: 'pine', visible: true, title: 'RSI', source: 'plot(close)' },
    { id: 's3', language: 'native', visible: true, title: 'Vol', nativeType: 'volume' },
  ],
  drawings: [{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }],
} as unknown as Record<string, unknown>;

/** 把一个 File 塞进 input 并触发 change。 */
async function chooseFile(input: HTMLInputElement, file: File): Promise<void> {
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  await flush(() => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await flush(() => {});
}

/** 挂壳，记录 POST body。 */
function shellWith(): { calls: Array<{ url: string; body?: string }> } {
  const calls: Array<{ url: string; body?: string }> = [];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({ url: input, ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
    if (input === '/dsh-invest/charts') return response(201, { slug: 'fabio-5m' });
    return response(200, {});
  };
  mountShell(new TestCtx(), {
    WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
    fetchImpl,
  });
  return { calls };
}

describe('ImportChartDialog', () => {
  it('超过 1 MB：当场说明，不发请求', async () => {
    const { calls } = shellWith();
    const view = mount(createElement(ImportChartDialog, { t, onCancel: vi.fn(), onImported: vi.fn() }));
    const input = view.query('.dsh-invest-charts-import-input') as HTMLInputElement;
    const big = new File([new Uint8Array(1024 * 1024 + 1)], 'big.json', { type: 'application/json' });
    await chooseFile(input, big);
    expect(view.text()).toContain(t('chartTabs.importTooLarge'));
    expect(calls).toEqual([]);
    view.unmount();
  });

  it('不是 JSON：说明「文件不是 JSON」，不发请求', async () => {
    const { calls } = shellWith();
    const view = mount(createElement(ImportChartDialog, { t, onCancel: vi.fn(), onImported: vi.fn() }));
    const input = view.query('.dsh-invest-charts-import-input') as HTMLInputElement;
    await chooseFile(input, new File(['{ oops'], 'bad.json', { type: 'application/json' }));
    expect(view.text()).toContain(t('chartTabs.importBadJson'));
    expect(calls).toEqual([]);
    view.unmount();
  });

  it('确认页显示脚本指标数与画线数', async () => {
    shellWith();
    const view = mount(createElement(ImportChartDialog, { t, onCancel: vi.fn(), onImported: vi.fn() }));
    const input = view.query('.dsh-invest-charts-import-input') as HTMLInputElement;
    await chooseFile(input, new File([JSON.stringify(friendDoc)], 'friend.json', { type: 'application/json' }));
    const text = view.text();
    expect(text).toContain('Fabio 5m');
    expect(text).toContain('2');            // 脚本指标
    expect(text).toContain(t('chartTabs.importRuns'));
    expect(text).toContain('1');            // 画线
    view.unmount();
  });

  it('确认后 POST 带 document + origin.sourceName，成功后回调 slug', async () => {
    const { calls } = shellWith();
    const onImported = vi.fn();
    const view = mount(createElement(ImportChartDialog, { t, onCancel: vi.fn(), onImported }));
    const input = view.query('.dsh-invest-charts-import-input') as HTMLInputElement;
    await chooseFile(input, new File([JSON.stringify(friendDoc)], 'friend.json', { type: 'application/json' }));
    await flush(() => { view.query('.dsh-invest-charts-import-confirm')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => {});

    const post = calls.find((call) => call.url === '/dsh-invest/charts');
    expect(post?.body).toBeDefined();
    const payload = JSON.parse(post!.body!) as {
      document: { name?: string };
      origin: { kind: string; sourceName: string; upstream?: { author?: string } };
    };
    expect(payload.document.name).toBe('Fabio 5m');
    expect(payload.origin).toMatchObject({ kind: 'file', sourceName: 'friend.json' });
    expect(onImported).toHaveBeenCalledWith('fabio-5m');
    view.unmount();
  });

  it('取消不发请求', async () => {
    const { calls } = shellWith();
    const onCancel = vi.fn();
    const view = mount(createElement(ImportChartDialog, { t, onCancel, onImported: vi.fn() }));
    await flush(() => { view.query('.dsh-invest-charts-import-cancel')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
    view.unmount();
  });
});

describe('ImportChartDialog 的其余失败面', () => {
  it('JSON 合法但不是一份图表文档 → 说明不是 chart.json', async () => {
    shellWith();
    const view = mount(createElement(ImportChartDialog, { t, onCancel: vi.fn(), onImported: vi.fn() }));
    const input = view.query('.dsh-invest-charts-import-input') as HTMLInputElement;
    await chooseFile(input, new File(['null'], 'null.json', { type: 'application/json' }));
    expect(view.text()).toContain(t('chartTabs.importBadJson'));
    view.unmount();
  });

  it('导入失败：确认页上给出原因，按钮恢复可用', async () => {
    const calls: Array<{ url: string }> = [];
    const fetchImpl: FetchLike = async (input) => {
      calls.push({ url: input });
      if (input === '/dsh-invest/charts') return response(500, { code: 'not-implemented', message: '磁盘满了' });
      return response(200, {});
    };
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl,
    });
    const view = mount(createElement(ImportChartDialog, { t, onCancel: vi.fn(), onImported: vi.fn() }));
    const input = view.query('.dsh-invest-charts-import-input') as HTMLInputElement;
    await chooseFile(input, new File([JSON.stringify(friendDoc)], 'friend.json', { type: 'application/json' }));
    await flush(() => { view.query('.dsh-invest-charts-import-confirm')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => {});
    expect(view.text()).toContain('磁盘满了');
    expect((view.query('.dsh-invest-charts-import-confirm') as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
  });

  it('文件自带来源 → 挪进 origin.upstream（溯源链不断）', async () => {
    const { calls } = shellWith();
    const onImported = vi.fn();
    const view = mount(createElement(ImportChartDialog, { t, onCancel: vi.fn(), onImported }));
    const input = view.query('.dsh-invest-charts-import-input') as HTMLInputElement;
    const withOrigin = {
      ...friendDoc,
      origin: { kind: 'cloud', author: 'fabio', version: '3', id: 'x' },
    };
    await chooseFile(input, new File([JSON.stringify(withOrigin)], 'friend.json', { type: 'application/json' }));
    expect(view.text()).toContain('fabio');
    await flush(() => { view.query('.dsh-invest-charts-import-confirm')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await flush(() => {});
    const post = calls.find((call) => call.url === '/dsh-invest/charts');
    const payload = JSON.parse(post!.body!) as { origin: { upstream?: { author?: string; kind?: string } } };
    expect(payload.origin.upstream).toMatchObject({ kind: 'cloud', author: 'fabio' });
    view.unmount();
  });

  it('确认页可以取消（不发请求）', async () => {
    const { calls } = shellWith();
    const onCancel = vi.fn();
    const view = mount(createElement(ImportChartDialog, { t, onCancel, onImported: vi.fn() }));
    const input = view.query('.dsh-invest-charts-import-input') as HTMLInputElement;
    await chooseFile(input, new File([JSON.stringify(friendDoc)], 'friend.json', { type: 'application/json' }));
    await flush(() => { view.query('.dsh-invest-charts-import-cancel')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
    view.unmount();
  });
});
