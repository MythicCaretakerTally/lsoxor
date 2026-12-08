// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Vela 挂载层:端口(`ChartController`)的真实现。
 *
 * 真 Vela 在 jsdom 里跑不起来(WebGL、Canvas 2D、尺寸测量),而这里要证明的是**缝隙**对不对:`VelaWorkspace` 的构造参数、`c1` 这个单元、
 * 共享 bar 缓存的键、事件到状态行的映射、主题观察者的生命周期。所以 Vela 的四个
 * 值模块全部换成替身,端口本身的形状由 `tests/client/chart/fake.ts` 在别处钉住。
 *
 * @module tests/client/chart/mount
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Vela 替身的共享账本。
 *
 * `vi.mock` 的工厂会在测试文件的 import 求值**之前**跑,所以它读不到文件里声明的
 * 类;能跨过那道边界的只有 `vi.hoisted`。替身把造出来的 workspace 与它收到的
 * 调用都记在这里,用例再从账本上读。
 */
const vela = vi.hoisted(() => ({
  /** 造出来的 workspace(断言「恰好一次」与它的参数)。 */
  workspaces: [] as unknown[],
  /** 共享 bar 缓存的 `get`;缺省返回 undefined。 */
  storeGet: vi.fn(),
  /** `chart.data.resolve` 的返回值;缺省是 binance 的 BTCUSDT。 */
  resolve: (symbol: string): { provider: string; ticker: string } | null => (symbol.startsWith('UNKNOWN:')
    ? null
    : {
      provider: 'binance',
      ticker: symbol.replace(/^[A-Z]+:/, ''),
    }),
  /** 运行时登记的 provider(`data.registerProvider` 的记账)。 */
  registered: [] as Array<{ name: string; provider: unknown }>,
}));

vi.mock('@luxalgo/vela', () => ({
  sharedBarStore: {
    get: (key: string) => vela.storeGet(key) as unknown,
  },
  // 「主题快照」的判定要读这两个调色板。值与真 Vela 一致这件事由
  // config-theme.spec.ts 直接对 `@luxalgo/vela` 钉住。
  DARK_THEME: { background: '#151619', textColor: '#b2b5be', gridColor: '#20222c', borderColor: '#2a2b30' },
  LIGHT_THEME: { background: '#ffffff', textColor: '#1e293b', gridColor: '#cccccc', borderColor: '#d4dae3' },
}));

vi.mock('@luxalgo/vela/workspace', () => {
  /** 假图表:记录 fromJSON/addIndicator/setMarket 并允许用例手动 emit 事件。 */
  class MockChart {
    serialized: unknown[] = [];
    fromJson: { version: number; drawings: unknown[] } | undefined;
    indicatorScripts: string[] = [];
    indicatorOptions: unknown[] = [];
    indicatorHandles: Array<{ id: string; source: string | null; visible: boolean; title: string; inputValues: () => Record<string, unknown> }> = [];
    markets: unknown[] = [];
    handlers = new Map<string, Array<(payload: unknown) => void>>();

    data = {
      resolve: (symbol: string) => vela.resolve(symbol),
      registerProvider: (name: string, provider: unknown) => {
        vela.registered.push({ name, provider });
      },
      /** 共享标的索引:与真 Vela 一样,聚合时会盖上 provider。 */
      symbols: () => [
        { ticker: 'BTCUSDT', provider: 'binance', description: 'BTC / USDT' },
        { ticker: 'BTCUSDT', provider: 'bybit' },
      ],
      ready: async () => {},
      providerInstance: (name: string) => (name === 'binance'
        ? { resolveSymbolIcon: () => 'https://icons/BTC.png' }
        : undefined),
    };

    drawings = {
      /** `showToolbar` 收到的每一次值:画线栏的显隐就是这条开关(默认收起)。 */
      toolbarShown: [] as boolean[],
      showToolbar(visible: boolean): void {
        this.toolbarShown.push(visible);
      },
      toJSON: () => ({ version: 1, drawings: this.serialized }),
      fromJSON: (doc: { version: number; drawings: unknown[] }) => {
        this.fromJson = doc;
        this.serialized = doc.drawings;
        return this;
      },
    };

    /** 外观配置端口:记下 applyConfig 收到的东西,并允许用例手动触发变化回调。 */
    renderer = {
      applied: [] as unknown[],
      /** 图内对话框被关掉的次数(标的搜索打开时会显式关掉每个 cell 的)。 */
      closedDialogs: 0,
      closeDialogs(): void {
        this.closedDialogs += 1;
      },
      config: {} as Record<string, unknown>,
      changed: undefined as (() => void) | undefined,
      get(): unknown {
        return undefined;
      },
      applyConfig(config: unknown): void {
        this.applied.push(config);
        this.config = config as Record<string, unknown>;
      },
      getConfig(): Record<string, unknown> {
        return this.config;
      },
      /** `set` 收到的显示选项;涨跌色开关断言用。 */
      sets: [] as unknown[],
      set(feature: string | Record<string, unknown>, value?: unknown): void {
        this.sets.push(value === undefined || typeof feature !== 'string' ? feature : { [feature]: value });
      },
      onConfigChanged(callback: () => void): () => void {
        this.changed = callback;
        return () => { this.changed = undefined; };
      },
    };

    addIndicator(source: string, options?: unknown): { id: string } {
      const opt = (options ?? {}) as { id?: string; inputs?: Record<string, unknown> };
      const id = opt.id ?? `i${this.indicatorScripts.length + 1}`;
      this.indicatorScripts.push(source);
      this.indicatorOptions.push(options);
      this.indicatorHandles.push({
        id,
        source: source === '' ? null : source,
        visible: true,
        title: '',
        inputValues: () => opt.inputs ?? {},
      });
      return { id };
    }

    indicators(): typeof this.indicatorHandles {
      return this.indicatorHandles;
    }

    on(event: string, handler: (payload: unknown) => void): () => void {
      const list = this.handlers.get(event) ?? [];
      list.push(handler);
      this.handlers.set(event, list);
      return () => {
        const current = this.handlers.get(event) ?? [];
        this.handlers.set(event, current.filter((one) => one !== handler));
      };
    }

    /** 与真实现一样:`setMarket` 同步把请求的深度写进 market 快照(`extendDepth` 读它)。 */
    market = { symbol: 'BINANCE:BTCUSDT', timeframe: '60', bars: 1_000, offline: false };
    /** `historyComplete()` 的落定点;用例不调用时保持 pending。 */
    historyDone: (() => void) | undefined;

    async setMarket(next: unknown): Promise<void> {
      this.markets.push(next);
      const bars = (next as { bars?: number } | undefined)?.bars;
      if (bars !== undefined) this.market.bars = bars;
    }

    async historyComplete(): Promise<void> {
      await new Promise<void>((resolve) => { this.historyDone = resolve; });
    }

    emit(event: string, payload?: unknown): void {
      for (const handler of [...(this.handlers.get(event) ?? [])]) handler(payload);
    }
  }

  /** 假单元:市场身份在 cell 上(与真实现一致)。 */
  class MockCell {
    readonly id: string;
    symbol: string;
    timeframe = '60';
    readonly chart = new MockChart();

    constructor(id: string, symbol: string, timeframe: string) {
      this.id = id;
      this.symbol = symbol;
      this.timeframe = timeframe;
    }

    setSymbol(symbol: string): void {
      this.symbol = symbol;
    }

    setTimeframe(timeframe: string): void {
      this.timeframe = timeframe;
    }
  }

  class MockWorkspace {
    readonly container: HTMLElement;
    readonly options: Record<string, unknown>;
    readonly themes: unknown[] = [];
    /** `setLocale` 收到的标签;断言「运行时切语言」用。 */
    readonly locales: unknown[] = [];
    /** Vela 顶栏 symbol 按钮使用的 picker;控制器会把 open 接到核心弹窗。 */
    readonly symbolPicker = { open: vi.fn() };
    destroyed = 0;
    cellArg: string | undefined;
    readonly cellObject: MockCell;
    active: MockCell;
    /** `getState()` 的返回值;用例可以换成一份带 rendererConfig 的文档。 */
    state: unknown = { version: 1, layout: '1', charts: [] };
    readonly handlers = new Map<string, Set<(payload?: unknown) => void>>();
    readonly layout = { id: '1', label: '1', rows: [1], cols: [1], cells: [{ id: 'c1' }] };
    readonly sync = { state: () => ({ symbol: true }), set: vi.fn() };
    /** 回放状态:补历史在回放期间不参与(画布上的"左边界"不是真实深度)。 */
    readonly replay = { state: { active: false } };
    readonly setLayout = vi.fn();
    readonly applyState = vi.fn();
    readonly refreshActions = vi.fn();
    /** `dialog` 键位作用域账本(打开标的搜索时压栈、关闭时弹出)。 */
    readonly keymapScopes: string[] = [];
    readonly keymap = {
      pushScope: (scope: string) => {
        this.keymapScopes.push(scope);
        return () => { this.keymapScopes.pop(); };
      },
    };
    /** `ctx.topbar.setVisible` 的调用账本(默认收起/切换撤销重做)。 */
    readonly topbarCalls: Array<[string, boolean]> = [];
    cells(): MockCell[] { return [this.cellObject]; }

    context(): unknown {
      return {
        topbar: {
          setVisible: (id: string, visible: boolean) => { this.topbarCalls.push([id, visible]); },
        },
      };
    }

    constructor(container: HTMLElement, options: Record<string, unknown>) {
      this.container = container;
      this.options = options;
      this.cellObject = new MockCell(
        'c1',
        String(options['symbol'] ?? ''),
        String(options['timeframe'] ?? ''),
      );
      this.active = this.cellObject;
      vela.workspaces.push(this);
    }

    cell(id: string): MockCell {
      this.cellArg = id;
      return this.cellObject;
    }

    setTheme(theme: unknown): void {
      this.themes.push(theme);
    }

    setLocale(locale: unknown): void {
      this.locales.push(locale);
    }

    on(event: string, cb: (payload?: unknown) => void): () => void {
      const set = this.handlers.get(event) ?? new Set();
      set.add(cb);
      this.handlers.set(event, set);
      return () => { set.delete(cb); };
    }

    emit(event: string, payload?: unknown): void {
      for (const cb of this.handlers.get(event) ?? []) cb(payload);
    }

    getState(): unknown {
      return this.state;
    }

    screenshot(): string | null {
      return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    }

    destroy(): void {
      this.destroyed += 1;
    }
  }

  return { VelaWorkspace: MockWorkspace, registerLayout: vi.fn() };
});

