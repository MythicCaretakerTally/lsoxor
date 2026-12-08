// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「设置 → 数据源」管理板（doc 24 §5 的 M2）：摘要、分组、行、搜索/筛选、折叠、配置弹窗。
 *
 * 断言的是行为与可断言的文本（角色/属性/可见性），不是样式像素。
 * @module tests/client/components/provider-board
 */

import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderBoard } from '../../../src/client/components/provider-board.tsx';
import { PROVIDER_CATALOG, WORKBENCH_COMPONENTS } from '../../../src/client/provider-catalog.ts';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import type { ProviderConfigApi, ProviderConfigList } from '../../../src/client/provider-config-api.ts';
import type { ProviderConfigField, ProviderConfigView } from '../../../src/shared/provider-config.ts';
import type { ProviderStatusApi } from '../../../src/client/provider-status-api.ts';
import type { ProviderStatusEntry, ProviderStatusList } from '../../../src/shared/provider-status.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

const A_SHARE_COUNT = PROVIDER_CATALOG.filter((entry) => entry.group === 'a-share').length;

const FIELDS: readonly ProviderConfigField[] = [
  { key: 'token', label: { zh: 'Token', en: 'Token' }, kind: 'secret', env: 'DEMO_TOKEN', required: true },
];

/** 一个 provider 配置视图。 */
function viewOf(id: string, plugin: string, overrides: Partial<ProviderConfigView> = {}): ProviderConfigView {
  return {
    id,
    label: { zh: id, en: id },
    plugin,
    fields: FIELDS,
    values: {},
    secrets: { token: { configured: false } },
    configured: false,
    writable: true,
    ...overrides,
  };
}

/** 一条状态表条目。 */
function statusOf(
  packageName: string,
  overrides: Partial<ProviderStatusEntry> = {},
): ProviderStatusEntry {
  return {
    package: packageName,
    venues: [],
    configs: [],
    datasets: [],
    configured: false,
    writable: false,
    inUse: { charts: 0, watchlist: 0 },
    ...overrides,
  };
}

/** 一个只读的状态客户端。 */
function fakeStatus(providers: readonly ProviderStatusEntry[]): ProviderStatusApi & { readonly list: ReturnType<typeof vi.fn> } {
  const list = vi.fn(async (): Promise<ProviderStatusList> => ({ revision: 1, providers: [...providers], errors: [] }));
  return { list };
}

/** 一个只读的配置客户端。 */
function fakeConfigs(providers: readonly ProviderConfigView[]): ProviderConfigApi & { readonly list: ReturnType<typeof vi.fn> } {
  const list = vi.fn(async (): Promise<ProviderConfigList> => ({ providers: [...providers], errors: [] }));
  return {
    list,
    read: vi.fn(async (id: string) => providers.find((one) => one.id === id)!),
    write: vi.fn(async () => providers[0]!),
  };
}

/** 内存里的折叠存储（重挂载时用来验证持久化）。 */
function memoryStorage(initial: readonly string[] = []): {
  read(): readonly string[];
  write(ids: readonly string[]): void;
  ids(): readonly string[];
} {
  let ids = [...initial];
  return {
    read: () => ids,
    write: (next) => { ids = [...next]; },
    ids: () => ids,
  };
}

