// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情页 K 线块:VelaWorkspace 的内核、周期列表、数据库状态、失败重试。
 *
 * 不真的执行 Vela —— `createChart` 是注入口。真实 Vela 顶栏/画线/设置由 e2e 证明。
 */

import { describe, expect, test, vi } from 'vitest';
import { act } from 'react';
import type { NativeIndicatorInfo } from '@luxalgo/vela';
import {
  InstrumentDetailChart,
  defaultIndicatorsFor,
  type DetailChartHandle,
  type DetailChartOptions,
} from '../../src/client/components/instrument-detail-chart.tsx';
import type { DetailChartStateApi } from '../../src/client/detail-chart-state.ts';
import { flush, mount } from './helpers/kit.ts';

const TIMEFRAMES = ['15', '60', '240', 'D', 'W'] as const;

function fakeChart(timeframe = 'D') {
  const destroy = vi.fn();
  const setTheme = vi.fn();
  const setMarket = vi.fn(async () => {});
  const setColors = vi.fn();
  const retry = vi.fn(async () => {});
  const resize = vi.fn();
  const openSettings = vi.fn();
  const addIndicator = vi.fn();
  const getState = vi.fn(() => ({ charts: [{ timeframe }] }));
  const applyState = vi.fn();
  const setTimeframe = vi.fn(async () => {});
  const screenshot = vi.fn(() => 'data:image/png;base64,AA');
  const availableIndicators = vi.fn(async (): Promise<readonly NativeIndicatorInfo[]> => [
    { type: 'sma', title: 'Simple Moving Average', supported: true, present: false },
  ]);
  const handle: DetailChartHandle = {
    destroy, setTheme, setMarket, setColors, retry, resize,
    openSettings, addIndicator, availableIndicators, getState, applyState, setTimeframe, screenshot,
    getTimeframe: () => timeframe,
  };
  return { handle, destroy, setTheme, setMarket, setColors, retry, resize, openSettings, addIndicator, getState, applyState, setTimeframe, screenshot };
}

function stateApi(state?: unknown) {
  return {
    load: vi.fn(async () => state),
    save: vi.fn(async () => {}),
  } satisfies DetailChartStateApi;
}

function readyCreate(handle: DetailChartHandle) {
  return vi.fn((_container: HTMLElement, options: DetailChartOptions) => {
    options.onStatus?.('ready');
    options.onTimeframeChange?.(options.timeframe);
    return handle;
  });
}

describe('默认指标', () => {
  test('新图补 MA + 布林带 + RSI；旧默认 MA 只补后两个', () => {
    expect(defaultIndicatorsFor(undefined)).toEqual(['moving-average', 'bollinger-bands', 'rsi']);
    expect(defaultIndicatorsFor({ charts: [{ timeframe: 'D' }] })).toEqual([
      'moving-average', 'bollinger-bands', 'rsi',
    ]);
    expect(defaultIndicatorsFor({ charts: [{ indicators: { natives: ['moving-average'] } }] })).toEqual([
      'bollinger-bands', 'rsi',
    ]);
  });

  test('用户自己的指标组合不动（含显式清空与脚本指标）', () => {
    expect(defaultIndicatorsFor({ charts: [{ indicators: { natives: ['macd'], manifest: [] } }] })).toEqual([]);
    expect(defaultIndicatorsFor({ charts: [{ indicators: { natives: [], manifest: [] } }] })).toEqual([]);
    expect(defaultIndicatorsFor({ charts: [{ indicators: { natives: ['moving-average'], manifest: ['custom'] } }] })).toEqual([]);
    expect(defaultIndicatorsFor({ charts: [{ timeframe: 'D' }] })).toEqual(['moving-average', 'bollinger-bands', 'rsi']);
  });
});

