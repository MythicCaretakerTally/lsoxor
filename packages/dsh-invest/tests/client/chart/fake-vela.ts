// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `vela-controller.ts` 的共享替身。
 *
 * 两个地方需要它:`chart-page` 的单元用例与首屏场景用例。它们都**不能**让真 Vela
 * 进 jsdom(2MB 的图表库、WebGL、尺寸测量),而页面要观察的东西全在端口上 ——
 * 于是替身只需要是一个**可观测的端口实现**:记调用、可手动推状态/画线、按需让
 * `addStudy` 失败。
 *
 * 用 `vi.mock('…/vela-controller.ts', () => import('./fake-vela.ts'))` 挂上去;
 * 模块级账本(`fake`)在用例之间用 `reset()` 清空。
 *
 * @module tests/client/chart/fake-vela
 */

import { velaSymbolOf } from '../../../src/shared/invest/identity.ts';

import type {
  ChartController,
  ChartState,
  ChartStatus,
} from '../../../src/client/chart/controller.ts';
import type { ChartInstrument, Drawing, Study } from '../../../src/shared/document.ts';
import type { SerializedDrawing } from '@luxalgo/vela';
import type { IndicatorBar, IndicatorOutput } from '../../../src/shared/indicator/engine.ts';

/** 替身记下来的调用。 */
export interface FakeVelaCalls {
  readonly mount: HTMLElement[];
  destroy: number;
  screenshot: number;
  retry: number;
  readonly setDrawings: Drawing[][];
  readonly priceStyles: string[];
  readonly addStudy: Study[];
  readonly removeStudy: string[];
  readonly updateStudySource: Array<[string, string]>;
  readonly ensureProviders: string[][];
  replayStart: number;
  replayStep: number;
  replayPlay: number;
  replayPause: number;
  replayStop: number;
  layouts: string[];
  applied: unknown[];
  sync: Array<[string, boolean]>;
  openSymbolSearch: Array<string | undefined>;
}

/** 页面用例能读到的替身。 */
export interface FakeVelaController extends ChartController {
  readonly calls: FakeVelaCalls;
  readonly element: HTMLElement;
  readonly options: Record<string, unknown>;
  emitStatus(status: ChartStatus): void;
  emitDrawings(drawings: Drawing[]): void;
  /** 模拟 Vela 的指标事件。 */
  emitStudies(studies: Study[]): void;
  /** 模拟 Vela 的 `priceStyle:change`。 */
  emitPriceStyle(style: string): void;
  /** 模拟 Vela 的 `viewport:changed`。 */
  emitViewport(from: number, to: number): void;
  /** 模拟回放状态回调。 */
  emitReplay(state: import('../../../src/client/chart/controller.ts').ReplayViewState): void;
  /** 模拟 Vela 的 workspace 布局变化（cell 数变化）。 */
  emitWorkspaceChange(info: import('../../../src/client/chart/controller.ts').WorkspaceInfo): void;
  /** 模拟 Vela 的外观配置变化。 */
  emitConfig(config: unknown): void;
  /** 模拟 Vela 的 `market:changed`(顶栏切市场)。 */
  emitMarketChange(symbol: string, timeframe: string, instrument?: ChartInstrument): void;
}

/** 跨模块账本(mock 工厂与用例看到的是同一份)。 */
export const fake = {
  /** 造出来的控制器。 */
  created: [] as FakeVelaController[],
  /** 状态行读到的「宿主缓存 · asOf」（由用例决定有没有）。 */
  asOf: undefined as number | undefined,
  /** `getState().bars` 的返回值;`run_script`/`apply_script` 需要非空。 */
  bars: [] as IndicatorBar[],
  /** 让 `addStudy` 拒绝:验证"图上的内容没恢复"不会把整页弄挂。 */
  failAddStudy: false,
  /** `activeCellId()` 的返回值;多 cell 用例自己设。 */
  cellId: null as string | null,
  /** 让工厂本身抛错:模拟 WebGL/Canvas 不可用或 CSP 拒绝。 */
  failCreate: false,
  /** 让 `mount` 抛错:模拟"控制器造出来了、但容器挂不上"。 */
  failMount: false,
  /** 让 setSymbol 拒绝:验证切换失败有可见说明。 */
  failSetSymbol: false,
  failReplayStart: false,
  workspaceState: undefined as unknown,
  instruments: {} as Record<string, ChartInstrument>,
  replayBounds: null as { oldest: number; newest: number } | null,
  /** 清空(`beforeEach` 用)。 */
  reset(): void {
    fake.created.length = 0;
    providerIdsSeen.length = 0;
    fake.asOf = undefined;
    fake.bars = [];
    fake.failAddStudy = false;
    fake.cellId = null;
    fake.failCreate = false;
    fake.failMount = false;
    fake.failSetSymbol = false;
    fake.failReplayStart = false;
    fake.workspaceState = undefined;
    fake.instruments = {};
    fake.replayBounds = null;
  },
};