/** 受控输入赋值要走原生 setter，否则 React 收不到 onChange。 */
function typeInto(input: Element, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 一行（按包名）。 */
function rowOf(view: Mounted, packageName: string): Element | null {
  return view.query(`[data-package="${packageName}"]`);
}

/** 等一次状态/配置读取。 */
async function settle(): Promise<void> {
  await flush(async () => { await Promise.resolve(); });
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

describe('数据源管理板', () => {
  const HEALTHY: readonly ProviderStatusEntry[] = [
    statusOf('dsh-invest-provider-tencent-finance', { venues: ['tencent'], inUse: { charts: 3, watchlist: 8 } }),
    statusOf('dsh-invest-provider-tushare', {
      venues: ['tushare.sh.stock', 'tushare.sz.stock', 'tushare.bj.stock'],
      configs: ['tushare'],
      configured: true,
      datasets: ['tushare:daily-basic'],
    }),
    statusOf('dsh-invest-provider-fmp', { venues: ['fmp'], configs: ['fmp'], configured: false }),
    statusOf('dsh-invest-provider-sse', {
      venues: ['sse'],
      health: { lastError: { at: 2, venue: 'sse', message: 'upstream 502' }, lastSuccess: 1 },
    }),
  ];

  it('摘要：总数 / 运行中 / 需要配置 / 失败', async () => {
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY) }));
    await settle();
    const summary = mounted.query('[data-testid="provider-board-summary"]');
    expect(summary?.textContent).toContain(interpolate(DICT_ZH['board.total'], { count: PROVIDER_CATALOG.length }));
    // 4 个注册了的 + Viben（首页应用也算运行中，doc 24 §5.3）。
    expect(summary?.textContent).toContain(interpolate(DICT_ZH['board.running'], { count: 5 }));
    expect(summary?.textContent).toContain(interpolate(DICT_ZH['board.needsConfig'], { count: 1 }));
    expect(summary?.textContent).toContain(interpolate(DICT_ZH['board.failed'], { count: 1 }));
  });

  it('数据源按市场分组，工作台组件只给一行', async () => {
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY) }));
    await settle();
    expect(mounted.query('[data-group="a-share"]')).not.toBeNull();
    expect(mounted.queryAll('[data-group="a-share"] [data-package]')).toHaveLength(A_SHARE_COUNT);
    expect(mounted.queryAll('[data-package]')).toHaveLength(PROVIDER_CATALOG.length);
    // 组件组不列逐个组件，只给一句「N 个工作台组件」。
    expect(mounted.text()).toContain(interpolate(DICT_ZH['board.components'], { count: WORKBENCH_COMPONENTS.length }));
    expect(mounted.query('[data-package="dsh-invest-pine"]')).toBeNull();
  });

  it('状态词表：运行中 / 需要配置 / 失败 / 已关闭 / 首页应用', async () => {
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY) }));
    await settle();
    expect(rowOf(mounted, 'dsh-invest-provider-tencent-finance')?.getAttribute('data-status')).toBe('running');
    expect(rowOf(mounted, 'dsh-invest-provider-fmp')?.getAttribute('data-status')).toBe('needs-config');
    expect(rowOf(mounted, 'dsh-invest-provider-sse')?.getAttribute('data-status')).toBe('failed');
    // 不在状态表里 = 已关闭（装上但没注册任何东西）。
    expect(rowOf(mounted, 'dsh-invest-provider-binance')?.getAttribute('data-status')).toBe('closed');
    // 只做首页的源既不是关闭也不是失败。
    expect(rowOf(mounted, 'dsh-invest-provider-viben')?.getAttribute('data-status')).toBe('app-only');
  });

  it('行里给能力 chips、在用数与说明', async () => {
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY) }));
    await settle();
    const row = rowOf(mounted, 'dsh-invest-provider-tushare');
    expect(row?.textContent).toContain(interpolate(DICT_ZH['chip.fundamental']));
    const tencent = rowOf(mounted, 'dsh-invest-provider-tencent-finance');
    expect(tencent?.textContent).toContain(interpolate(DICT_ZH['providerPage.statusInUseCharts'], { count: 3 }));
    expect(tencent?.textContent).toContain(interpolate(DICT_ZH['providerPage.statusInUseWatchlist'], { count: 8 }));
  });

  it('搜索：按名称/包名命中；无结果给空态并可清除', async () => {
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY) }));
    await settle();
    const input = mounted.query('.dsh-invest-board-search')!;
    await flush(() => { typeInto(input, 'tushare'); });
    expect(mounted.queryAll('[data-package]')).toHaveLength(1);
    expect(rowOf(mounted, 'dsh-invest-provider-tushare')).not.toBeNull();

    await flush(() => { typeInto(input, 'zzz-nope'); });
    expect(mounted.query('[data-testid="provider-board-empty"]')).not.toBeNull();
    const clear = mounted.queryAll('button').find((one) => one.textContent === DICT_ZH['board.clearSearch']);
    expect(clear).toBeDefined();
    await flush(() => { (clear as HTMLButtonElement).click(); });
    expect(mounted.queryAll('[data-package]')).toHaveLength(PROVIDER_CATALOG.length);
  });

  it('筛选「需要处理」只留需配置/失败；「已关闭」不含首页应用', async () => {
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY) }));
    await settle();
    const filter = (label: string) => mounted!.queryAll('.dsh-invest-board-filter')
      .find((one) => one.textContent === label) as HTMLButtonElement;
    await flush(() => { filter(DICT_ZH['board.filter.attention']).click(); });
    const attention = mounted.queryAll('[data-package]').map((one) => one.getAttribute('data-package'));
    // DOM 顺序按组：A 股组（sse）在前，港美股组（fmp）在后。
    expect(attention).toEqual(['dsh-invest-provider-sse', 'dsh-invest-provider-fmp']);

    await flush(() => { filter(DICT_ZH['board.filter.closed']).click(); });
    const closed = mounted.queryAll('[data-package]').map((one) => one.getAttribute('data-package'));
    expect(closed).not.toContain('dsh-invest-provider-viben');
    expect(closed).toContain('dsh-invest-provider-binance');
  });

  it('分组折叠：写进存储，重挂载后保持折叠', async () => {
    const storage = memoryStorage();
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY), storage }));
    await settle();
    const head = mounted.query('[data-group="a-share"] .dsh-invest-board-group-head') as HTMLButtonElement;
    expect(head.getAttribute('aria-expanded')).toBe('true');
    await flush(() => { head.click(); });
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(storage.ids()).toContain('a-share');
    expect(mounted.query('[data-group="a-share"] [data-package]')).toBeNull();
    mounted.unmount();

    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY), storage }));
    await settle();
    expect(mounted.query('[data-group="a-share"] .dsh-invest-board-group-head')?.getAttribute('aria-expanded')).toBe('false');
  });

  it('展开一行：覆盖、行情源/数据面数、最近失败与文档链接', async () => {
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY) }));
    await settle();
    const main = rowOf(mounted, 'dsh-invest-provider-tushare')?.querySelector('.dsh-invest-board-row-main') as HTMLButtonElement;
    expect(main.getAttribute('aria-expanded')).toBe('false');
    await flush(() => { main.click(); });
    const row = rowOf(mounted, 'dsh-invest-provider-tushare')!;
    expect(row.textContent).toContain(DICT_ZH['providerPage.coverage']);
    expect(row.textContent).toContain(interpolate(DICT_ZH['providerPage.statusVenues'], { count: 3 }));
    expect(row.textContent).toContain(interpolate(DICT_ZH['providerPage.statusDatasets'], { count: 1 }));
    const docs = row.querySelector('a');
    expect(docs?.getAttribute('href')).toContain('/integrations/dsh-invest-provider-tushare');
  });

  it('齿轮只在可配置的源上；点开是弹窗，里面有字段', async () => {
    const configs = fakeConfigs([viewOf('tushare', 'dsh-invest-provider-tushare')]);
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY), providerConfigs: configs }));
    await settle();
    // 不可配置的源没有齿轮。
    expect(rowOf(mounted, 'dsh-invest-provider-tencent-finance')?.querySelector('.dsh-invest-board-row-gear')).toBeNull();
    const gear = rowOf(mounted, 'dsh-invest-provider-tushare')?.querySelector('.dsh-invest-board-row-gear') as HTMLButtonElement;
    expect(gear).not.toBeNull();
    await flush(() => { gear.click(); });
    await settle();
    expect(configs.list).toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Token');
    expect(dialog?.textContent).toContain(DICT_ZH['prefs.providers.save']);
  });

  it('没有配置客户端：一个齿轮都不画', async () => {
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: fakeStatus(HEALTHY) }));
    await settle();
    expect(mounted.queryAll('.dsh-invest-board-row-gear')).toHaveLength(0);
  });

  it('状态读不到：分组仍画，给可重试的失败说明', async () => {
    const list = vi.fn()
      .mockRejectedValueOnce(new Error('proxy down'))
      .mockResolvedValueOnce({ revision: 1, providers: [...HEALTHY], errors: [] } satisfies ProviderStatusList);
    const api: ProviderStatusApi = { list };
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: api }));
    await settle();
    const error = mounted.query('[data-testid="provider-board-error"]');
    expect(error?.textContent).toContain('proxy down');
    // 分组与行还在，状态位是「—」。
    expect(mounted.queryAll('[data-package]')).toHaveLength(PROVIDER_CATALOG.length);
    expect(rowOf(mounted, 'dsh-invest-provider-tencent-finance')?.getAttribute('data-status')).toBe('unknown');
    const retry = error?.querySelector('button') as HTMLButtonElement;
    await flush(() => { retry.click(); });
    await settle();
    expect(list).toHaveBeenCalledTimes(2);
    expect(rowOf(mounted, 'dsh-invest-provider-tencent-finance')?.getAttribute('data-status')).toBe('running');
  });

  it('读取中画骨架，不画空态', async () => {
    const pending: ProviderStatusApi = { list: () => new Promise(() => { /* 永不落地 */ }) };
    mounted = mount(createElement(ProviderBoard, { t, providerStatus: pending }));
    expect(mounted.query('[data-testid="provider-board-skeleton"]')).not.toBeNull();
    expect(mounted.query('[data-testid="provider-board-empty"]')).toBeNull();
  });
});