vi.mock('@luxalgo/vela/providers/binance', () => ({
  BinanceProvider: class BinanceProviderStub {
    readonly venue = 'binance';
  },
}));
vi.mock('@luxalgo/vela/providers/coinbase', () => ({
  CoinbaseProvider: class CoinbaseProviderStub {
    readonly venue = 'coinbase';
  },
}));
vi.mock('@luxalgo/vela/providers/hyperliquid', () => ({
  HyperliquidProvider: class HyperliquidProviderStub {
    readonly venue = 'hyperliquid';
  },
}));

import {
  createVelaController,
  createVelaProviders,
  hostProviderFor,
  fromVela,
  lastAsOfOf,
  readDocumentTheme,
  seriesKey,
  toVela,
} from '../../../src/client/chart/vela-controller.ts';
import { applyColorScheme, clearColorScheme } from '../../../src/client/color-scheme.ts';
import { isActionErrorCode } from '../../../src/shared/actions.ts';
import { configureVelaExtensions } from '../../../src/client/chart/extensions.ts';
import { VELA_MESSAGES } from '../../../src/client/chart/vela-locale.ts';
import { setCurrentInvestService } from '../../../src/client/invest/current.ts';
import { SYMBOL_SEARCH_PAGE_KIND } from '../../../src/client/symbol-search/surface.tsx';
import { chartContributionRegistry } from '../../../src/client/chart/contributions/registry.ts';
import { sidePanels, widgetActions } from '@luxalgo/vela/plugin';
import { registerClientChartProvider } from '../../../src/client/chart/provider-registry.ts';
import type { Drawing } from '../../../src/shared/document.ts';
import type { IndicatorBar, IndicatorOutput, IndicatorEngine } from '../../../src/shared/indicator/engine.ts';
import type { SerializedDrawing } from '@luxalgo/vela';

/** workspace 替身的可断言面(与上面的工厂逐字段对应)。 */
interface MockWorkspaceLike {
  container: HTMLElement;
  options: Record<string, unknown>;
  themes: unknown[];
  locales: unknown[];
  destroyed: number;
  cellArg: string | undefined;
  active: MockWorkspaceLike['cellObject'];
  state: unknown;
  handlers: Map<string, Set<(payload?: unknown) => void>>;
  emit(event: string, payload?: unknown): void;
  getState(): unknown;
  readonly layout: { id: string; label: string; rows: number[]; cols: number[]; cells: Array<{ id: string }> };
  readonly sync: { state(): Record<string, unknown>; set(kind: string, enabled: boolean): void };
  readonly replay: { state: { active: boolean } };
  setLayout(id: string): void;
  applyState(state: unknown): void;
  refreshActions(): void;
  readonly keymapScopes: string[];
  readonly keymap: { pushScope(scope: string): () => void };
  readonly symbolPicker: { open(query: string): void };
  cells(): MockWorkspaceLike['cellObject'][];
  context(): unknown;
  readonly topbarCalls: Array<[string, boolean]>;
  cellObject: {
    symbol: string;
    timeframe: string;
    chart: {
      serialized: unknown[];
      drawings: { toolbarShown: boolean[] };
      fromJson: { version: number; drawings: unknown[] } | undefined;
      indicatorScripts: string[];
      indicatorOptions: unknown[];
      indicators(): Array<{ id: string; source: string | null; visible: boolean; title: string; inputValues: () => Record<string, unknown> }>;
      markets: unknown[];
      market: { symbol: string; timeframe: string; bars: number; offline: boolean };
      renderer: {
        applied: unknown[];
        closedDialogs: number;
        closeDialogs(): void;
        config: Record<string, unknown>;
        changed: (() => void) | undefined;
        get(key: string): unknown;
        applyConfig(config: unknown): void;
        getConfig(): Record<string, unknown>;
        onConfigChanged(callback: () => void): () => void;
      };
      historyDone: (() => void) | undefined;
      historyComplete(): Promise<void>;
      handlers: Map<string, Array<(payload: unknown) => void>>;
      emit(event: string, payload?: unknown): void;
    };
  };
}

/** 最近造出来的 workspace。 */
function workspace(): MockWorkspaceLike {
  return vela.workspaces.at(-1) as MockWorkspaceLike;
}

/** 推给 workspace 的主题对象 → 主题名(`setTheme` 现在收完整主题,不只收名字)。 */
function themeNames(): string[] {
  return workspace().themes.map((theme) => {
    const record = theme as { background?: string };
    return record.background === '#151619' ? 'dark' : 'light';
  });
}

/** 一个容器。 */
function container(): HTMLElement {
  return document.createElement('div');
}

/** 造一个挂好的控制器。 */
function mounted(options: Parameters<typeof createVelaController>[1] = {
  theme: 'light',
  providers: createVelaProviders(),
  engines: {},
  symbol: 'BINANCE:BTCUSDT',
  timeframe: '60',
}) {
  const el = container();
  const controller = createVelaController(el, options);
  controller.mount(el);
  return { controller, el };
}

/** 三根 bar。 */
const BARS: IndicatorBar[] = [
  { time: 1000, open: 1, high: 2, low: 1, close: 2 },
  { time: 2000, open: 2, high: 3, low: 2, close: 3 },
  { time: 3000, open: 3, high: 4, low: 3, close: 4 },
];

/** 一段带颜色与标注的画线。 */
const DRAWING: Drawing = {
  id: 'd1',
  type: 'trendline',
  style: { color: '#ff0000' },
  points: [{ time: 1000, price: 10 }, { time: 2000, price: 20 }],
  label: '42,800',
};

beforeEach(() => {
  vela.workspaces.length = 0;
  vela.storeGet.mockReset();
  vela.resolve = (symbol: string) => ({
    provider: 'binance',
    ticker: symbol.replace(/^[A-Z]+:/, ''),
  });
  document.body.removeAttribute('data-ds-dark-theme');
  delete document.documentElement.dataset['theme'];
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearColorScheme();
});

