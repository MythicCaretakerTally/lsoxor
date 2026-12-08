// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 本地模拟执行器管理页：汇总、插件/市场/品种分组、筛选与进入数据台账。
 * @module tests/client/simulator-page
 */

import { describe, expect, it, vi } from 'vitest';
import { SimulatorPage } from '../../src/client/components/simulator-page.tsx';
import type { DownloadsApi, InstallationView } from '../../src/client/downloads-api.ts';
import type { SourcesClient } from '../../src/client/sources-store.ts';
import type { ExecutorInfo } from '../../src/client/trading-api.ts';
import type { Translate } from '../../src/client/i18n.ts';
import { interpolate } from '../../src/client/i18n.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { flush, mount } from './helpers/kit.ts';

const t: Translate = (key, params) => interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

function row(overrides: Partial<InstallationView>): InstallationView {
  return {
    id: 'binance:usdm', venue: 'binance', marketType: 'linear-usdt', state: 'installed', coveragePct: 100,
    symbolsTotal: 287, symbolsDone: 287, seriesTotal: 6, seriesDone: 6, bytes: 42_600_000_000,
    intentCount: 1, paperExecutorId: 'paper:binance:linear-usdt', updatedAt: 1, ...overrides,
  };
}

const READY = row({});
const NEEDS = row({
  id: 'binance:spot', marketType: 'spot', state: 'incomplete', coveragePct: 99.2,
  symbolsTotal: 412, symbolsDone: 408, seriesTotal: 3, seriesDone: 2,
  paperExecutorId: 'paper:binance:spot',
});

function fakeApi(installations: readonly InstallationView[]): DownloadsApi {
  return {
    listInstallations: async () => ({ readOnly: false, revision: 1, installations }),
    // 管理页从市场名录取标的规模/kinds/timeframes；测试里给一个空名录，标的显示「—」。
    listMarkets: async () => ({ readOnly: false, revision: 1, markets: [] }),
    listSymbols: async () => ({ readOnly: false, revision: 1, symbols: [], total: 0, nextCursor: null }),
  } as unknown as DownloadsApi;
}

const SOURCES: SourcesClient = {
  list: async () => ([{
    id: 'binance', label: { zh: 'Binance', en: 'Binance' },
    venue: { id: 'binance', displayName: { zh: 'Binance', en: 'Binance' }, timeframes: ['1h'], maxLimit: 1000 },
  }]),
  get: async () => undefined,
};

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

async function mountPage(installations: readonly InstallationView[], onOpenData = vi.fn(), executors?: readonly ExecutorInfo[]): Promise<{ container: HTMLElement; onOpenData: typeof onOpenData }> {
  const view = mount(
    <SimulatorPage t={t} api={fakeApi(installations)} sources={SOURCES} onBack={vi.fn()} onOpenData={onOpenData} executors={executors} />,
  );
  await flush(async () => { await Promise.resolve(); });
  return { container: view.container, onOpenData };
}