/** 最近的控制器。 */
export function lastController(): FakeVelaController {
  return fake.created.at(-1)!;
}

/** 造一个替身控制器。 */
function makeController(
  element: HTMLElement,
  options: Record<string, unknown>,
): FakeVelaController {
  const calls: FakeVelaCalls = {
    mount: [],
    destroy: 0,
    screenshot: 0,
    retry: 0,
    setDrawings: [],
    priceStyles: [],
    addStudy: [],
    removeStudy: [],
    updateStudySource: [],
    ensureProviders: [],
    replayStart: 0,
    replayStep: 0,
    replayPlay: 0,
    replayPause: 0,
    replayStop: 0,
    layouts: [],
    applied: [],
    sync: [],
    openSymbolSearch: [],
  };
  const statusListeners = new Set<(status: ChartStatus) => void>();
  let replayState = {
    active: false, playing: false, cursorTime: null as number | null,
    remaining: 0, nextTime: null as number | null, intervalMs: 1000,
  };
  const drawingListeners = new Set<(drawings: Drawing[]) => void>();
  const state: ChartState = {
    symbol: String(options['symbol'] ?? 'BINANCE:BTCUSDT'),
    timeframe: String(options['timeframe'] ?? '60'),
    bars: fake.bars,
    drawings: [],
  };

  const controller: FakeVelaController = {
    element,
    options,
    calls,

    mount(target) {
      if (fake.failMount) throw new Error('Canvas 挂不上');
      calls.mount.push(target);
    },

    destroy() {
      calls.destroy += 1;
      statusListeners.clear();
      drawingListeners.clear();
    },

    getState: () => ({ ...state, bars: fake.bars }),

    async setSymbol(instrument) {
      if (fake.failSetSymbol) throw new Error('交易所拒绝了这个标的');
      state.symbol = velaSymbolOf(instrument);
    },

    async setTimeframe(timeframe) {
      state.timeframe = timeframe;
    },

    setPriceStyle(style) {
      calls.priceStyles.push(style);
    },

    ensureProviders(providerIds) {
      calls.ensureProviders.push([...providerIds]);
    },

    async runScript(): Promise<IndicatorOutput> {
      return { plots: [] };
    },

    activeCellId() {
      return fake.cellId;
    },

    async addStudy(study) {
      if (fake.failAddStudy) throw new Error('画布拒绝了这条指标');
      calls.addStudy.push(study);
      /*
       * 真实控制器的 `getState()` 带图上的指标(页面按标题去重就靠它)。替身也要
       * 跟着记,否则"同一条指标别画两遍"这条纪律在测试里永远不会被触发。
       */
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
      drawingListeners.add(callback);
      return () => { drawingListeners.delete(callback); };
    },

    drawings: () => state.drawings,

    setDrawings(drawings) {
      calls.setDrawings.push(drawings);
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

    openSymbolSearch(query) {
      calls.openSymbolSearch.push(query);
    },

    replayBounds() { return fake.replayBounds; },
    replayState() { return { ...replayState }; },
    async replayStart() {
      calls.replayStart += 1;
      if (fake.failReplayStart) throw new Error('回放不可用');
      replayState = { active: true, playing: false, cursorTime: 10, remaining: 2, nextTime: 20, intervalMs: 1000 };
      const report = options['onReplayChange'];
      if (typeof report === 'function') report({ ...replayState });
    },
    replayStep() {
      calls.replayStep += 1;
      replayState = { ...replayState, cursorTime: 20, remaining: 1, nextTime: 30 };
      const report = options['onReplayChange'];
      if (typeof report === 'function') report({ ...replayState });
    },
    replayPlay() {
      calls.replayPlay += 1;
      replayState = { ...replayState, playing: true };
      const report = options['onReplayChange'];
      if (typeof report === 'function') report({ ...replayState });
    },
    replayPause() {
      calls.replayPause += 1;
      replayState = { ...replayState, playing: false };
      const report = options['onReplayChange'];
      if (typeof report === 'function') report({ ...replayState });
    },
    replayStop() {
      calls.replayStop += 1;
      replayState = { active: false, playing: false, cursorTime: null, remaining: 0, nextTime: null, intervalMs: 1000 };
      const report = options['onReplayChange'];
      if (typeof report === 'function') report({ ...replayState });
    },

    setReplayWatermark() { /* 假实现 */ },
    getWorkspaceState() { return fake.workspaceState; },
    workspaceInstruments() { return fake.instruments; },
    workspaceInfo() { return { id: '1', label: '1', rows: 1, cols: 1, cells: 1, sync: {} }; },
    setLayout(id) { calls.layouts.push(String(id)); },
    applyWorkspaceState(state) { calls.applied.push(state); },
    setLayoutDefinition() { /* 假实现 */ },
    setSync(kind, enabled) { calls.sync.push([String(kind), Boolean(enabled)]); },

    emitStatus(status) {
      for (const listener of [...statusListeners]) listener(status);
    },

    emitDrawings(drawings) {
      state.drawings = drawings;
      for (const listener of [...drawingListeners]) listener(drawings);
    },

    emitStudies(studies) {
      const report = options['onStudiesChange'];
      if (typeof report === 'function') report(studies);
    },

    emitPriceStyle(style) {
      const report = options['onPriceStyleChange'];
      if (typeof report === 'function') report(style);
    },

    emitViewport(from, to) {
      const report = options['onViewportChange'];
      if (typeof report === 'function') report(from, to);
    },

    emitReplay(next) {
      const report = options['onReplayChange'];
      if (typeof report === 'function') report(next);
    },

    emitConfig(config) {
      const report = options['onConfigChange'];
      if (typeof report === 'function') report(config);
    },

    emitWorkspaceChange(info) {
      const report = options['onWorkspaceChange'];
      if (typeof report === 'function') (report as (next: unknown) => void)(info);
    },

    emitMarketChange(symbol, timeframe, instrument) {
      // 真控制器订阅 Vela 的事件再调页面给的 onMarketChange;替身直接从选项里取。
      const report = options['onMarketChange'];
      if (typeof report === 'function') {
        (report as (nextSymbol: string, nextTimeframe: string, nextInstrument?: ChartInstrument) => void)(
          symbol,
          timeframe,
          instrument,
        );
      }
    },
  };

  return controller;
}

/**
 * 替身工厂:与真 `createVelaController` 同签名。
 * @param element - 画布容器。
 * @param options - 页面传下来的选项。
 * @returns 替身控制器。
 */
export function createVelaController(
  element: HTMLElement,
  options: Record<string, unknown>,
): FakeVelaController {
  if (fake.failCreate) throw new Error('WebGL 不可用');
  const controller = makeController(element, options);
  fake.created.push(controller);
  return controller;
}

/** 替身的 provider 表(页面只把它原样转交,不解释)。 */
export function createVelaProviders(providerIds: readonly string[] = []): Record<string, () => unknown> {
  providerIdsSeen.push([...providerIds]);
  return { binance: () => ({}) };
}

/** 页面交给 `createVelaProviders` 的 provider id(断言「自定义源真的进了表」)。 */
export const providerIdsSeen: string[][] = [];

/** 替身主题(页面只把它转交给工厂)。 */
export function readDocumentTheme(): 'dark' | 'light' {
  return 'light';
}

/** 页面从 workspace 快照里读画线时用的解码(与真 `fromVela` 同形)。 */
export function fromVela(serialized: SerializedDrawing): Drawing {
  return {
    id: serialized.id,
    type: serialized.type,
    style: { color: serialized.style.lineColor },
    points: serialized.anchors.map((anchor) => ({ time: anchor.time, price: anchor.price })),
    ...(serialized.text === undefined ? {} : { label: serialized.text.value }),
  };
}