describe('挂载', () => {
  it('挂载时恰好造一个 VelaWorkspace,并把布局/市场/主题交给它', () => {
    const el = container();
    const controller = createVelaController(el, {
      theme: 'dark',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:ETHUSDT',
      timeframe: '240',
    });
    expect(vela.workspaces).toHaveLength(0);
    controller.mount(el);

    expect(vela.workspaces).toHaveLength(1);
    const ws = workspace();
    expect(ws.container).toBe(el);
    // 默认是 `'1'`(单 cell,但仍保留布局选择器);单图模式需显式传 false。
    expect(ws.options['layout']).toBe('1');
    expect(ws.options['symbol']).toBe('BINANCE:ETHUSDT');
    expect(ws.options['timeframe']).toBe('240');
    expect(ws.options['theme']).toMatchObject({
      background: '#151619',
      upColor: '#f6465d',
      downColor: '#0ecb81',
    });
    // 涨跌色是用户偏好(默认红涨绿跌),不是 Vela 主题自带的绿涨;它盖在完整主题上。
    expect(ws.options['theme']).toMatchObject({ upColor: '#f6465d', downColor: '#0ecb81' });
    // 手机/窄栏交给 Vela 的 auto:宽度 <640 或粗指针 <920 时切 mobile chrome。
    // 钉成 desktop 会让 390px 下的 topbar 溢出(内容 781px 塞进 389px)。
    expect(ws.options['layoutMode']).toBe('auto');
    // 多 cell 后端口作用在 active cell;单图时 active 就是 `c1`。
    expect(ws.active).toBe(ws.cellObject);
    controller.destroy();
  });

  it('切涨跌配色时把两个颜色推进主题(不重建图)', () => {
    const { controller } = mounted();
    applyColorScheme('intl');
    expect(workspace().themes.at(-1)).toMatchObject({ upColor: '#0ecb81', downColor: '#f6465d' });
    applyColorScheme('cn');
    expect(workspace().themes.at(-1)).toMatchObject({ upColor: '#f6465d', downColor: '#0ecb81' });
    controller.destroy();
  });

  it('左侧画线栏与顶栏撤销/重做默认收起,铅笔 action 一起切换', () => {
    const { controller } = mounted();
    const ws = workspace();
    // 不建 workspace 的共享画线栏:展开时用 active cell 自己的那条。
    expect(ws.options['drawingToolbar']).toBe(false);
    const composition = ws.options['topbar'] as { right: string[] };
    const actionId = composition.right.find((id) => id.startsWith('dsh-invest.chart-draw-tools-'));
    expect(actionId).toBeDefined();

    // 默认:画线栏 showToolbar(false) 收起,顶栏撤销/重做通过 TopbarItems 隐藏。
    const drawing = ws.cellObject.chart.drawings;
    expect(drawing.toolbarShown).toEqual([false]);
    expect(ws.topbarCalls).toEqual([['undo-redo', false]]);

    // 点右上角铅笔:同一个开关同时打开画线栏与撤销/重做(不是 CSS 显隐)。
    const action = widgetActions('topbar').find((entry) => entry.id === actionId);
    expect(action).toBeDefined();
    const ctx = () => ({
      topbar: {
        setVisible: (id: string, visible: boolean) => { ws.topbarCalls.push([id, visible]); },
      },
    });
    action!.run(ctx() as never);
    expect(drawing.toolbarShown).toEqual([false, true]);
    expect(ws.topbarCalls.at(-1)).toEqual(['undo-redo', true]);

    // 再点一次:两条一起收起。
    action!.run(ctx() as never);
    expect(drawing.toolbarShown).toEqual([false, true, false]);
    expect(ws.topbarCalls.at(-1)).toEqual(['undo-redo', false]);

    controller.destroy();
  });

  it('workspace 状态存储/active cell/状态订阅接到控制器', () => {
    const storage = {
      get: vi.fn(() => null),
      set: vi.fn(),
    };
    const active = vi.fn();
    const market = vi.fn();
    const controller = createVelaController(container(), {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      workspaceStorage: storage,
      onActiveCellChange: active,
      onMarketChange: market,
    });
    controller.mount(container());
    const ws = workspace();
    expect(ws.options['persist']).toBe('dsh-invest-workspace');
    // 存储被包装过(外观配置在进出边界时摘掉主题快照),原适配器仍然被调用。
    expect(ws.options['storage']).not.toBe(storage);
    expect(controller.getWorkspaceState()).toEqual({ version: 1, layout: '1', charts: [] });
    expect(controller.workspaceInfo()).toMatchObject({ id: '1', rows: 1, cols: 1, cells: 1, sync: { symbol: true } });
    controller.applyWorkspaceState({ layout: '1' });
    expect(ws.applyState).toHaveBeenCalledWith({ layout: '1' });
    controller.setLayout('g2x2');
    expect(ws.setLayout).toHaveBeenCalledWith('g2x2');
    const definition = { id: 'dsh-custom', label: '2', cols: [1], rows: [1], cells: [{ id: 'c1' }] };
    controller.setLayoutDefinition(definition);
    expect(ws.setLayout).toHaveBeenCalledWith(definition);
    controller.setSync('crosshair', true);
    expect(ws.sync.set).toHaveBeenCalledWith('crosshair', true);
    expect(active).toHaveBeenLastCalledWith('BINANCE:BTCUSDT', '60', undefined, 'c1');

    const listener = vi.fn();
    controller.onStatus(listener);
    ws.emit('cell:active', { id: 'c1' });
    expect(listener).toHaveBeenCalledWith({ kind: 'loading' });
    ws.emit('cell:created', { id: 'c2' });
    expect(market).toHaveBeenCalled();
    controller.destroy();
  });

  it('错过 load:end 时状态行不会永远停在加载中', () => {
    vi.useFakeTimers();
    const controller = createVelaController(container(), {
      theme: 'light', providers: createVelaProviders(), engines: {},
      symbol: 'BINANCE:BTCUSDT', timeframe: '60',
    });
    controller.mount(container());
    const seen: string[] = [];
    controller.onStatus((status) => { seen.push(status.kind); });
    vi.advanceTimersByTime(1600);
    expect(seen.at(-1)).toBe('ready');
    controller.destroy();
    vi.useRealTimers();
  });

  it('重复 mount 抛错(两棵画布会互相拆台)', () => {
    const { controller, el } = mounted();
    expect(() => { controller.mount(el); }).toThrow();
    controller.destroy();
  });

  it('没挂载就 getState 是明确的错误', () => {
    const controller = createVelaController(container(), {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
    });
    expect(() => controller.getState()).toThrow();
  });

  it('destroy 幂等,且只拆一次 workspace', () => {
    const { controller } = mounted();
    controller.destroy();
    controller.destroy();
    expect(workspace().destroyed).toBe(1);
  });

  it('销毁之后再 mount 抛错(否则会挂在一棵已拆掉的 workspace 上)', () => {
    const { controller, el } = mounted();
    controller.destroy();
    expect(() => { controller.mount(el); }).toThrow('已销毁');
  });
});

