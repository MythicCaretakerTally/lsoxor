import { describe, expect, it, vi } from 'vitest';
import {
  actionApiOf,
  chartApiOf,
  createMarketApi,
  panelApiOf,
} from '../../../../src/client/chart/contributions/api.ts';

/** 一份可变的 view（模拟 Vela 的 WidgetContext：字段是 live 的）。 */
function makeView() {
  return {
    symbol: 'AA',
    timeframe: '60',
    priceStyle: 'candles',
    live: true,
    session: undefined as string | undefined,
    setTimeframe: vi.fn(),
    setPriceStyle: vi.fn(),
    openSymbolSearch: vi.fn(),
    togglePanel: vi.fn(),
    toast: vi.fn(),
  };
}

function makeMarket() {
  return {
    bars: vi.fn(async () => []),
    symbols: vi.fn(async () => []),
    symbolInfo: vi.fn(async () => undefined),
    capabilities: vi.fn(async () => ({ enumerate: true, stream: true, symbolInfo: true })),
    subscribe: vi.fn(() => () => {}),
  };
}

const marks = { add: vi.fn(), set: vi.fn(), remove: vi.fn(), clear: vi.fn(), defineGroup: vi.fn() };

/** 换标的/周期的订阅：这些用例只关心别的字段，形状在就行。 */
const marketChanges = { subscribe: (_listener: () => void) => () => {} };

const indicators = {
  supported: true,
  native: async () => [],
  handles: () => [],
  add: async () => 'h',
  remove: () => {},
};
const dialog = { open: () => () => {} };

/** 公共依赖；每个用例只关心其中一两个字段。 */
function makeDeps(overrides: Record<string, unknown> = {}) {
  return {
    locale: () => 'zh' as const,
    surface: 'chart' as const,
    indicators,
    dialog,
    market: makeMarket(),
    marks,
    marketChanges,
    instrument: () => undefined,
    setInstrument: () => undefined,
    ...overrides,
  };
}

describe('贡献 api', () => {
  it('字段是 live getter，不是构造时的快照', () => {
    const view = makeView();
    const api = chartApiOf('p:x', view, makeDeps());
    view.symbol = 'BB';
    view.timeframe = 'D';
    expect(api.symbol).toBe('BB');
    expect(api.timeframe).toBe('D');
    expect(api.id).toBe('p:x');
    expect(api.locale).toBe('zh');
    expect('setSymbol' in api).toBe(false);
  });

  it('setter 与命令透传给 view', () => {
    const view = makeView();
    const setInstrument = vi.fn();
    const api = chartApiOf('p:x', view, makeDeps({ locale: () => 'en', setInstrument }));
    api.setSymbolWithInstrument({ venue: 'p', ticker: 'X' });
    api.setTimeframe('5');
    api.setPriceStyle('area');
    api.openSymbolSearch('btc');
    api.togglePanel('dsh-invest-watchlist', true);
    api.toast('hi', 'error');
    expect(setInstrument).toHaveBeenCalledWith({ venue: 'p', ticker: 'X' });
    expect(view.setTimeframe).toHaveBeenCalledWith('5');
    expect(view.setPriceStyle).toHaveBeenCalledWith('area');
    expect(view.openSymbolSearch).toHaveBeenCalledWith('btc', undefined);
    expect(view.togglePanel).toHaveBeenCalledWith('dsh-invest-watchlist', true);
    expect(view.toast).toHaveBeenCalledWith('hi', 'error');
  });

  it('面板 api 带 headerSlot / dockStrip / setMaximized', () => {
    const view = makeView();
    const headerSlot = {} as HTMLElement;
    const undock = vi.fn();
    const dockStrip = vi.fn(() => undock);
    const setMaximized = vi.fn();
    const api = panelApiOf('p:x', view, makeDeps(), {
      headerSlot, dockStrip, setMaximized,
    });
    expect(api.headerSlot).toBe(headerSlot);
    const el = {} as HTMLElement;
    api.dockStrip(el);
    expect(dockStrip).toHaveBeenCalledWith(el);
    api.setMaximized(true);
    expect(setMaximized).toHaveBeenCalledWith(true);
  });

  it('动作 api 带 pointer，且只在给了的时候有', () => {
    const view = makeView();
    const deps = makeDeps();
    const withPointer = actionApiOf('p:x', view, deps, { price: 1, time: 2, paneKind: 'price' });
    expect(withPointer.pointer).toEqual({ price: 1, time: 2, paneKind: 'price' });
    expect(actionApiOf('p:x', view, deps).pointer).toBeUndefined();
  });

  it('market 透传到宿主适配器，失败原样 rethrow', async () => {
    const off = vi.fn();
    const provider = {
      getBars: vi.fn(async () => [{ time: 1, open: 1, high: 1, low: 1, close: 1 }]),
      readSymbols: vi.fn(async () => [{ ticker: 'AA' }]),
      getSymbolInfo: vi.fn(async () => ({ ticker: 'AA' })),
      capabilitiesFor: vi.fn(() => ({ enumerate: true, stream: false, symbolInfo: true })),
      subscribe: vi.fn(() => off),
    };
    const market = createMarketApi(() => provider, () => {});
    await expect(market.bars({ venue: 'v', ticker: 'AA', timeframe: '60', limit: 5 }))
      .resolves.toEqual([{ time: 1, open: 1, high: 1, low: 1, close: 1 }]);
    expect(provider.getBars).toHaveBeenCalledWith('AA', '60', { limit: 5 });
    await expect(market.symbols('v')).resolves.toEqual([{ ticker: 'AA' }]);
    await expect(market.symbolInfo('v', 'AA')).resolves.toEqual({ ticker: 'AA' });
    await expect(market.capabilities('v', 'AA')).resolves.toEqual({
      enumerate: true, stream: false, symbolInfo: true,
    });
    const onBar = vi.fn();
    const undo = market.subscribe({ venue: 'v', ticker: 'AA', timeframe: '60' }, onBar);
    undo();
    expect(provider.subscribe).toHaveBeenCalledWith('AA', '60', onBar, {});
    expect(off).toHaveBeenCalled();

    const boom = new Error('upstream');
    const failing = createMarketApi(() => ({
      ...provider,
      getBars: vi.fn(async () => { throw boom; }),
    }), () => {});
    await expect(failing.bars({ venue: 'v', ticker: 'AA', timeframe: '60' })).rejects.toBe(boom);
  });
});
