// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { predictionPanelAction, predictionPanelContribution } from '../../../src/client/chart/prediction-panel.ts';
import { registerHostVenue } from '../../../src/client/chart/host-provider.ts';
import type { PanelApi } from '../../../src/shared/chart-contributions/types.ts';

const rows = [
  { ticker: '561974.1', description: 'Will Vance win? · No', type: 'prediction', price: 0.62 },
  { ticker: '561974.0', description: 'Will Vance win? · Yes', type: 'prediction', price: 0.38 },
];

function apiOf(overrides: Partial<PanelApi> = {}): PanelApi {
  const setSymbolWithInstrument = vi.fn();
  const bars = vi.fn(async ({ ticker }: { ticker: string }) => [
    { time: 1, open: 0, high: 0, low: 0, close: ticker === '561974.1' ? 0.62 : 0.38 },
  ]);
  return {
    id: 'dsh-invest:prediction',
    locale: 'en',
    symbol: 'POLYMARKET:561974.1',
    instrument: { venue: 'polymarket', market: 'prediction', ticker: '561974.1', type: 'prediction' },
    timeframe: '60',
    priceStyle: 'line',
    live: false,
    market: { bars },
    marks: { add() {}, set() {}, remove() {}, clear() {}, defineGroup() {} },
    setSymbolWithInstrument,
    setTimeframe() {},
    setPriceStyle() {},
    openSymbolSearch() {},
    togglePanel() {},
    toast() {},
    onMarketChange() { return () => {}; },
    ...overrides,
  } as unknown as PanelApi;
}

beforeEach(() => {
  registerHostVenue({ id: 'polymarket', timeframes: ['60'], maxLimit: 1000, markets: [{ family: 'prediction' }] });
  registerHostVenue({ id: 'binance', timeframes: ['60'], maxLimit: 1000, markets: [{ family: 'spot' }] });
});

function flush(): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, 0); });
}

/** 一条「同事件 outcome」的目录响应。 */
function stubEventRows(list: readonly unknown[]): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, rows: list }),
  }));
  vi.stubGlobal('fetch', mock);
  return mock;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('predictionPanelContribution', () => {
  it('列出同 question 的 outcome 和价格，选中项高亮', async () => {
    stubEventRows(rows);
    const api = apiOf();
    const host = document.createElement('div');
    document.body.append(host);
    const destroy = predictionPanelContribution.mount?.(host, api) as (() => void) | undefined;
    await flush();
    const text = host.textContent ?? '';
    expect(text).toContain('Will Vance win?');
    expect(text).toContain('No');
    expect(text).toContain('0.62');
    expect(text).toContain('Yes');
    expect(text).toContain('0.38');
    expect(host.querySelector('[aria-current="true"]')?.textContent).toContain('No');
    destroy?.();
    expect(host.querySelector('.dsh-invest-prediction-root')).toBeNull();
  });

  it('点击 sibling 用结构化标的切 outcome', async () => {
    stubEventRows(rows);
    const setSymbolWithInstrument = vi.fn();
    const api = apiOf({ setSymbolWithInstrument });
    const host = document.createElement('div');
    document.body.append(host);
    const destroy = predictionPanelContribution.mount?.(host, api) as (() => void) | undefined;
    await flush();
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('.dsh-invest-prediction-row')];
    buttons.find((button) => button.textContent?.includes('Yes'))?.click();
    expect(setSymbolWithInstrument).toHaveBeenCalledWith({ venue: 'polymarket', market: 'prediction', ticker: '561974.0', type: 'prediction' });
    destroy?.();
  });

  it('非 prediction 标的不发请求，显示不支持', async () => {
    const fetchMock = stubEventRows([]);
    const api = apiOf({ symbol: 'BINANCE:BTCUSDT' });
    const host = document.createElement('div');
    document.body.append(host);
    const destroy = predictionPanelContribution.mount?.(host, api) as (() => void) | undefined;
    await flush();
    expect(host.textContent).toContain('not a prediction market');
    expect(fetchMock).not.toHaveBeenCalled();
    destroy?.();
  });
});

describe('predictionPanelAction', () => {
  it('第一次 prediction 打开，已开过不重复；离开 prediction 关闭', () => {
    expect(predictionPanelAction(true, false)).toBe('open');
    expect(predictionPanelAction(true, true)).toBe('none');
    expect(predictionPanelAction(false, true)).toBe('close');
    expect(predictionPanelAction(false, false)).toBe('none');
  });
});

describe('predictionPanelContribution：/events', () => {
  it('事件行按 eventId 列出候选，不只显示当前二元市场', async () => {
    const rows = [
      { ticker: 'a', description: 'A? · Yes', type: 'prediction', eventId: 'e1', eventTitle: 'Who wins?', outcomeIndex: 0 },
      { ticker: 'a.1', description: 'A? · No', type: 'prediction', eventId: 'e1', eventTitle: 'Who wins?', outcomeIndex: 1 },
      { ticker: 'b', description: 'B? · Yes', type: 'prediction', eventId: 'e1', eventTitle: 'Who wins?', outcomeIndex: 0 },
      { ticker: 'c', description: 'C? · Yes', type: 'prediction', eventId: 'e1', eventTitle: 'Who wins?', outcomeIndex: 0 },
    ];
    stubEventRows(rows);
    const api = apiOf({
      symbol: 'POLYMARKET:a',
      market: { bars: vi.fn(async () => [{ time: 1, open: 0, high: 0, low: 0, close: 0.4 }]) } as never,
    });
    const host = document.createElement('div');
    document.body.append(host);
    const destroy = predictionPanelContribution.mount?.(host, api) as (() => void) | undefined;
    await flush();
    expect(host.textContent).toContain('Who wins?');
    expect(host.querySelectorAll('.dsh-invest-prediction-row')).toHaveLength(3);
    destroy?.();
  });
});