describe('外观配置持久化', () => {
  /** 在亮色主题下由 Vela 写出的完整外观配置(与真实 chart.json 同形)。 */
  const LIGHT_FULL = {
    version: 1,
    layout: { background: '#ffffff', textColor: '#1e293b', fontFamily: 'sans-serif', fontSize: 11 },
    grid: {
      vertLines: { visible: true, color: '#cccccc' },
      horzLines: { visible: false, color: '#cccccc' },
    },
    priceScale: { borderColor: '#d4dae3', log: false },
    panes: { separatorColor: '#d4dae3' },
    candles: { upColor: '#089981' },
  };

  /** 一份只带一个单元、一个旧外观配置的 workspace 文档。 */
  function stateWith(config: unknown): unknown {
    return { version: 1, layout: '1', charts: [{ id: 'c1', rendererConfig: config }] };
  }

  /** 挂好的控制器 + 它交给 Vela 的存储包装层。 */
  function withStorage(theme: 'dark' | 'light', storage: unknown) {
    const controller = createVelaController(container(), {
      theme,
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      workspaceStorage: storage as Parameters<typeof createVelaController>[1]['workspaceStorage'],
    });
    controller.mount(container());
    const adapter = workspace().options['storage'] as {
      get(key: string): string | null | Promise<string | null>;
      set(key: string, value: string): void | Promise<void>;
    };
    return { controller, adapter };
  }

  it('读存储:旧主题的完整配置在进 Vela 前摘掉快照,且同步存储保持同步', () => {
    const stored = JSON.stringify(stateWith(LIGHT_FULL));
    const storage = { get: vi.fn(() => stored), set: vi.fn() };
    const { controller, adapter } = withStorage('dark', storage);

    const raw = adapter.get('dsh-invest-workspace');
    expect(typeof raw).toBe('string');
    const config = (JSON.parse(raw as string) as { charts: Array<{ rendererConfig: Record<string, unknown> }> })
      .charts[0]!.rendererConfig;
    expect((config['layout'] as Record<string, unknown>)['background']).toBeUndefined();
    expect((config['layout'] as Record<string, unknown>)['fontSize']).toBe(11);
    expect(config['grid']).toEqual({ vertLines: { visible: true }, horzLines: { visible: false } });
    expect(config['candles']).toEqual({ upColor: '#089981' });
    expect(storage.get).toHaveBeenCalledWith('dsh-invest-workspace');
    controller.destroy();
  });

  it('写存储:完整配置不带主题快照落盘', () => {
    const storage = { get: vi.fn(() => null), set: vi.fn() };
    const { controller, adapter } = withStorage('dark', storage);

    adapter.set('dsh-invest-workspace', JSON.stringify(stateWith(LIGHT_FULL)));
    expect(storage.set).toHaveBeenCalledTimes(1);
    const persisted = (storage.set.mock.calls[0]![1] as string);
    const config = (JSON.parse(persisted) as { charts: Array<{ rendererConfig: Record<string, unknown> }> })
      .charts[0]!.rendererConfig;
    expect((config['layout'] as Record<string, unknown>)['background']).toBeUndefined();
    controller.destroy();
  });

  it('异步适配器仍是异步的(首帧恢复依赖 get 的同步性判定)', async () => {
    const storage = { get: vi.fn(async () => null), set: vi.fn(async () => {}) };
    const { controller, adapter } = withStorage('dark', storage);

    const raw = adapter.get('dsh-invest-workspace');
    expect(raw).toBeInstanceOf(Promise);
    await expect(raw).resolves.toBeNull();
    await adapter.set('dsh-invest-workspace', JSON.stringify(stateWith(LIGHT_FULL)));
    expect(storage.set).toHaveBeenCalledTimes(1);
    controller.destroy();
  });

  it('根文档的 config 先摘快照再交给 Vela', () => {
    const controller = createVelaController(container(), {
      theme: 'dark',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      config: LIGHT_FULL,
    });
    controller.mount(container());
    const applied = workspace().cellObject.chart.renderer.applied.at(-1) as Record<string, unknown>;
    expect((applied['layout'] as Record<string, unknown>)['background']).toBeUndefined();
    expect((applied['layout'] as Record<string, unknown>)['fontSize']).toBe(11);
    controller.destroy();
  });

  it('onConfigChange 上报的配置不带主题快照', () => {
    const changed = vi.fn();
    const controller = createVelaController(container(), {
      theme: 'dark',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      onConfigChange: changed,
    });
    controller.mount(container());
    const chart = workspace().cellObject.chart;
    chart.renderer.config = LIGHT_FULL;
    chart.renderer.changed!();
    const reported = changed.mock.calls[0]![0] as Record<string, unknown>;
    expect((reported['layout'] as Record<string, unknown>)['background']).toBeUndefined();
    controller.destroy();
  });

  it('直接落盘/回放的 workspace 状态同样不带主题快照', () => {
    const { controller } = withStorage('dark', { get: () => null, set: () => {} });
    const state = stateWith(LIGHT_FULL);
    workspace().state = state;
    const got = controller.getWorkspaceState() as {
      charts: Array<{ rendererConfig: Record<string, unknown> }>;
    };
    expect((got.charts[0]!.rendererConfig['layout'] as Record<string, unknown>)['background']).toBeUndefined();

    controller.applyWorkspaceState(state);
    const applied = (workspace().applyState as unknown as { mock: { calls: unknown[][] } })
      .mock.calls.at(-1)![0] as { charts: Array<{ rendererConfig: Record<string, unknown> }> };
    expect((applied.charts[0]!.rendererConfig['layout'] as Record<string, unknown>)['background']).toBeUndefined();
    controller.destroy();
  });
});

describe('providers', () => {
  it('每个启用的源只有一个裸 key;没给 create 的源来自宿主', () => {
    const providers = createVelaProviders(['binance', 'coinbase', 'hyperliquid'], []);
    /*
     * 只有裸 id:一个源一个名字。Vela 按 provider 建标的索引,同一源注册两次
     * 同一个源注册两次就会索引两遍。
     */
    expect(Object.keys(providers).sort()).toEqual(['binance', 'coinbase', 'hyperliquid']);
    expect(providers['binance']?.()).toBe(hostProviderFor('binance'));
    expect(providers['coinbase']?.()).toBe(hostProviderFor('coinbase'));
  });

  it('插件注册的 create **进表并优先**(只有列进 providerIds 的源才进)', () => {
    const fake = { kind: 'fake' };
    const off = registerClientChartProvider({
      id: 'kraken',
      create: () => fake,
      timeframes: ['60'],
    });
    try {
      // 没列进 providerIds:连注册表里的 create 也不建表。
      expect(createVelaProviders([], undefined)['kraken']).toBeUndefined();
      // 列进来之后:create 赢过宿主回退。
      expect(createVelaProviders(['kraken'])['kraken']?.()).toBe(fake);
    } finally {
      off();
    }
  });

  it('宿主适配器是**同一个实例**(否则 lastAsOf 永远读到 undefined)', () => {
    const providers = createVelaProviders(['binance', 'coinbase', 'hyperliquid'], []);
    expect(providers['binance']?.()).toBe(hostProviderFor('binance'));
    expect(providers['binance']?.()).toBe(providers['binance']?.());
    expect(providers['coinbase']?.()).toBe(hostProviderFor('coinbase'));
    expect(providers['hyperliquid']?.()).toBe(hostProviderFor('hyperliquid'));
  });

  it('screenshot 透传 workspace 的 PNG;未挂载时返回 null', () => {
    const el = container();
    const controller = createVelaController(el, {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
    });
    expect(controller.screenshot()).toBeNull();
    controller.mount(el);
    expect(controller.screenshot()).toMatch(/^data:image\/png;base64,/);
    controller.destroy();
  });

  it('自定义 provider id 进表:注册名就是 id 本身(不改大小写),实例唯一', () => {
    const providers = createVelaProviders(['myapi', 'BINANCE']);
    // 只有裸 id,且原样保留调用方给的写法:启用几个源就有几个 key。
    expect(Object.keys(providers).sort()).toEqual(['BINANCE', 'myapi']);
    expect(providers['myapi']?.()).toBe(providers['myapi']?.());
    expect(providers['BINANCE']?.()).toBe(hostProviderFor('BINANCE'));
    // 内置宿主适配器不能被自定义 id 覆盖(它就是那条唯一实例的承诺)。
    expect(providers['binance']).toBeUndefined();
  });

  it('lastAsOfOf 只读已存在的适配器:未知 id 是 undefined', () => {
    expect(lastAsOfOf('binance')).toBe(hostProviderFor('binance').lastAsOf());
    expect(lastAsOfOf('kraken')).toBeUndefined();
    // 大小写不敏感:标的里的写法由用户/文档决定。
    expect(lastAsOfOf('BINANCE')).toBe(lastAsOfOf('binance'));
  });

  it('ensureProviders:只登记新的、幂等、销毁后是空操作', () => {
    vela.registered.length = 0;
    const { controller } = mounted({
      theme: 'light',
      providers: createVelaProviders(['binance', 'coinbase'], []),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
    });
    controller.ensureProviders(['myapi', 'binance']);
    expect(vela.registered.map((one) => one.name)).toEqual(['myapi']);
    // 构造时已经在表里的源,重复传不会重复注册。
    controller.ensureProviders(['myapi', 'coinbase']);
    expect(vela.registered.map((one) => one.name)).toEqual(['myapi']);
    expect(vela.registered[0]?.provider).toBe(createVelaProviders(['myapi'])['myapi']?.());
    // 销毁之后设置请求可能才回来:不能碰已经拆掉的 workspace。
    controller.destroy();
    expect(() => { controller.ensureProviders(['extra']); }).not.toThrow();
    expect(vela.registered.map((one) => one.name)).toEqual(['myapi']);
  });


});

