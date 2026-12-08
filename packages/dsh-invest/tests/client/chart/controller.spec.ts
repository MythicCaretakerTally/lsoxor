// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `ChartController` 端口 + 假实现。
 *
 * 假实现是端口的示例实现:这里的用例既钉住「端口能表达什么」,也钉住 jsdom 里
 * 唯一可用的那个实现的行为 —— 后续动作与画线同步的用例全部建立在它上面。
 * @module tests/client/chart/controller
 */

import { describe, expect, it, vi } from 'vitest';
import type {
  ChartController,
  ChartState,
  ChartStatus,
} from '../../../src/client/chart/controller.ts';
import type { Drawing, Study } from '../../../src/shared/document.ts';
import type { IndicatorBar, IndicatorOutput } from '../../../src/shared/indicator/engine.ts';
import { createFakeController } from './fake.ts';

/** 一根 bar。 */
const BAR: IndicatorBar = { time: 1_700_000_000_000, open: 1, high: 2, low: 0.5, close: 1.5 };

/** 一段画线。 */
const DRAWING: Drawing = {
  id: 'd1',
  type: 'trend',
  points: [{ time: 1_700_000_000_000, price: 1.5 }],
};

describe('ChartController 假实现', () => {
  it('实现端口:初始状态含 symbol/timeframe/bars/drawings', () => {
    const controller = createFakeController({
      symbol: 'BINANCE:ETHUSDT',
      timeframe: '240',
      bars: [BAR],
      drawings: [DRAWING],
      studies: [],
    });
    // 编译期就已经证明它满足端口;这里的断言把运行期的形状也钉住。
    const port: ChartController = controller;
    const state: ChartState = port.getState();
    expect(state.symbol).toBe('BINANCE:ETHUSDT');
    expect(state.timeframe).toBe('240');
    expect(state.bars).toEqual([BAR]);
    expect(state.drawings).toEqual([DRAWING]);
    expect(state.studies).toEqual([]);
  });

  it('缺省状态是默认标的/周期与空 bars', () => {
    const state = createFakeController().getState();
    expect(state.symbol).toBe('BINANCE:BTCUSDT');
    expect(state.timeframe).toBe('60');
    expect(state.bars).toEqual([]);
    expect(state.drawings).toEqual([]);
  });

  it('mount 记录元素;第二次 mount 抛错', () => {
    const controller = createFakeController();
    const first = document.createElement('div');
    const second = document.createElement('div');
    controller.mount(first);
    expect(controller.calls.mount).toEqual([first]);
    expect(() => { controller.mount(second); }).toThrow(/已挂载/);
    expect(controller.calls.mount).toEqual([first]);
  });

  it('destroy 幂等;卸载后可以重新 mount', () => {
    const controller = createFakeController();
    controller.mount(document.createElement('div'));
    controller.destroy();
    expect(() => { controller.destroy(); }).not.toThrow();
    expect(controller.calls.destroy).toBe(2);
    expect(() => { controller.mount(document.createElement('div')); }).not.toThrow();
    expect(controller.calls.mount).toHaveLength(2);
  });

  it('从没 mount 过就 destroy:也清监听,且之后 emit 不改状态', () => {
    const controller = createFakeController();
    const onDrawings = vi.fn();
    const onStatus = vi.fn();
    controller.onDrawingsChange(onDrawings);
    controller.onStatus(onStatus);
    controller.destroy();
    controller.emitDrawings([DRAWING]);
    controller.emitStatus({ kind: 'loading' });
    expect(onDrawings).not.toHaveBeenCalled();
    expect(onStatus).not.toHaveBeenCalled();
    expect(controller.drawings()).toEqual([]);
  });

  it('destroy 之后 emit 不再送达(订阅被清掉),也不改快照', () => {
    const controller = createFakeController();
    const onDrawings = vi.fn();
    const onStatus = vi.fn();
    controller.onDrawingsChange(onDrawings);
    controller.onStatus(onStatus);
    controller.mount(document.createElement('div'));
    controller.destroy();
    controller.emitDrawings([DRAWING]);
    controller.emitStatus({ kind: 'loading' });
    expect(onDrawings).not.toHaveBeenCalled();
    expect(onStatus).not.toHaveBeenCalled();
  });

  it('getState 返回快照:改返回值(含嵌套对象)不影响控制器内部', () => {
    const study: Study = {
      id: 's_1_0',
      language: 'pine',
      visible: true,
      title: 'EMA',
      source: 'plot(1)',
      inputs: { length: 20 },
    };
    const controller = createFakeController({ bars: [BAR], drawings: [DRAWING], studies: [study] });
    const snapshot = controller.getState();
    snapshot.symbol = 'MUTATED';
    snapshot.bars.push({ ...BAR, time: 2 });
    snapshot.drawings.push({ ...DRAWING, id: 'd2' });
    snapshot.drawings[0]!.points[0]!.price = 99;
    snapshot.drawings[0]!.style = { color: 'red' };
    snapshot.studies!.push(study);
    snapshot.studies![0]!.inputs = { length: 1 };
    expect(controller.getState()).toEqual({
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      bars: [BAR],
      drawings: [DRAWING],
      studies: [study],
    });
  });

  it('setSymbol / setTimeframe 记录并更新状态', () => {
    const controller = createFakeController();
    void controller.setSymbol({ venue: 'BINANCE', ticker: 'SOLUSDT' });
    void controller.setTimeframe('15');
    expect(controller.calls.setSymbol).toEqual(['BINANCE:SOLUSDT']);
    expect(controller.calls.setTimeframe).toEqual(['15']);
    expect(controller.getState().symbol).toBe('BINANCE:SOLUSDT');
    expect(controller.getState().timeframe).toBe('15');
  });

  it('runScript 记录 source 与 opts,返回配置的产出', async () => {
    const output: IndicatorOutput = { plots: [{ title: 'close', values: [1, 2] }] };
    const controller = createFakeController({ output });
    const produced = await controller.runScript('plot(close)', { last: 5 });
    expect(produced).toBe(output);
    expect(controller.calls.runScript).toEqual([{ source: 'plot(close)', opts: { last: 5 } }]);
  });

  it('runScript 缺省产出空 plots;无 opts 时不记录 opts 字段', async () => {
    const controller = createFakeController();
    await expect(controller.runScript('plot(close)')).resolves.toEqual({ plots: [] });
    expect(controller.calls.runScript).toEqual([{ source: 'plot(close)' }]);
  });

  it('runScript 可以按脚本内容改变产出(onRun)', async () => {
    const controller = createFakeController({
      onRun: async (source) => ({ plots: [{ title: source, values: [] }] }),
    });
    const output = await controller.runScript('ema(20)');
    expect(output.plots[0]?.title).toBe('ema(20)');
  });

  it('addStudy 追加到 studies 并记录', async () => {
    const controller = createFakeController();
    const study = {
      id: 's_1_0',
      language: 'pine',
      visible: true,
      title: 'EMA',
      source: 'plot(ema(close, 20))',
      inputs: {},
    };
    await controller.addStudy(study);
    expect(controller.calls.addStudy).toEqual([study]);
    expect(controller.getState().studies).toEqual([study]);
    await controller.addStudy({ ...study, id: 's_2_1' });
    expect(controller.getState().studies).toHaveLength(2);
  });

  it('onDrawingsChange 在 emitDrawings 时收到画线;取消订阅后不再收到', () => {
    const controller = createFakeController();
    const seen: Drawing[][] = [];
    const off = controller.onDrawingsChange((drawings) => { seen.push(drawings); });
    controller.emitDrawings([DRAWING]);
    expect(seen).toEqual([[DRAWING]]);
    expect(controller.drawings()).toEqual([DRAWING]);
    off();
    controller.emitDrawings([]);
    expect(seen).toHaveLength(1);
  });

  it('onStatus 收到状态;取消订阅后不再收到', () => {
    const controller = createFakeController();
    const seen: ChartStatus[] = [];
    const off = controller.onStatus((status) => { seen.push(status); });
    const ready: ChartStatus = { kind: 'ready', bars: 1 };
    controller.emitStatus({ kind: 'loading' });
    controller.emitStatus(ready);
    expect(seen).toEqual([{ kind: 'loading' }, ready]);
    off();
    controller.emitStatus({ kind: 'unresolved', symbol: 'X' });
    expect(seen).toHaveLength(2);
  });

  it('setDrawings 铺画线但不触发 onChange(否则读入会被写回去)', () => {
    const controller = createFakeController();
    const onDrawings = vi.fn();
    controller.onDrawingsChange(onDrawings);
    controller.setDrawings([DRAWING]);
    expect(controller.calls.setDrawings).toEqual([[DRAWING]]);
    expect(controller.drawings()).toEqual([DRAWING]);
    expect(onDrawings).not.toHaveBeenCalled();
  });

  it('setBars 换一批数据;retry 记录次数', () => {
    const controller = createFakeController();
    controller.setBars([BAR]);
    expect(controller.getState().bars).toEqual([BAR]);
    controller.retry();
    controller.retry();
    expect(controller.calls.retry).toBe(2);
  });
});