describe('SimulatorPage', () => {
  it('renders summary, plugin/market groups and product rows', async () => {
    const { container } = await mountPage([READY, NEEDS]);
    const text = container.textContent ?? '';
    expect(text).toContain('2 / 2');
    expect(text).toContain('U 本位合约');
    expect(text).toContain('现货');
    expect(text).toContain('paper:binance:linear-usdt');
    expect(text).toContain('可模拟');
    expect(text).toContain('需准备');
    expect(container.querySelectorAll('[data-installation]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-level="plugin"]')).toHaveLength(1);
    // 单级折叠：插件行下面直接是品种行，没有市场分组行。
    expect(container.querySelectorAll('[data-level="market"]')).toHaveLength(0);
    expect(text).toContain('1 市场');
    expect(text).toContain('2 品种');
    expect(text).toContain('2 行');
  });

  it('opens the data ledger for the clicked executor', async () => {
    const { container, onOpenData } = await mountPage([READY, NEEDS]);
    const actions = container.querySelectorAll<HTMLButtonElement>('[data-action="open-data"]');
    expect(actions).toHaveLength(2);
    await flush(() => { actions[0]!.click(); });
    expect(onOpenData).toHaveBeenCalledWith(expect.objectContaining({ paperExecutorId: 'paper:binance:linear-usdt' }));
  });

  it('filters by search and by state', async () => {
    const { container } = await mountPage([READY, NEEDS]);
    const search = container.querySelector('input[type="search"]') as HTMLInputElement;
    await flush(() => { setInputValue(search, 'spot'); });
    expect(container.querySelectorAll('[data-installation]')).toHaveLength(1);
    expect(container.textContent).toContain('paper:binance:spot');
    await flush(() => { setInputValue(search, ''); });

    const filter = container.querySelector('select') as HTMLSelectElement;
    await flush(() => { setSelectValue(filter, 'ready'); });
    expect(container.querySelectorAll('[data-installation]')).toHaveLength(1);
    expect(container.textContent).toContain('paper:binance:linear-usdt');
    await flush(() => { setSelectValue(filter, 'needs'); });
    expect(container.querySelectorAll('[data-installation]')).toHaveLength(1);
    expect(container.textContent).toContain('paper:binance:spot');
  });
  it('1d 变体借用同一市场的安装状态，但保持独立行', async () => {
    const install = row({
      id: 'tencent:stock', venue: 'tencent', marketType: 'stock', state: 'installed',
      coveragePct: 88, symbolsTotal: 10, symbolsDone: 9, paperExecutorId: 'paper:tencent:stock',
    });
    const executors: readonly ExecutorInfo[] = [
      { id: 'paper:tencent:stock', modes: ['paper'], venue: 'tencent', marketType: 'stock' },
      { id: 'paper:tencent:stock:1d', modes: ['paper'], venue: 'tencent', marketType: 'stock' },
    ] as readonly ExecutorInfo[];
    const { container } = await mountPage([install], vi.fn(), executors);
    const rows = [...container.querySelectorAll('tr.dsh-invest-simulator-row')].map((element) => ({
      id: element.getAttribute('data-installation'),
      executor: element.getAttribute('data-executor'),
      state: element.getAttribute('data-state'),
    }));
    /*
     * 两行都指向同一个湖（tencent:stock），所以状态与覆盖都该是已安装；
     * 行 id 用 executor id，避免撞键、也避免把借来的 paperExecutorId 当成自己的。
     */
    expect(rows).toEqual([
      { id: 'tencent:stock', executor: 'paper:tencent:stock', state: 'installed' },
      { id: 'paper:tencent:stock:1d', executor: 'paper:tencent:stock:1d', state: 'installed' },
    ]);
  });

  it('lists never-downloaded executors and filters them', async () => {
    const executors: readonly ExecutorInfo[] = [
      // 已有安装行：不应重复。
      { id: 'paper:binance:linear-usdt', modes: ['paper'], venue: 'binance', marketType: 'linear-usdt' },
      // 从没下过数据：补成 state=new 空行。
      { id: 'paper:binance:inverse-btc', modes: ['paper'], venue: 'binance', marketType: 'coinm' },
    ] as readonly ExecutorInfo[];
    const { container } = await mountPage([READY, NEEDS], vi.fn(), executors);
    const text = container.textContent ?? '';
    // /executors 是主表：NEEDS 的现货没有对应 paper 执行器，不再出现；usdm 有安装行、coinm 补空行。
    expect(container.querySelectorAll('[data-installation]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-state="new"]')).toHaveLength(1);
    expect(text).toContain('从未下载');
    // 筛选「从未下载」只剩这一行。
    const select = container.querySelector('select.dsh-invest-simulator-filter') as HTMLSelectElement;
    setSelectValue(select, 'never');
    await flush(async () => { await Promise.resolve(); });
    expect(container.querySelectorAll('[data-installation]')).toHaveLength(1);
    expect(container.querySelector('[data-installation]')?.getAttribute('data-state')).toBe('new');
  });

});