describe('getState', () => {
  it('缓存键是 resolve() 给的 (provider, ticker),不是原始标的字符串', () => {
    /*
     * `VelaWorkspace` 装的是 `MultiProviderFeed`:它在 `load` 里先解析标的,再把
     * `provider:TICKER` 规范化后交给 `CachingDataFeed` 拼键。所以裸标的的键里带
     * **默认数据源**,而 ticker 的大小写以解析结果为准 —— 自己再 parse 原始字符串
     * 就会拼出另一个永远读不到的键。
     */
    const cases: Array<[string, { provider: string; ticker: string }, string]> = [
      ['ETHUSDT', { provider: 'binance', ticker: 'ETHUSDT' }, 'binance|ETHUSDT|60'],
      ['BINANCE:BTCUSDT', { provider: 'binance', ticker: 'BTCUSDT' }, 'binance|BTCUSDT|60'],
      [
        'CCXT.COINBASE:BTC/USDT',
        { provider: 'ccxt.coinbase', ticker: 'BTC/USDT' },
        'ccxt.coinbase|BTC/USDT|60',
      ],
      // Vela 的 resolve **保留调用方拼写**（只有已知别名才归一化），所以这里不是 BTCUSDT。
      ['binance:btcusdt', { provider: 'binance', ticker: 'btcusdt' }, 'binance|btcusdt|60'],
    ];
    for (const [symbol, resolved, key] of cases) {
      vela.storeGet.mockClear();
      vela.resolve = () => resolved;
      const { controller } = mounted({
        theme: 'light',
        providers: createVelaProviders(),
        engines: {},
        symbol,
        timeframe: '60',
      });
      vela.storeGet.mockReturnValue(BARS);

      expect(controller.getState().bars, symbol).toEqual(BARS);
      expect(vela.storeGet, symbol).toHaveBeenCalledWith(key);
      controller.destroy();
    }
  });

  it('裸标的:默认 provider 由 resolve 给出,bars 从 binance|ETHUSDT|60 回来', () => {
    const { controller } = mounted({
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'ETHUSDT',
      timeframe: '60',
    });
    vela.storeGet.mockReturnValue(BARS);

    const state = controller.getState();
    // 这里的 provider 来自 `vela.resolve`(默认 binance),不是"没有前缀所以空串"。
    expect(vela.storeGet).toHaveBeenCalledWith('binance|ETHUSDT|60');
    expect(state.symbol).toBe('ETHUSDT');
    expect(state.bars).toEqual(BARS);
    controller.destroy();
  });

  it('按 (provider, ticker, timeframe) 读共享 bar 缓存并拷贝一份', () => {
    const { controller } = mounted();
    vela.storeGet.mockReturnValue(BARS);
    const state = controller.getState();

    expect(vela.storeGet).toHaveBeenCalledWith(seriesKey('binance', 'BTCUSDT', '60'));
    expect(vela.storeGet).toHaveBeenCalledWith('binance|BTCUSDT|60');
    expect(state.symbol).toBe('BINANCE:BTCUSDT');
    expect(state.timeframe).toBe('60');
    expect(state.bars).toEqual(BARS);
    // 快照不能把缓存数组交出去:调用方一改就会改到下一次运行读到的数据。
    expect(state.bars).not.toBe(BARS);
    controller.destroy();
  });

  it('按结构化 ticker 读缓存', () => {
    vela.storeGet.mockReturnValue(BARS);
    const { controller } = mounted({
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'binance:spot:BTC/USDT',
      timeframe: '60',
    });
    expect(controller.getState().bars).toEqual(BARS);
    expect(vela.storeGet).toHaveBeenCalledWith('binance|BTC/USDT|60');
    controller.destroy();
  });

  it('解析不出标的时 bars 为空(不是抛错)', () => {
    vela.resolve = () => null;
    const { controller } = mounted();
    expect(controller.getState().bars).toEqual([]);
    expect(vela.storeGet).not.toHaveBeenCalled();
    controller.destroy();
  });

  it('缓存里没有这一组时 bars 为空', () => {
    vela.storeGet.mockReturnValue(undefined);
    const { controller } = mounted();
    expect(controller.getState().bars).toEqual([]);
    controller.destroy();
  });

  it('画线从 toJSON() 映射回文档形状', () => {
    const { controller } = mounted();
    workspace().cellObject.chart.serialized = [toVela(DRAWING)];
    expect(controller.drawings()).toEqual([
      { ...DRAWING, style: { color: '#ff0000' } },
    ]);
    controller.destroy();
  });
});

describe('市场操作', () => {
  it('换标的/周期作用在单元上', async () => {
    const { controller } = mounted();
    await controller.setSymbol({ venue: 'COINBASE', ticker: 'BTC-USD' });
    await controller.setTimeframe('D');
    expect(workspace().cellObject.symbol).toBe('COINBASE:BTC-USD');
    expect(workspace().cellObject.timeframe).toBe('D');
    controller.destroy();
  });

  it('retry 用 `{data: []}` 强制重载(同一个市场再传一遍 Vela 会原地早返回)', () => {
    const { controller } = mounted();
    controller.retry();
    expect(workspace().cellObject.chart.markets).toEqual([{ data: [] }]);
    controller.destroy();
  });
});

describe('实时与历史深度', () => {
  /** 等一次加深落定:setMarket → historyComplete → 进度判定都在微任务里。 */
  async function flush(): Promise<void> {
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
  }

  it('交给 Vela 的选项里有 live:true 与首屏深度', () => {
    const { controller } = mounted();
    // Vela 的 `live` 缺省是 **false**:不传它既不订阅尾巴、指标也不跟 tick 重跑,
    // 最新价就停在下发那一刻。
    expect(workspace().options['live']).toBe(true);
    expect(workspace().options['bars']).toBe(1_000);
    controller.destroy();
  });

  it('视图贴到最老一根时把深度翻倍(往左翻历史)', async () => {
    vela.storeGet.mockReturnValue(BARS);
    const { controller } = mounted();
    const chart = workspace().cellObject.chart;

    chart.emit('viewport:changed', { from: 1_000, to: 3_000 });
    expect(chart.markets).toEqual([{ bars: 2_000 }]);

    // 这一轮落定、更老的数据真的进来了:下一次拖动才会再加深。
    await flush();
    vela.storeGet.mockReturnValue([
      { time: -1_000, open: 0, high: 1, low: 0, close: 1 },
      ...BARS,
    ]);
    chart.historyDone?.();
    await flush();

    chart.emit('viewport:changed', { from: -1_000, to: 3_000 });
    expect(chart.markets).toEqual([{ bars: 2_000 }, { bars: 4_000 }]);
    controller.destroy();
  });

  it('视图离最老一根还远时不加深(正常浏览不该多打请求)', () => {
    vela.storeGet.mockReturnValue(BARS);
    const { controller } = mounted();
    const chart = workspace().cellObject.chart;

    // 三根 bar 一根 1000ms:100_000 远在"最老一根 + 30 根"之外。
    chart.emit('viewport:changed', { from: 100_000, to: 103_000 });
    expect(chart.markets).toEqual([]);
    controller.destroy();
  });

  it('同一次拖动只加深一次,且深度读到的是 Vela 的快照', async () => {
    vela.storeGet.mockReturnValue(BARS);
    const { controller } = mounted();
    const chart = workspace().cellObject.chart;

    chart.emit('viewport:changed', { from: 1_000, to: 3_000 });
    chart.emit('viewport:changed', { from: 1_000, to: 3_000 });
    chart.emit('viewport:changed', { from: 1_000, to: 3_000 });
    expect(chart.markets).toEqual([{ bars: 2_000 }]);

    // 把这一轮收口(destroy 之后不再有兜底定时器留在后台)。
    await flush();
    chart.historyDone?.();
    await flush();
    controller.destroy();
  });

  it('到创世点之后不再反复加深(否则每拖一次就打一串必然为空的请求)', async () => {
    vela.storeGet.mockReturnValue(BARS);
    const { controller } = mounted();
    const chart = workspace().cellObject.chart;

    chart.emit('viewport:changed', { from: 1_000, to: 3_000 });
    await flush();
    chart.historyDone?.();
    await flush();
    // 最老一根没动 = 再往前没有了。
    chart.emit('viewport:changed', { from: 1_000, to: 3_000 });
    expect(chart.markets).toEqual([{ bars: 2_000 }]);
    controller.destroy();
  });

  it('仍然把视图变化上报给页面(补历史和"记住视图"是同一条订阅)', () => {
    vela.storeGet.mockReturnValue(BARS);
    const report = vi.fn();
    const el = container();
    const controller = createVelaController(el, {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      onViewportChange: report,
    });
    controller.mount(el);
    workspace().cellObject.chart.emit('viewport:changed', { from: 1_500, to: 3_000 });
    expect(report).toHaveBeenCalledWith(1_500, 3_000);
    controller.destroy();
  });
});

