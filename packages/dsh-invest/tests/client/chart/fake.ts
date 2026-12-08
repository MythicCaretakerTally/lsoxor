// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `ChartController` 端口的测试用假实现。
 *
 * 它是端口的**示例实现**:jsdom 里没有 Vela,而计划 04 之后的动作、画线同步与首屏
 * 都只依赖端口 —— 所以「端口是否够用」首先由这份假实现回答。真实现
 * (`vela-controller.ts`) 在计划 04 的后半段才出现,它必须能替换掉这里而不改调用点。
 *
 * 记录的是**调用**(谁在什么顺序上被调),不是渲染结果。emit 系列是「用户/数据源
 * 那边发生了事」的入口:只有它们会触发订阅者。
 *
 * @module tests/client/chart/fake
 */

import { velaSymbolOf } from '../../../src/shared/invest/identity.ts';

import type {
  ChartController,
  ChartState,
  ChartStatus,
} from '../../../src/client/chart/controller.ts';
import type { Drawing, Study } from '../../../src/shared/document.ts';
import type { IndicatorBar, IndicatorOutput } from '../../../src/shared/indicator/engine.ts';

/** 假实现记录下来的调用。 */
export interface FakeControllerCalls {
  readonly mount: HTMLElement[];
  destroy: number;
  readonly setSymbol: string[];
  readonly setTimeframe: string[];
  readonly ensureProviders: string[][];
  readonly runScript: Array<{ source: string; opts?: { last?: number } }>;
  readonly addStudy: Study[];
  readonly removeStudy: string[];
  readonly updateStudySource: Array<[string, string]>;
  readonly setDrawings: Drawing[][];
  screenshot: number;
  retry: number;
}

/** 假实现的初始状态与行为。 */
export interface FakeControllerOptions {
  symbol?: string;
  timeframe?: string;
  bars?: IndicatorBar[];
  drawings?: Drawing[];
  studies?: Study[];
  /** `runScript` 的固定产出;缺省是空产出。 */
  output?: IndicatorOutput;
  /** 需要按脚本内容返回不同产出时覆盖 `runScript`。 */
  onRun?: (source: string, opts?: { last?: number }) => IndicatorOutput | Promise<IndicatorOutput>;
  /** 让某个画布操作拒绝:被测动作的失败路径靠它。 */
  errors?: {
    setSymbol?: Error;
    setTimeframe?: Error;
    addStudy?: Error;
  };
}

/** 深一层拷贝:调用方改快照不该改变控制器内部。 */
function snapshotOf(state: ChartState): ChartState {
  return {
    symbol: state.symbol,
    timeframe: state.timeframe,
    bars: state.bars.map((bar) => ({ ...bar })),
    drawings: state.drawings.map((drawing) => ({
      ...drawing,
      points: drawing.points.map((point) => ({ ...point })),
      ...(drawing.style === undefined ? {} : { style: { ...drawing.style } }),
    })),
    ...(state.studies === undefined
      ? {}
      : {
          studies: state.studies.map((study) => ({
            ...study,
            ...(study.inputs === undefined ? {} : { inputs: { ...study.inputs } }),
          })),
        }),
  };
}

/** 假实现。emit 入口只给测试用,不在端口上。 */
export interface FakeController extends ChartController {
  readonly calls: FakeControllerCalls;
  /** 模拟用户在图上画/删:更新状态并通知订阅者。 */
  emitDrawings(drawings: Drawing[]): void;
  /** 模拟状态行变化。 */
  emitStatus(status: ChartStatus): void;
  /** 换一批 bars(数据源到达或刷新)。 */
  setBars(bars: IndicatorBar[]): void;
}

/**
 * 造一个假控制器。
 * @param initial - 初始状态与行为。
 * @returns 端口实现 + 调用记录 + emit 入口。
 */
