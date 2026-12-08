// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 成分股 tab：指数走 `instrument:index-constituents` 场景（选源在后端），
 * 板块走 dataset；权重、滚动加载、点行切标的都在客户端。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { DetailContext, InvestDataApi } from 'dsh-invest/client/service';
import { ConstituentsTab } from '../../../src/client/detail-tabs/index-constituents.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { flush, mount, settle, type Mounted } from '../helpers/kit.ts';

/** 测试夹具：按 id 补齐详情 target 的结构字段。 */
function targetOf(instrumentId: string) {
  const [venue = '', ...rest] = instrumentId.split(':');
  return { instrumentId, venue, ticker: rest.join(':') };
}


let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const CSI = {
  index: '000300',
  asOf: '2026-11-19',
  source: 'csi',
  rows: [
    { code: '600519', name: '贵州茅台', exchange: '上海证券交易所', weightPercent: 0.5 },
    { code: '000001', name: '平安银行', exchange: '深圳证券交易所', weightPercent: 0.3 },
  ],
};

const BOARD = {
  board: 'BK0475',
  rows: [{ code: '601288', name: '农业银行', market: 1 }],
};

type Behavior = { kind: 'ready'; data: unknown; source?: string } | { kind: 'empty' } | { kind: 'error' };

function fakeData(behaviors: Record<string, Behavior>) {
  const calls = new Map<string, number>();
  const params = new Map<string, unknown[]>();
  const api = {
    subscribe(id: string, nextParams: unknown, onData: (frame: unknown) => void, onError?: (error: unknown) => void, onStatus?: (status: string) => void) {
      calls.set(id, (calls.get(id) ?? 0) + 1);
      const seen = params.get(id) ?? [];
      seen.push(nextParams);
      params.set(id, seen);
      onStatus?.('live');
      const behavior = behaviors[id] ?? { kind: 'error' };
      if (behavior.kind === 'error') onError?.({ code: 'upstream-error', message: id });
      else if (behavior.kind === 'empty') onData({ data: null, asOf: 1 });
      else onData({ data: behavior.data, asOf: 1, ...(behavior.source === undefined ? {} : { source: behavior.source }) });
      return () => {};
    },
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    // 场景面与 dataset 面共用同一套行为表：tab 只认 id。
    scene: {
      subscribe(id: string, nextParams: unknown, onData: (frame: unknown) => void, onError?: (error: unknown) => void, onStatus?: (status: string) => void) {
        return api.subscribe(id, nextParams, onData, onError, onStatus);
      },
      refresh: vi.fn(),
      peek: () => undefined,
    },
  } as unknown as InvestDataApi;
  return {
    api,
    calls: (id: string) => calls.get(id) ?? 0,
    paramsOf: (id: string) => params.get(id) ?? [],
  };
}

function context(instrumentId: string) {
  const openSymbol = vi.fn();
  const ctx = { target: targetOf(instrumentId), openSymbol } as unknown as DetailContext;
  return { ctx, openSymbol };
}

function tab(data: InvestDataApi, instrumentId: string, open = vi.fn(), warm = false) {
  return createElement(ConstituentsTab, {
    ctx: { target: targetOf(instrumentId), openSymbol: open, warm } as unknown as DetailContext,
    deps: { data, localeSource: createLocaleSource() },
  });
}