describe('runScript', () => {
  /** 一个固定产出的引擎。 */
  function engine(output: IndicatorOutput): IndicatorEngine {
    return {
      language: 'pine',
      side: 'client',
      capabilities: { incremental: false, visibleRange: false, inputs: false },
      run: async () => output,
    };
  }

  it('把当前 bars 交给批引擎并原样返回产出', async () => {
    vela.storeGet.mockReturnValue(BARS);
    const output: IndicatorOutput = { plots: [{ title: 'EMA', values: [1, 2, 3] }] };
    const run = vi.fn(async () => output);
    const { controller } = mounted({
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      engine: { ...engine(output), run },
    });

    await expect(controller.runScript('plot(close)')).resolves.toBe(output);
    expect(run).toHaveBeenCalledWith('plot(close)', BARS);
    controller.destroy();
  });

  it('裸标的:runScript 也从默认 provider 的规范化键读 bars', async () => {
    vela.storeGet.mockReturnValue(BARS);
    const { controller } = mounted({
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'ETHUSDT',
      timeframe: '60',
      engine: engine({ plots: [] }),
    });

    await expect(controller.runScript('plot(close)')).resolves.toEqual({ plots: [] });
    expect(vela.storeGet).toHaveBeenCalledWith('binance|ETHUSDT|60');
    controller.destroy();
  });

  it('没有引擎是 engine-missing(装子插件能解决,重试不能)', async () => {
    const { controller } = mounted();
    const error = await controller.runScript('plot(close)').catch((one: unknown) => one);
    expect(isActionErrorCode((error as { code?: unknown }).code)).toBe(true);
    expect((error as { code: string }).code).toBe('engine-missing');
    controller.destroy();
  });

  it('空 bars 是 ui-not-ready(等数据,不是等脚本)', async () => {
    vela.storeGet.mockReturnValue([]);
    const { controller } = mounted({
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      engine: engine({ plots: [] }),
    });
    const error = await controller.runScript('plot(close)').catch((one: unknown) => one);
    expect((error as { code: string }).code).toBe('ui-not-ready');
    controller.destroy();
  });

  it('标的解析不出来时同样按"没有数据"处理(不去猜一个缓存键)', async () => {
    vela.resolve = () => null;
    const { controller } = mounted({
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'FOO:bar',
      timeframe: '60',
      engine: engine({ plots: [] }),
    });
    const error = await controller.runScript('plot(close)').catch((one: unknown) => one);
    expect((error as { code: string }).code).toBe('ui-not-ready');
    expect(vela.storeGet).not.toHaveBeenCalled();
    controller.destroy();
  });

  it('引擎抛错是 script-error(说明里保留引擎给的原因)', async () => {
    vela.storeGet.mockReturnValue(BARS);
    const { controller } = mounted({
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      engine: {
        ...engine({ plots: [] }),
        run: async () => { throw new Error('第 3 行:未声明的变量'); },
      },
    });
    const error = await controller.runScript('bad()').catch((one: unknown) => one);
    expect((error as { code: string }).code).toBe('script-error');
    expect((error as Error).message).toContain('第 3 行');
    controller.destroy();
  });
});