describe('InstrumentDetailChart', () => {
  test('创建 VelaWorkspace 前显示加载;就绪后带上支持周期与数据库状态', async () => {
    const made = fakeChart();
    const createChart = readyCreate(made.handle);
    const api = stateApi(undefined);
    const view = mount(
      <InstrumentDetailChart
        symbol="binance:BTCUSDT"
        target={{ venue: 'binance', ticker: 'BTCUSDT' }}
        locale="zh"
        supportedTimeframes={TIMEFRAMES}
        stateApi={api}
        createChart={createChart}
      />,
    );
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(createChart).toHaveBeenCalledTimes(1);
    const options = createChart.mock.calls[0]?.[1] as DetailChartOptions;
    expect(options.symbol).toBe('binance:BTCUSDT');
    expect(options.timeframe).toBe('D');
    expect(options.timeframes).toEqual([...TIMEFRAMES]);
    expect(options.favoriteTimeframes).toEqual([...TIMEFRAMES]);
    expect(view.query('[data-testid="instrument-detail-chart"]')?.getAttribute('data-status')).toBe('ready');
    expect(view.query('[data-testid="instrument-detail-chart-loading"]')).toBeNull();
    view.unmount();
    expect(made.destroy).toHaveBeenCalled();
    expect(api.save).toHaveBeenCalled();
  });

  test('结构化 target 的 market 进入建图选项', async () => {
    const made = fakeChart();
    const createChart = readyCreate(made.handle);
    const view = mount(
      <InstrumentDetailChart
        symbol="binance:linear-usdt:BTCUSDT"
        target={{ venue: 'binance', ticker: 'BTCUSDT', market: 'linear-usdt' }}
        locale="zh"
        supportedTimeframes={TIMEFRAMES}
        stateApi={stateApi()}
        createChart={createChart}
      />,
    );
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    const options = createChart.mock.calls[0]?.[1] as DetailChartOptions;
    expect(options.market).toBe('linear-usdt');
    view.unmount();
  });

  test('数据库有状态时恢复它的周期,并把它作为 initialState 交给建图', async () => {
    const made = fakeChart('60');
    const createChart = readyCreate(made.handle);
    const api = stateApi({ charts: [{ timeframe: '60' }] });
    const view = mount(
      <InstrumentDetailChart symbol="binance:BTCUSDT" target={{ venue: 'binance', ticker: 'BTCUSDT' }} locale="zh" supportedTimeframes={TIMEFRAMES} stateApi={api} createChart={createChart} />,
    );
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    const options = createChart.mock.calls[0]?.[1] as DetailChartOptions;
    expect(options.timeframe).toBe('60');
    expect(options.initialState).toEqual({ charts: [{ timeframe: '60' }] });
    expect(view.query('[data-testid="instrument-detail-chart"]')?.getAttribute('data-period')).toBe('60');
    view.unmount();
  });

  test('顶栏换周期只更新 data-period,不重建图', async () => {
    const made = fakeChart();
    const createChart = readyCreate(made.handle);
    const view = mount(
      <InstrumentDetailChart symbol="binance:BTCUSDT" target={{ venue: 'binance', ticker: 'BTCUSDT' }} locale="zh" supportedTimeframes={TIMEFRAMES} stateApi={stateApi()} createChart={createChart} />,
    );
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    const options = createChart.mock.calls[0]?.[1] as DetailChartOptions;
    act(() => { options.onTimeframeChange?.('60'); });
    expect(view.query('[data-testid="instrument-detail-chart"]')?.getAttribute('data-period')).toBe('60');
    expect(createChart).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('颜色变化只调 setColors', async () => {
    const made = fakeChart();
    const createChart = readyCreate(made.handle);
    const api = stateApi();
    const view = mount(
      <InstrumentDetailChart symbol="binance:BTCUSDT" target={{ venue: 'binance', ticker: 'BTCUSDT' }} locale="zh" supportedTimeframes={TIMEFRAMES} stateApi={api} upColor="#f6465d" downColor="#0ecb81" createChart={createChart} />,
    );
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    view.rerender(
      <InstrumentDetailChart symbol="binance:BTCUSDT" target={{ venue: 'binance', ticker: 'BTCUSDT' }} locale="zh" supportedTimeframes={TIMEFRAMES} stateApi={api} upColor="#0ecb81" downColor="#f6465d" createChart={createChart} />,
    );
    await flush(async () => { await Promise.resolve(); });
    expect(made.setColors).toHaveBeenLastCalledWith('#0ecb81', '#f6465d');
    view.unmount();
  });

  test('失败给可重试说明,重试再建一次', async () => {
    const made = fakeChart();
    const createChart = vi.fn()
      .mockImplementationOnce(() => { throw new Error('上游不可用'); })
      .mockImplementationOnce((_container: HTMLElement, options: DetailChartOptions) => {
        options.onStatus?.('ready');
        return made.handle;
      });
    const view = mount(
      <InstrumentDetailChart symbol="binance:BTCUSDT" target={{ venue: 'binance', ticker: 'BTCUSDT' }} locale="zh" supportedTimeframes={TIMEFRAMES} stateApi={stateApi()} createChart={createChart} />,
    );
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(view.query('[data-testid="instrument-detail-chart-error"]')?.textContent).toContain('上游不可用');
    act(() => {
      (view.query('[data-testid="instrument-detail-chart-retry"]') as HTMLButtonElement).click();
    });
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(createChart).toHaveBeenCalledTimes(2);
    expect(view.query('[data-testid="instrument-detail-chart-error"]')).toBeNull();
    view.unmount();
  });

  test('空 bars 给空态', async () => {
    const made = fakeChart();
    const createChart = vi.fn((_container: HTMLElement, options: DetailChartOptions) => {
      options.onStatus?.('empty');
      return made.handle;
    });
    const view = mount(
      <InstrumentDetailChart symbol="binance:BTCUSDT" target={{ venue: 'binance', ticker: 'BTCUSDT' }} locale="zh" supportedTimeframes={TIMEFRAMES} stateApi={stateApi()} createChart={createChart} />,
    );
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(view.query('[data-testid="instrument-detail-chart-empty"]')?.textContent).toContain('还没有 K 线');
    view.unmount();
  });

  test('隐藏容器里建出的图在首次可见时补一次历史请求', async () => {
    const made = fakeChart();
    const createChart = vi.fn(() => made.handle);
    const api = stateApi();
    const view = mount(
      <InstrumentDetailChart symbol="binance:BTCUSDT" target={{ venue: 'binance', ticker: 'BTCUSDT' }} locale="zh" supportedTimeframes={TIMEFRAMES} stateApi={api} createChart={createChart} visible={false} />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(createChart).toHaveBeenCalledTimes(1);
    expect(made.retry).not.toHaveBeenCalled();
    view.rerender(
      <InstrumentDetailChart symbol="binance:BTCUSDT" target={{ venue: 'binance', ticker: 'BTCUSDT' }} locale="zh" supportedTimeframes={TIMEFRAMES} stateApi={api} createChart={createChart} visible />,
    );
    await flush(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(made.retry).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('workspace 状态变化写回数据库', async () => {
    const made = fakeChart();
    const createChart = vi.fn((_container: HTMLElement, options: DetailChartOptions) => {
      options.onStatus?.('ready');
      options.onStateChange?.({ charts: [{ timeframe: 'D', priceStyle: 'line' }] });
      return made.handle;
    });
    const api = stateApi();
    const view = mount(
      <InstrumentDetailChart symbol="binance:BTCUSDT" target={{ venue: 'binance', ticker: 'BTCUSDT' }} locale="zh" supportedTimeframes={TIMEFRAMES} stateApi={api} createChart={createChart} />,
    );
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(api.save).toHaveBeenCalledWith('binance', 'BTCUSDT', undefined, { charts: [{ timeframe: 'D', priceStyle: 'line' }] });
    view.unmount();
  });
});