describe('market:constituents', () => {
  it('指数只订阅场景；权重来自载荷，官方口径来自帧上的 source', async () => {
    const fake = fakeData({
      'instrument:index-constituents': {
        kind: 'ready',
        data: {
          index: '000300',
          rows: [
            { code: '600519', name: '贵州茅台', exchange: '上海证券交易所', weightPercent: 0.5 },
            { code: '000001', name: '平安银行', exchange: '深圳证券交易所', weightPercent: 0.3 },
          ],
        },
        source: 'cnindex:csi-constituents',
      },
    });
    const open = vi.fn();
    mounted = mount(tab(fake.api, 'eastmoney.index:000300', open));
    await settle();
    expect(fake.calls('instrument:index-constituents')).toBe(1);
    // 客户端不再自己按顺序试 5 家源。
    expect(fake.calls('eastmoney:index-constituents')).toBe(0);
    expect(fake.calls('cnindex:csi-constituents')).toBe(0);
    expect(fake.paramsOf('instrument:index-constituents')).toEqual([{ index: '000300' }]);

    const root = mounted.query('[data-testid="market-constituents"]');
    expect(root?.textContent).toContain('2 constituents');
    expect(root?.textContent).toContain('0.50%');
    expect(root?.textContent).toContain('official');

    await flush(() => {
      (mounted!.query('[data-testid="market-constituent"]') as HTMLElement | null)?.click();
    });
    expect(open).toHaveBeenCalledWith({ venue: 'tencent', ticker: 'sh600519' });
  });

  it('场景回空帧就是空态，客户端不再换成另一家', async () => {
    const fake = fakeData({ 'instrument:index-constituents': { kind: 'empty' } });
    mounted = mount(tab(fake.api, 'tencent:sh000300'));
    await settle();
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
    expect(fake.calls('instrument:index-constituents')).toBe(1);
  });

  it('场景全部候选没配好：说「需要配置」，不画成加载失败', async () => {
    const subscribe = (_id: string, _params: unknown, _onData: unknown, onError?: (error: unknown) => void) => {
      onError?.({ code: 'unconfigured', message: 'no token' });
      return () => {};
    };
    const fake = fakeData({});
    (fake.api as unknown as { scene: { subscribe: typeof subscribe } }).scene.subscribe = subscribe;
    mounted = mount(tab(fake.api, 'eastmoney.index:000300'));
    await settle();
    expect(mounted.text()).toContain(DICT_EN['state.unconfigured']);
  });

  it('板块 target 只订阅 board-members', async () => {
    const fake = fakeData({
      'instrument:board-members': { kind: 'ready', data: BOARD },
    });
    mounted = mount(tab(fake.api, 'eastmoney.board:BK0475'));
    await settle();
    expect(mounted.text()).toContain('农业银行');
    expect(fake.calls('instrument:board-members')).toBe(1);
    expect(fake.calls('eastmoney:index-constituents')).toBe(0);
  });

  it('大名单滚动加载：每次多放 100 行，直到全部', async () => {
    const rows = Array.from({ length: 250 }, (_, at) => ({
      code: String(600000 + at), name: `股票${at}`, market: 1,
    }));
    const fake = fakeData({
      'instrument:index-constituents': { kind: 'ready', data: { index: '000001', rows } },
    });
    mounted = mount(tab(fake.api, 'eastmoney.index:000001'));
    await settle();
    expect(mounted.queryAll('[data-testid="market-constituent"]')).toHaveLength(100);
    expect(mounted.query('[data-testid="market-constituent-more"]')).not.toBeNull();
    expect(mounted.query('.dsh-invest-market-constituent-rank')?.textContent).toBe('1');

    await flush(() => { (mounted!.query('[data-testid="market-constituent-more"]') as HTMLElement).click(); });
    expect(mounted.queryAll('[data-testid="market-constituent"]')).toHaveLength(200);
    expect(mounted.queryAll('.dsh-invest-market-constituent-rank').at(-1)?.textContent).toBe('200');

    await flush(() => { (mounted!.query('[data-testid="market-constituent-more"]') as HTMLElement).click(); });
    expect(mounted.queryAll('[data-testid="market-constituent"]')).toHaveLength(250);
    expect(mounted.queryAll('.dsh-invest-market-constituent-rank').at(-1)?.textContent).toBe('250');
    expect(mounted.query('[data-testid="market-constituent-more"]')).toBeNull();
  });

  it('哨兵进入底部预取范围时自动加载下一块', async () => {
    type ObserverRecord = {
      callback: IntersectionObserverCallback;
      disconnect(): void;
    };
    const observers: ObserverRecord[] = [];
    class FakeIntersectionObserver {
      readonly callback: IntersectionObserverCallback;

      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback;
        observers.push(this);
      }

      observe(): void { /* 测试里手动触发 */ }

      disconnect(): void { /* 无资源 */ }

      unobserve(): void { /* 无资源 */ }

      takeRecords(): IntersectionObserverEntry[] { return []; }

      readonly root = null;
      readonly rootMargin = '';
      readonly thresholds = [];
    }
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    try {
      const rows = Array.from({ length: 250 }, (_, at) => ({
        code: String(600000 + at), name: `股票${at}`, market: 1,
      }));
      const fake = fakeData({
        'instrument:index-constituents': { kind: 'ready', data: { index: '000001', rows } },
      });
      mounted = mount(tab(fake.api, 'eastmoney.index:000001'));
      await settle();
      expect(mounted.queryAll('[data-testid="market-constituent"]')).toHaveLength(100);
      const last = observers.at(-1);
      expect(last).toBeDefined();
      await flush(() => {
        last?.callback([{ isIntersecting: true } as IntersectionObserverEntry], last as unknown as IntersectionObserver);
      });
      expect(mounted.queryAll('[data-testid="market-constituent"]')).toHaveLength(200);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('滚动到下一块时，行情订阅只换成可见的这 100 只', async () => {
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => { /* 同步回调，无资源 */ });
    try {
      const rows = Array.from({ length: 250 }, (_, at) => ({
        code: String(600000 + at), name: `股票${at}`, market: 1,
      }));
      const fake = fakeData({
        'instrument:index-constituents': { kind: 'ready', data: { index: '000001', rows } },
      });
      mounted = mount(tab(fake.api, 'eastmoney.index:000001'));
      await settle();
      // 先放到第二块，否则 quote window 不会越过第一块。
      await flush(() => { (mounted!.query('[data-testid="market-constituent-more"]') as HTMLElement).click(); });
      const list = mounted.query('.dsh-invest-market-constituent-list') as HTMLElement;
      list.getBoundingClientRect = () => ({ top: -2500 } as DOMRect);
      await flush(() => { window.dispatchEvent(new Event('scroll')); });
      expect(fake.paramsOf('instrument:constituent-quotes').at(-1)).toEqual({
        symbols: rows.slice(100, 200).map((row) => `sh${row.code}`).join(','),
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('可见块的报价来自 tencent:quotes；一块只订阅一次', async () => {
    const fake = fakeData({
      'instrument:index-constituents': { kind: 'ready', data: CSI },
      'instrument:constituent-quotes': {
        kind: 'ready',
        data: {
          quotes: [{
            symbol: 'sh600519',
            price: 1500,
            previousClose: 1490,
            open: 1495,
            high: 1510,
            low: 1488,
            change: 10,
            changePct: 0.67,
            amount: 123456789,
            marketTime: '2026-11-18 10:00:00',
          }],
          unavailable: ['sz000001'],
        },
      },
    });
    mounted = mount(tab(fake.api, 'eastmoney.index:000300'));
    await settle();
    expect(mounted.text()).toContain('1,500.00');
    expect(mounted.text()).toContain('+0.67%');
    expect(fake.paramsOf('instrument:constituent-quotes')).toEqual([{ symbols: 'sh600519,sz000001' }]);
    expect(fake.calls('instrument:constituent-quotes')).toBe(1);
  });

  it('预热（warm）只取名单，不订可见块的批量报价；切过去后才挂报价', async () => {
    const fake = fakeData({
      'instrument:index-constituents': { kind: 'ready', data: CSI },
      'instrument:constituent-quotes': { kind: 'ready', data: { quotes: [], unavailable: [] } },
    });
    mounted = mount(tab(fake.api, 'eastmoney.index:000300', vi.fn(), true));
    await settle();
    expect(fake.calls('instrument:index-constituents')).toBe(1);
    expect(fake.calls('instrument:constituent-quotes')).toBe(0);

    // 变成当前 tab：报价这一层才挂上。
    mounted.rerender(tab(fake.api, 'eastmoney.index:000300', vi.fn(), false));
    await settle();
    expect(fake.calls('instrument:constituent-quotes')).toBe(1);
  });

  it('北交所成员用 bj 前缀打开，不被推成深市', async () => {
    const fake = fakeData({
      'instrument:index-constituents': {
        kind: 'ready',
        data: {
          index: '899050',
          rows: [
            { code: '832000', name: '北交所样本', exchange: '北京证券交易所' },
            { code: '430047', name: '北交所样本二' },
          ],
        },
      },
    });
    const open = vi.fn();
    mounted = mount(tab(fake.api, 'eastmoney.index:899050', open));
    await settle();
    const rows = mounted.queryAll('[data-testid="market-constituent"]');
    await flush(() => { (rows[0] as HTMLElement | undefined)?.click(); });
    await flush(() => { (rows[1] as HTMLElement | undefined)?.click(); });
    expect(open).toHaveBeenNthCalledWith(1, { venue: 'tencent', ticker: 'bj832000' });
    expect(open).toHaveBeenNthCalledWith(2, { venue: 'tencent', ticker: 'bj430047' });
    expect(mounted.text()).toContain(DICT_EN['constituents.bj']);
  });

  it('大名单可按名称/代码过滤；过滤后仍显示原始名次', async () => {
    const rows = Array.from({ length: 250 }, (_, at) => ({
      code: String(600000 + at), name: `股票${at}`, market: 1,
    }));
    const fake = fakeData({
      'instrument:index-constituents': { kind: 'ready', data: { index: '000001', rows } },
    });
    mounted = mount(tab(fake.api, 'eastmoney.index:000001'));
    await settle();
    const search = mounted.query('[data-testid="market-constituent-search"]') as HTMLInputElement | null;
    expect(search).not.toBeNull();
    await flush(() => { typeInto(search as HTMLInputElement, '股票249'); });
    expect(mounted.queryAll('[data-testid="market-constituent"]')).toHaveLength(1);
    expect(mounted.text()).toContain('股票249');
    expect(mounted.query('.dsh-invest-market-constituent-rank')?.textContent).toBe('250');
    await flush(() => { typeInto(search as HTMLInputElement, '不存在的代码'); });
    expect(mounted.queryAll('[data-testid="market-constituent"]')).toHaveLength(0);
    expect(mounted.text()).toContain(DICT_EN['constituents.noMatch']);
  });

  it('小名单不画搜索框', async () => {
    const fake = fakeData({
      'instrument:index-constituents': { kind: 'ready', data: CSI },
    });
    mounted = mount(tab(fake.api, 'eastmoney.index:000300'));
    await settle();
    expect(mounted.query('[data-testid="market-constituent-search"]')).toBeNull();
  });

  it('整页详情里点行压进页面栈，而不是原地换 target', async () => {
    const fake = fakeData({
      'instrument:index-constituents': { kind: 'ready', data: CSI },
    });
    const open = vi.fn();
    const openInstrument = vi.fn();
    mounted = mount(createElement(ConstituentsTab, {
      ctx: {
        target: targetOf('eastmoney.index:000300'),
        variant: 'page',
        openSymbol: open,
      } as unknown as DetailContext,
      deps: { data: fake.api, localeSource: createLocaleSource(), openInstrument },
    }));
    await settle();
    await flush(() => {
      (mounted!.query('[data-testid="market-constituent"]') as HTMLElement | null)?.click();
    });
    expect(openInstrument).toHaveBeenCalledWith({
      venue: 'tencent',
      ticker: 'sh600519',
      name: '贵州茅台',
      template: 'stock',
      assetClass: 'stock',
    });
    expect(open).not.toHaveBeenCalled();
  });

  it('浮层里没有页面栈：退回原地换标的', async () => {
    const fake = fakeData({
      'instrument:index-constituents': { kind: 'ready', data: CSI },
    });
    const open = vi.fn();
    const openInstrument = vi.fn();
    mounted = mount(createElement(ConstituentsTab, {
      ctx: {
        target: targetOf('eastmoney.index:000300'),
        variant: 'pane',
        openSymbol: open,
      } as unknown as DetailContext,
      deps: { data: fake.api, localeSource: createLocaleSource(), openInstrument },
    }));
    await settle();
    await flush(() => {
      (mounted!.query('[data-testid="market-constituent"]') as HTMLElement | null)?.click();
    });
    expect(open).toHaveBeenCalledWith({ venue: 'tencent', ticker: 'sh600519' });
    expect(openInstrument).not.toHaveBeenCalled();
  });

  it('非指数 target 给出可断言说明', () => {
    mounted = mount(tab(fakeData({}).api, 'tencent:600519'));
    expect(mounted.text()).toContain(DICT_EN['constituents.notIndex']);
  });
});

/** React 受控输入：绕开 value 追踪，走原生 setter 再派发 input。 */
function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