describe('市场变更', () => {
  it('market:changed 交给 onMarketChange(顶栏切的市场要能落盘)', () => {
    const report = vi.fn();
    const el = container();
    const controller = createVelaController(el, {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      onMarketChange: report,
    });
    controller.mount(el);

    workspace().cellObject.chart.emit('market:changed', {
      symbol: 'COINBASE:BTC-USD',
      timeframe: 'D',
      prev: { symbol: 'BINANCE:BTCUSDT', timeframe: '60' },
    });
    expect(report).toHaveBeenCalledWith('COINBASE:BTC-USD', 'D', { venue: 'COINBASE', ticker: 'BTC-USD' });

    // 退订之后不再上报(页面卸载后没人订阅了)。
    controller.destroy();
    workspace().cellObject.chart.emit('market:changed', {
      symbol: 'X:y',
      timeframe: '1',
      prev: { symbol: 'COINBASE:BTC-USD', timeframe: 'D' },
    });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('market:changed 优先读已登记结构，不解析字符串', () => {
    const report = vi.fn();
    const el = container();
    const controller = createVelaController(el, {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      onMarketChange: report,
    });
    controller.mount(el);
    hostProviderFor('COINBASE').noteInstrument?.('COINBASE:BTC-USD', {
      venue: 'COINBASE', market: 'spot', ticker: 'BTC-USD', type: 'crypto',
    });
    workspace().cellObject.chart.emit('market:changed', {
      symbol: 'COINBASE:BTC-USD',
      timeframe: 'D',
      prev: { symbol: 'BINANCE:BTCUSDT', timeframe: '60' },
    });
    expect(report).toHaveBeenCalledWith('COINBASE:BTC-USD', 'D', {
      venue: 'COINBASE', market: 'spot', ticker: 'BTC-USD', type: 'crypto',
    });
    vela.resolve = () => null;
    workspace().cellObject.chart.emit('market:changed', {
      symbol: 'UNKNOWN:???',
      timeframe: '1',
      prev: { symbol: 'COINBASE:BTC-USD', timeframe: 'D' },
    });
    expect(report).toHaveBeenLastCalledWith('UNKNOWN:???', '1', undefined);
    controller.destroy();
  });

  it('setSymbol 收到结构化身份时按它写规范串(市场段来自身份,不靠字符串)', async () => {
    const el = container();
    const controller = createVelaController(el, {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
    });
    controller.mount(el);

    await controller.setSymbol({ venue: 'coinbase', ticker: 'BTC-USD' });
    expect(workspace().cellObject.symbol).toBe('coinbase:BTC-USD');

    await controller.setSymbol({
      venue: 'coinbase',
      market: 'spot',
      ticker: 'BTC-USD',
      type: 'crypto',
      name: 'BTC / USD',
    });
    expect(workspace().cellObject.symbol).toBe('coinbase:BTC-USD');
    controller.destroy();
  });

  it('没有 onMarketChange 时仍然订阅(插件标记/换市场通知靠它)', () => {
    const { controller } = mounted();
    expect(workspace().cellObject.chart.handlers.get('market:changed')?.length ?? 0).toBeGreaterThan(0);
    controller.destroy();
  });
});

describe('指标', () => {
  it('addStudy 交给 chart.addIndicator(与 Vela 的公共缝一致)', async () => {
    const { controller } = mounted();
    await controller.addStudy({
      id: 's1',
      language: 'pine',
      visible: true,
      title: 'EMA',
      source: 'plot(ta.ema(close, 20))',
    });
    expect(workspace().cellObject.chart.indicatorScripts).toEqual(['plot(ta.ema(close, 20))']);
    // 语言跟着文档走:装了两个引擎时不能让"最后注册的那个"悄悄赢。
    expect(workspace().cellObject.chart.indicatorOptions).toEqual([{ language: 'pine', id: 's1' }]);
    controller.destroy();
  });

  it('挂载参数里的 studies 在挂载时就铺上(刷新恢复)', () => {
    const el = container();
    const controller = createVelaController(el, {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      studies: [{ id: 's1', language: 'pine', visible: true, title: 'EMA', source: 'plot(1)' }],
    });
    controller.mount(el);
    expect(workspace().cellObject.chart.indicatorScripts).toEqual(['plot(1)']);
    // 与 addStudy 一样,挂载时的 studies 也带语言。
    expect(workspace().cellObject.chart.indicatorOptions).toEqual([{ language: 'pine', id: 's1' }]);
    controller.destroy();
  });
});

describe('画线', () => {
  it('setDrawings 走 fromJSON,且不触发变化订阅', () => {
    const { controller } = mounted();
    const listener = vi.fn();
    controller.onDrawingsChange(listener);

    controller.setDrawings([DRAWING]);

    expect(workspace().cellObject.chart.fromJson).toEqual({
      version: 1,
      drawings: [toVela(DRAWING)],
    });
    expect(listener).not.toHaveBeenCalled();
    controller.destroy();
  });

  it('三种画线事件都会把整份画线推给订阅者', () => {
    const { controller } = mounted();
    const listener = vi.fn();
    const off = controller.onDrawingsChange(listener);
    workspace().cellObject.chart.serialized = [toVela(DRAWING)];

    workspace().cellObject.chart.emit('drawing:created', { id: 'd1' });
    workspace().cellObject.chart.emit('drawing:edited', { id: 'd1' });
    workspace().cellObject.chart.emit('drawing:removed', { id: 'd1' });
    expect(listener).toHaveBeenCalledTimes(3);
    expect(listener).toHaveBeenLastCalledWith([DRAWING]);

    off();
    workspace().cellObject.chart.emit('drawing:created', { id: 'd1' });
    expect(listener).toHaveBeenCalledTimes(3);
    controller.destroy();
  });
});

describe('状态行', () => {
  it('load:start → loading,load:end 有 bar → ready', () => {
    const { controller } = mounted();
    const listener = vi.fn();
    const off = controller.onStatus(listener);
    workspace().cellObject.chart.emit('load:start', { symbol: 'BINANCE:BTCUSDT', timeframe: '60' });
    workspace().cellObject.chart.emit('load:end', { symbol: 'BINANCE:BTCUSDT', timeframe: '60', bars: 3 });
    expect(listener.mock.calls).toEqual([
      [{ kind: 'loading' }],
      [{ kind: 'ready', bars: 3 }],
    ]);
    off();
    controller.destroy();
  });

  it('load:end 但一根 bar 都没有 → unavailable(可重试)', () => {
    const { controller } = mounted();
    const listener = vi.fn();
    controller.onStatus(listener);
    workspace().cellObject.chart.emit('load:end', { symbol: 'X', timeframe: '60', bars: 0 });
    expect(listener).toHaveBeenCalledWith({ kind: 'unavailable', message: expect.any(String), cause: 'data' });
    controller.destroy();
  });

  it('活动标的 data:unresolved → unresolved(重试的对象是解析)', () => {
    const { controller } = mounted();
    const listener = vi.fn();
    controller.onStatus(listener);
    workspace().cellObject.chart.emit('data:unresolved', { symbol: 'BINANCE:BTCUSDT', providers: [] });
    expect(listener).toHaveBeenCalledWith({ kind: 'unresolved', symbol: 'BINANCE:BTCUSDT' });
    controller.destroy();
  });

  it('别的标的解析失败不动这一页的状态(叠加 K 线/别的 cell 自己说话)', () => {
    const { controller } = mounted();
    const listener = vi.fn();
    controller.onStatus(listener);
    workspace().cellObject.chart.emit('data:unresolved', { symbol: 'SZSE:159367', providers: [] });
    expect(listener).not.toHaveBeenCalled();
    controller.destroy();
  });

  it('provider 晚到且状态是 unresolved 时重拉一次', () => {
    const { controller } = mounted();
    controller.onStatus(vi.fn());
    workspace().cellObject.chart.emit('data:unresolved', { symbol: 'BINANCE:BTCUSDT', providers: [] });
    controller.ensureProviders(['tencent']);
    // 那次挂起加载的 load:end 已经随 unresolved 关掉了;重拉让状态行重新走一遍。
    expect(workspace().cellObject.chart.markets).toContainEqual({ data: [] });
    controller.destroy();
  });

  it('状态正常时补登记 provider 不重拉', () => {
    const { controller } = mounted();
    workspace().cellObject.chart.emit('load:end', { symbol: 'BINANCE:BTCUSDT', timeframe: '60', bars: 3 });
    controller.ensureProviders(['tencent']);
    expect(workspace().cellObject.chart.markets).toEqual([]);
    controller.destroy();
  });

  it('退订之后不再收到状态', () => {
    const { controller } = mounted();
    const listener = vi.fn();
    const off = controller.onStatus(listener);
    off();
    workspace().cellObject.chart.emit('load:start', {});
    expect(listener).not.toHaveBeenCalled();
    controller.destroy();
  });
});

describe('主题', () => {
  it('挂载时宿主已经是深色:用当前值校准创建时的快照', () => {
    const el = container();
    const controller = createVelaController(el, {
      theme: 'light', providers: createVelaProviders(), engines: {},
      symbol: 'BINANCE:BTCUSDT', timeframe: '60',
    });
    // 快照已经读过(light),宿主在挂载前切到了深色;观察者只报未来变化。
    document.body.setAttribute('data-ds-dark-theme', '');
    controller.mount(el);
    expect(themeNames()).toEqual(['dark']);
    controller.destroy();
  });

  it('body 上的 data-ds-dark-theme 变化会调 setTheme,且 destroy 后不再跟随', async () => {
    const { controller } = mounted();
    document.body.setAttribute('data-ds-dark-theme', '');
    await Promise.resolve();
    await Promise.resolve();
    expect(themeNames()).toEqual(['dark']);

    // 同一个值不重复推(避免每帧一次 setTheme 把整个工作区重绘)。
    document.body.removeAttribute('data-ds-dark-theme');
    await Promise.resolve();
    await Promise.resolve();
    expect(themeNames()).toEqual(['dark', 'light']);

    controller.destroy();
    document.body.setAttribute('data-ds-dark-theme', '');
    await Promise.resolve();
    await Promise.resolve();
    expect(themeNames()).toEqual(['dark', 'light']);
  });

  it('documentElement 的 data-theme 也驱动 setTheme(旧部署兜底)', async () => {
    const { controller } = mounted();
    document.documentElement.dataset['theme'] = 'dark';
    await Promise.resolve();
    await Promise.resolve();
    expect(themeNames()).toEqual(['dark']);
    controller.destroy();
  });

  it('readDocumentTheme:body 属性 > documentElement.dataset.theme > light', () => {
    expect(readDocumentTheme()).toBe('light');
    document.documentElement.dataset['theme'] = 'dark';
    expect(readDocumentTheme()).toBe('dark');
    document.body.setAttribute('data-ds-dark-theme', '');
    expect(readDocumentTheme()).toBe('dark');
  });

  it('没有 document 时按浅色处理', () => {
    vi.stubGlobal('document', undefined);
    expect(readDocumentTheme()).toBe('light');
  });
});

describe('画线映射', () => {
  it('toVela:anchors ↔ points,lineColor ↔ color,text.value ↔ label', () => {
    expect(toVela(DRAWING)).toEqual({
      id: 'd1',
      type: 'trendline',
      paneId: 'price',
      anchors: [{ time: 1000, price: 10 }, { time: 2000, price: 20 }],
      style: { lineColor: '#ff0000', lineWidth: 1, lineStyle: 'solid' },
      text: { value: '42,800', size: 'normal', hAlign: 'left', vAlign: 'top' },
      locked: false,
      visible: true,
      zIndex: 0,
      createdAt: 0,
    });
  });

  it('没有颜色/标注时给出稳定的默认值', () => {
    const mapped = toVela({ id: 'd2', type: 'hline', points: [{ time: 5, price: 6 }] });
    expect(mapped.style.lineColor).toBeTruthy();
    expect(mapped.text).toBeUndefined();
  });

  it('fromVela 往返:标签缺席时不补一个空 label', () => {
    const back = fromVela(toVela(DRAWING));
    expect(back.id).toBe('d1');
    expect(back.type).toBe('trendline');
    expect(back.style).toEqual({ color: '#ff0000' });
    expect(back.points).toEqual(DRAWING.points);
    expect(back.label).toBe('42,800');

    const plain: SerializedDrawing = toVela({ id: 'd3', type: 'hline', points: [] });
    expect(fromVela(plain).label).toBeUndefined();
  });
});

describe('语言与贡献文案', () => {
  it('面板标题按当前语言求值:换语言后重新应用就换标题', () => {
    let locale: 'zh' | 'en' = 'en';
    configureVelaExtensions({
      read: async () => ({ extensions: {}, revision: 0 }),
      update: async () => {},
      saveReplayInterval: () => {},
      locale: () => locale,
    });
    const { controller } = mounted();
    const titleOf = (): unknown =>
      sidePanels().find((one) => one.id === 'dsh-invest--watchlist')?.title;
    expect(titleOf()).toBe('Watchlist');
    locale = 'zh';
    controller.refreshContributions?.();
    expect(titleOf()).toBe('自选');
    controller.destroy();
    configureVelaExtensions(undefined);
  });
});

describe('顶栏面板入口与侧栏顺序', () => {
  it('窄档入口显示面板图标 + 面板文字', () => {
    const { controller } = mounted();
    const action = widgetActions('topbar').find((entry) => entry.id.startsWith('dsh-invest.chart-more-'));
    expect(action).toMatchObject({ icon: 'dsh-panels', iconOnly: false });
    expect(action?.label).toBe(VELA_MESSAGES.panels);
    controller.destroy();
  });

  it('侧栏面板按核心优先级排:详情、自选、交易在前,叠加靠后', () => {
    const { controller } = mounted();
    // jsdom 里没有脚本引擎,代码编辑器面板被收起(它的 4/叠加的 5 由真实页面的
    // e2e 菜单顺序钉住);这里验注册面自己的排序。
    expect(sidePanels().map((panel) => panel.id)).toEqual([
      'dsh-invest-stock-detail',
      'dsh-invest--watchlist',
      'dsh-invest-orders',
      'dsh-invest-overlay',
    ]);
    controller.destroy();
  });
});

describe('顶栏入口换位', () => {
  it('标的详情 pin 在指标之后，回放保持原样', () => {
    const { controller } = mounted();
    const detail = widgetActions('topbar').find((entry) => entry.id === 'dsh-invest.detail');
    expect(detail).toMatchObject({
      target: 'topbar',
      align: 'left',
      icon: 'dsh-detail',
      iconOnly: true,
      order: 21,
      label: VELA_MESSAGES.detail,
    });

    // 回放一个字段都不动：还在左侧、order 仍是 -10（它排在指标之前）。
    const replay = widgetActions('topbar').find((entry) => entry.id === 'dsh-invest.replay');
    expect(replay).toMatchObject({ align: 'left', order: -10 });

    // 详情 pin 在左侧 actions 流槽（回放 + 指标）之后、undo-redo 之前。
    const composition = workspace().options['topbar'] as { left: string[] };
    expect(composition.left).toEqual([
      'symbol',
      'timeframes',
      'dsh-invest.intraday',
      'style',
      'dsh-invest.layout',
      'indicators',
      'actions',
      'dsh-invest.detail',
      'undo-redo',
    ]);
    controller.destroy();
  });

  it('点详情入口开关的是标的详情面板，且手机档不投影', () => {
    const { controller } = mounted();
    const action = widgetActions('topbar').find((entry) => entry.id === 'dsh-invest.detail')!;
    const togglePanel = vi.fn();
    action.run({ togglePanel } as never);
    expect(togglePanel).toHaveBeenCalledWith('dsh-invest-stock-detail');

    const host = document.createElement('div');
    host.dataset['layout'] = 'mobile';
    expect(action.when?.({ host } as never)).toBe(false);
    host.dataset['layout'] = 'desktop';
    expect(action.when?.({ host } as never)).toBe(true);
    controller.destroy();
  });
});


describe('Vela 语言跟随宿主', () => {
  it('未给语言时构造选项是 Vela 的英文缺省', () => {
    const { controller } = mounted();
    expect(workspace().options['locale']).toBe('en');
    controller.destroy();
  });

  it('构造时把 zh 映射成 Vela 的 zh-Hans', () => {
    const el = container();
    const controller = createVelaController(el, {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
      locale: 'zh',
    });
    controller.mount(el);
    expect(workspace().options['locale']).toBe('zh-Hans');
    controller.destroy();
  });

  it('挂载前调 setLocale 会写进构造选项,挂载后则原地切换', () => {
    const el = container();
    const controller = createVelaController(el, {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:BTCUSDT',
      timeframe: '60',
    });
    controller.setLocale?.('zh');
    controller.mount(el);
    expect(workspace().options['locale']).toBe('zh-Hans');

    controller.setLocale?.('en');
    expect(workspace().locales.at(-1)).toBe('en');
    controller.destroy();
  });
});

describe('标的搜索弹窗接线', () => {
  async function settle(): Promise<void> {
    for (let index = 0; index < 3; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  it('顶栏 symbol 按钮走共享的 SymbolSearchPanel', async () => {
    const { controller } = mounted();
    workspace().symbolPicker.open('eth');
    await settle();
    const input = document.querySelector('[data-testid="batch-input"]') as HTMLInputElement;
    expect(input.value).toBe('eth');
    controller.destroy();
    await settle();
  });

  it('挂载共享的 SymbolSearchPanel，并预填查询词', async () => {
    const { controller } = mounted();
    controller.openSymbolSearch?.('btc');
    await settle();
    const input = document.querySelector('[data-testid="batch-input"]') as HTMLInputElement;
    expect(input.value).toBe('btc');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(document.querySelector('.dsh-invest-watchlist-add-backdrop')).toBeNull();
  });

  it('打开时关掉每个 cell 的图内对话框并压 dialog 键位作用域，关闭时弹出', async () => {
    const { controller } = mounted();
    controller.openSymbolSearch?.();
    await settle();
    expect(workspace().cellObject.chart.renderer.closedDialogs).toBe(1);
    expect(workspace().keymapScopes).toEqual(['dialog']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    expect(workspace().keymapScopes).toEqual([]);
  });

  it('窄屏把搜索压进页面栈，不挂弹窗', async () => {
    const open = vi.fn(() => 'page:1');
    setCurrentInvestService({
      pages: {
        open,
        hasSeat: () => true,
        seat: () => 'tab',
        subscribe: () => () => undefined,
        stack: () => [],
        top: () => undefined,
        back: () => false,
      },
    } as never);
    const descriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    try {
      const { controller } = mounted();
      controller.openSymbolSearch?.('btc');
      await settle();
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ kind: SYMBOL_SEARCH_PAGE_KIND }));
      expect(document.querySelector('[data-testid="batch-dialog"]')).toBeNull();
      controller.destroy();
    } finally {
      setCurrentInvestService(undefined);
      if (descriptor === undefined) delete (window as { innerWidth?: number }).innerWidth;
      else Object.defineProperty(window, 'innerWidth', descriptor);
    }
  });

  it('destroy 把弹窗一起拆掉', async () => {
    const { controller } = mounted();
    controller.openSymbolSearch?.();
    await settle();
    expect(document.querySelector('.dsh-invest-watchlist-add-backdrop')).not.toBeNull();
    controller.destroy();
    await settle();
    expect(document.querySelector('.dsh-invest-watchlist-add-backdrop')).toBeNull();
  });
});

describe('顶栏显示名', () => {
  it('解析不到名字时回退到结构化 ticker，市场段不进顶栏', () => {
    /*
     * Vela 只按第一个冒号切 `VENUE:MARKET:TICKER`，它的 ticker 会带着 `spot:`。
     * 显示名解析不到时如果原样回退，顶栏就永远露出市场段。
     */
    const el = container();
    el.innerHTML = '<button class="vela-widget-symbol">spot:BTC/USDT</button>';
    const controller = createVelaController(el, {
      theme: 'light',
      providers: createVelaProviders(),
      engines: {},
      symbol: 'BINANCE:spot:BTC/USDT',
      timeframe: '60',
    });
    controller.mount(el);
    expect(el.querySelector('.vela-widget-symbol')?.textContent).toBe('BTC/USDT');
    controller.destroy();
  });
});