export function createFakeController(initial: FakeControllerOptions = {}): FakeController {
  const state: ChartState = {
    symbol: initial.symbol ?? 'BINANCE:BTCUSDT',
    timeframe: initial.timeframe ?? '60',
    bars: initial.bars ?? [],
    drawings: initial.drawings ?? [],
    ...(initial.studies === undefined ? {} : { studies: initial.studies }),
  };
  const calls: FakeControllerCalls = {
    mount: [],
    destroy: 0,
    setSymbol: [],
    setTimeframe: [],
    ensureProviders: [],
    runScript: [],
    addStudy: [],
    removeStudy: [],
    updateStudySource: [],
    setDrawings: [],
    screenshot: 0,
    retry: 0,
  };
  const drawingsListeners = new Set<(drawings: Drawing[]) => void>();
  const statusListeners = new Set<(status: ChartStatus) => void>();
  let mounted = false;
  // 还没 mount 也允许 emit(画线同步的用例不需要真的挂画布);destroy 之后到下一次
  // mount 之前不允许 —— 那时没有画布,一次 emit 只会在一个已经死掉的对象上改状态。
  let alive = true;

  const controller: FakeController = {
    calls,

    mount(element) {
      // 真实现里第二次 mount 等于把两棵画布塞进同一个容器,清理逻辑会互相拆台;
      // 与其静默只画一棵,不如让调用点立刻知道(ChartPage 的 effect 泄漏会当场红)。
      if (mounted) throw new Error('ChartController 已挂载:重复 mount 会丢前一次的订阅。');
      mounted = true;
      alive = true;
      calls.mount.push(element);
    },

    destroy() {
      calls.destroy += 1;
      // 幂等:卸载路径(effect cleanup)可能因错误边界跑两次。
      // 即使从没 mount 过也要清监听:订阅者不该比"画布已卸载"活得更久。
      mounted = false;
      alive = false;
      drawingsListeners.clear();
      statusListeners.clear();
    },

    getState: () => snapshotOf(state),

    async setSymbol(instrument) {
      const symbol = velaSymbolOf(instrument);
      calls.setSymbol.push(symbol);
      if (initial.errors?.setSymbol !== undefined) throw initial.errors.setSymbol;
      state.symbol = symbol;
    },

    async setTimeframe(timeframe) {
      calls.setTimeframe.push(timeframe);
      if (initial.errors?.setTimeframe !== undefined) throw initial.errors.setTimeframe;
      state.timeframe = timeframe;
    },

    ensureProviders(providerIds) {
      calls.ensureProviders.push([...providerIds]);
    },

    async runScript(source, opts) {
      calls.runScript.push(opts === undefined ? { source } : { source, opts });
      if (initial.onRun !== undefined) return initial.onRun(source, opts);
      return initial.output ?? { plots: [] };
    },

    activeCellId() {
      return null;
    },

    async addStudy(study) {
      calls.addStudy.push(study);
      if (initial.errors?.addStudy !== undefined) throw initial.errors.addStudy;
      state.studies = [...(state.studies ?? []), study];
    },

    async updateStudySource(id, source) {
      calls.updateStudySource.push([id, source]);
      state.studies = (state.studies ?? []).map((study) =>
        study.id === id ? { ...study, source } : study);
    },

    async removeStudy(id) {
      calls.removeStudy.push(id);
      state.studies = (state.studies ?? []).filter((study) => study.id !== id);
    },

    onDrawingsChange(callback) {
      drawingsListeners.add(callback);
      return () => { drawingsListeners.delete(callback); };
    },

    drawings: () => state.drawings,

    setDrawings(drawings) {
      calls.setDrawings.push(drawings);
      // 刻意不通知:`setDrawings` 是「把文档里的画线铺到图上」,不是用户改动。
      // 若它也触发 onDrawingsChange,文档读入会立刻被当成一次待同步的编辑写回去。
      state.drawings = drawings;
    },

    onStatus(callback) {
      statusListeners.add(callback);
      return () => { statusListeners.delete(callback); };
    },

    screenshot() {
      calls.screenshot += 1;
      return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    },

    retry() {
      calls.retry += 1;
    },

    replayBounds() { return null; },
    replayState() {
      return { active: false, playing: false, cursorTime: null, remaining: 0, nextTime: null, intervalMs: 1000 };
    },
    async replayStart() { /* 假实现 */ },
    replayStep() { /* 假实现 */ },
    replayPlay() { /* 假实现 */ },
    replayPause() { /* 假实现 */ },
    replayStop() { /* 假实现 */ },
    setReplayWatermark() { /* 假实现 */ },
    getWorkspaceState() { return undefined; },
    workspaceInstruments() { return {}; },
    workspaceInfo() { return { id: '1', label: '1', rows: 1, cols: 1, cells: 1, sync: {} }; },
    setLayout() { /* 假实现 */ },
    applyWorkspaceState() { /* 假实现 */ },
    setLayoutDefinition() { /* 假实现 */ },
    setSync() { /* 假实现 */ },

    emitDrawings(drawings) {
      if (!alive) return;
      state.drawings = drawings;
      for (const listener of [...drawingsListeners]) listener(drawings);
    },

    emitStatus(status) {
      if (!alive) return;
      for (const listener of [...statusListeners]) listener(status);
    },

    setBars(bars) {
      state.bars = bars;
    },
  };

  return controller;
}
