// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * detail.chart.* 动作:只经由当前详情图端口运行,不碰 chart.json。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InvestAction } from '../../src/shared/actions.ts';
import {
  registerDetailChartActions,
  type DetailChartActionPort,
} from '../../src/client/detail-chart-actions.ts';

const actions: InvestAction[] = [];
let dispose: (() => void) | undefined;
let currentPort: DetailChartActionPort | undefined;
const registry = {
  register(action: InvestAction) { actions.push(action); return () => { /* 不回收 */ }; },
  get(name: string) { return actions.find((action) => action.name === name); },
} as never;

function portOf(overrides: Partial<DetailChartActionPort> = {}): DetailChartActionPort {
  return {
    screenshot: () => 'data:image/png;base64,AA',
    getState: () => ({ charts: [{ timeframe: 'D' }] }),
    getTimeframe: () => 'D',
    setTimeframe: vi.fn(async () => {}),
    setSymbol: vi.fn(async () => {}),
    ...overrides,
  };
}

afterEach(() => {
  dispose?.();
  dispose = undefined;
  currentPort = undefined;
  actions.splice(0);
});

describe('detail.chart actions', () => {
  it('注册 screenshot/get_state/set_timeframe/set_symbol', () => {
    dispose = registerDetailChartActions(registry, () => currentPort);
    expect(actions.map((action) => action.name)).toEqual([
      'detail.chart.screenshot',
      'detail.chart.get_state',
      'detail.chart.set_symbol',
      'detail.chart.set_timeframe',
    ]);
  });

  it('没有详情图时抛 ui-not-ready', async () => {
    dispose = registerDetailChartActions(registry, () => currentPort);
    const shot = actions.find((action) => action.name === 'detail.chart.screenshot')!;
    await expect(shot.run({})).rejects.toMatchObject({ code: 'ui-not-ready' });
  });

  it('截图/读状态/换周期/换标的走当前端口', async () => {
    const port = portOf();
    currentPort = port;
    dispose = registerDetailChartActions(registry, () => currentPort);
    const byName = new Map(actions.map((action) => [action.name, action]));
    await expect(byName.get('detail.chart.screenshot')!.run({})).resolves.toEqual({ dataUrl: 'data:image/png;base64,AA' });
    await expect(byName.get('detail.chart.get_state')!.run({})).resolves.toEqual({ state: { charts: [{ timeframe: 'D' }] } });
    await byName.get('detail.chart.set_timeframe')!.run({ timeframe: '60' });
    expect(port.setTimeframe).toHaveBeenCalledWith('60');
    await byName.get('detail.chart.set_symbol')!.run({ venue: 'binance', ticker: 'BTCUSDT' });
    expect(port.setSymbol).toHaveBeenCalledWith({ venue: 'binance', ticker: 'BTCUSDT' });
  });
});
