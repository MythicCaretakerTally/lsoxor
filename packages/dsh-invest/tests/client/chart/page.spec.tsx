// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `ChartPage`:两阶段渲染(先框架、后数据)与端口接线。
 *
 * 真 Vela 在这里是必须缺席的 —— 页面认识的是 `createVelaController` 这个工厂,
 * 所以整份 `vela-controller.ts` 被替换掉,页面自己的行为(首帧画了什么、文档读失败
 * 怎么标、动作什么时候注册/注销、状态行怎么读)才是这一层的断言对象。
 *
 * 壳用**真的** `mountShell` + 替身 fetch:动作表、文档客户端与 epoch 全走真代码,
 * 于是「页面注册的六个动作真的进了宿主看得见的那张表」不是靠 mock 声称的。
 *
 * @module tests/client/chart/page
 */

import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * 真 Vela 不进 jsdom:整份 `vela-controller.ts` 换成端口替身(共享账本见
 * `./fake-vela.ts`)。页面自己的行为才是这一层的断言对象。
 */
vi.mock('../../../src/client/chart/vela-controller.ts', () => import('./fake-vela.ts'));

import { ChartPage } from '../../../src/client/components/chart-page.tsx';
import { InvestToastHost } from '../../../src/client/components/toast-host.tsx';
import { createHostProvider, registerHostVenue } from '../../../src/client/chart/host-provider.ts';
import { setCurrentInvestService } from '../../../src/client/invest/current.ts';
import { OPEN_CHART_SETTINGS_EVENT, OPEN_LAYOUT_EVENT, OPEN_TRADING_SETTINGS_EVENT } from '../../../src/client/chart/extensions.ts';
import type { WorkspaceInfo } from '../../../src/client/chart/controller.ts';
import { currentVelaExtensionsBridge } from '../../../src/client/chart/extensions.ts';
import type { WebSocketLike } from '../../../src/client/channel/client.ts';
import { DICT_ZH } from '../../../src/client/i18n.ts';
import { interpolate } from '../../../src/client/i18n.ts';
import {
  getShell,
  mountShell,
  setSessionId,
  type FetchInitLike,
  type FetchLike,
  type FetchResponseLike,
  type Shell,
} from '../../../src/client/shell.ts';
import { setRequestWorkspace } from '../../../src/client/session.ts';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument, type Drawing, type Study } from '../../../src/shared/document.ts';
import { parseInstrumentRef, velaSymbolOf } from '../../../src/shared/invest/identity.ts';

/** 测试里的文档按 `VENUE[:MARKET]:TICKER` 造结构化 `instrument`。 */
function documentWith(symbol: string, overrides: Partial<ChartDocument> = {}): ChartDocument {
  const parts = parseInstrumentRef(symbol);
  if (parts === undefined) throw new Error(`测试标的写法不对:${symbol}`);
  const instrument = {
    venue: parts.venue,
    ...(parts.market === undefined ? {} : { market: parts.market }),
    ticker: parts.ticker,
  };
  const doc: ChartDocument = {
    ...DEFAULT_CHART_DOCUMENT,
    instrument,
    ...overrides,
  };
  // 测试文档模拟已迁移的 chart.json：每个 workspace cell 都带结构化 map。
  const workspace = doc.workspace as { charts?: unknown } | undefined;
  if (Array.isArray(workspace?.charts)) {
    const map: Record<string, typeof instrument> = {};
    for (const cell of workspace.charts) {
      if (typeof cell !== 'object' || cell === null) continue;
      const row = cell as { id?: unknown; symbol?: unknown };
      if (typeof row.id !== 'string' || typeof row.symbol !== 'string') continue;
      const parts = parseInstrumentRef(row.symbol);
      if (parts === undefined) continue;
      map[row.id] = {
        venue: parts.venue,
        ticker: parts.ticker,
        ...(parts.market === undefined ? {} : { market: parts.market }),
      };
    }
    doc.workspaceInstruments = map;
  }
  return doc;
}
import { DEFAULT_SETTINGS, normalizeSettings, type InvestSettings } from '../../../src/shared/settings.ts';
import { TestCtx } from '../helpers/harness.ts';
import { flush, mount } from '../helpers/kit.ts';
import { fake, lastController, providerIdsSeen, type FakeVelaController } from './fake-vela.ts';
import { setPageInvest } from '../../../src/client/invest/page-link.ts';

/** 打开设置：按钮在标签条宿主里，页面通过窗口事件收（与真实点击同一条路）。 */
async function openSettings(): Promise<void> {
  await flush(() => { window.dispatchEvent(new CustomEvent(OPEN_CHART_SETTINGS_EVENT)); });
}

/** 中文翻译:用例断言的是可见文案,不是 key。 */
const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/**
 * 一条假 socket:不主动开合(页面用例不关心握手),但能**收**宿主推来的帧
 * (`display` 刷新通知就靠它)。
 */
class SilentSocket implements WebSocketLike {
  static instances: SilentSocket[] = [];

  private readonly listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor() {
    SilentSocket.instances.push(this);
  }

  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  send(): void {
    /* 页面用例不关心上行帧 */
  }

  close(): void {
    /* 同上 */
  }

  /** 模拟宿主推一帧。 */
  deliver(frame: unknown): void {
    const data = typeof frame === 'string' ? frame : JSON.stringify(frame);
    for (const listener of this.listeners.get('message') ?? []) listener({ data });
  }
}

/** 成功响应。 */
function okDocument(
  document: ChartDocument,
  source: 'file' | 'backup' | 'default' = 'file',
): FetchResponseLike {
  return { ok: true, status: 200, json: async () => ({ document, revision: 3, source }) };
}

/** 失败响应。 */
function failed(): FetchResponseLike {
  return { ok: false, status: 500, json: async () => ({ message: '磁盘不可读' }) };
}

/** 设置响应。 */
function okSettings(settings: InvestSettings = DEFAULT_SETTINGS): FetchResponseLike {
  return { ok: true, status: 200, json: async () => ({ settings }) };
}

/**
 * 挂一个真壳,并记下文档请求的调用次数。
 *
 * 设置请求按 URL 单独分派:它与文档共用注入的 fetch,而两条读的响应形状不同 ——
 * 用同一个计数器会让「文档读到第几份」变成一个说不清的问题。
 */
function mountTestShell(
  responses: FetchResponseLike[],
  settingsResponse?: FetchResponseLike,
  settingsImpl?: (init?: FetchInitLike) => FetchResponseLike | Promise<FetchResponseLike>,
  sources: readonly unknown[] = [],
  sourcesFail = false,
  /** 可变文档源:给了就按它取,不再按 responses 队列轮转。 */
  documentSource?: () => FetchResponseLike,
): {
  shell: Shell;
  fetchCalls: number;
  settingsCalls: number;
  /** 提交类请求(POST)带的 JSON body,按发生顺序。 */
  writes: Array<Record<string, unknown>>;
  /** 每条请求的 URL/方法与请求头,用来断言写回落在哪个工作区。 */
  requests: Array<{ input: string; method: string; headers?: Record<string, string> }>;
} {
  let calls = 0;
  let settingsCalls = 0;
  const writes: Array<Record<string, unknown>> = [];
  const requests: Array<{ input: string; method: string; headers?: Record<string, string> }> = [];
  const fetchImpl: FetchLike = async (input, init) => {
    requests.push({
      input,
      method: (init?.method ?? 'GET').toUpperCase(),
      ...(init?.headers === undefined ? {} : { headers: init.headers }),
    });
    // 这组用例只覆盖单端点回退；聚合端点走 shell.spec。
    if (input.includes('/dsh-invest/bootstrap')) {
      return { ok: false, status: 404, json: async () => ({ code: 'not-found' }) };
    }
    if (input.includes('/settings')) {
      settingsCalls += 1;
      if (settingsImpl !== undefined) return settingsImpl(init);
      return settingsResponse ?? okSettings();
    }
    if (input.includes('/sources')) {
      if (sourcesFail) return { ok: false, status: 500, json: async () => ({ message: '注册表不可读' }) };
      return { ok: true, status: 200, json: async () => ({ sources }) };
    }
    if (init?.body !== undefined) {
      try {
        writes.push(JSON.parse(init.body) as Record<string, unknown>);
      } catch {
        // 非 JSON body 与文档提交无关:不记,也不让替身抛错。
      }
    }
    const response = documentSource !== undefined
      ? documentSource()
      : (responses[Math.min(calls, responses.length - 1)] ?? failed());
    calls += 1;
    return response;
  };
  const shell = mountShell(new TestCtx(), {
    WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
    fetchImpl,
  });
  return {
    shell,
    writes,
    requests,
    get fetchCalls() {
      return calls;
    },
    get settingsCalls() {
      return settingsCalls;
    },
  };
}

/** 最近造出来的控制器。 */
function controller(): ReturnType<typeof lastController> {
  return lastController();
}

/** 等到页面把文档读完、控制器挂上。 */
async function settle(): Promise<void> {
  await flush(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** studies 写回有 150ms 防抖；等它落地后再断言写入。 */
async function settleStudies(): Promise<void> {
  await flush(() => new Promise((resolve) => { setTimeout(resolve, 250); }));
}

/** 页面级通知宿主:生产里挂在 `shell.overlay` 上,测试里每个用例挂一份,断言看 document.body。 */
let toastHost: ReturnType<typeof mount> | undefined;

beforeEach(() => {
  fake.reset();
  SilentSocket.instances = [];
  toastHost = mount(createElement(InvestToastHost, { t }));
});

afterEach(() => {
  setPageInvest(undefined);
  getShell()?.dispose();
  setSessionId(undefined);
  setRequestWorkspace(undefined);
  vi.unstubAllGlobals();
  toastHost?.unmount();
  toastHost = undefined;
  vi.useRealTimers();
});

describe('自选联动', () => {
  it('工作台活动标的切换时,图表用裸 provider 写法切图', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    setSessionId('s-link');
    let active: { venue: string; ticker: string } | null = { venue: 'binance', ticker: 'ETHUSDT' };
    const listeners: Array<() => void> = [];
    setPageInvest({
      getSnapshot: () => ({ activeInstrument: active }),
      subscribe: (fn: () => void) => {
        listeners.push(fn);
        return () => {
          const index = listeners.indexOf(fn);
          if (index >= 0) listeners.splice(index, 1);
        };
      },
    } as never);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    active = { venue: 'binance', ticker: 'SOLUSDT' };
    for (const listener of [...listeners]) listener();
    await settle();
    expect(lastController().getState().symbol).toBe('binance:SOLUSDT');
    for (const listener of [...listeners]) listener();
    await settle();
    expect(lastController().getState().symbol).toBe('binance:SOLUSDT');
    active = null;
    for (const listener of [...listeners]) listener();
    await settle();
    fake.failSetSymbol = true;
    active = { venue: 'binance', ticker: 'XRPUSDT' };
    for (const listener of [...listeners]) listener();
    await settle();
    expect(lastController().getState().symbol).toBe('binance:SOLUSDT');
    fake.failSetSymbol = false;
    view.unmount();
    setPageInvest(undefined);
    setSessionId(undefined);
  });

  it('没有会话时用工作区 scope,空 ticker 不切图', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    setSessionId(undefined);
    let active: { venue: string; ticker: string } | null = { venue: 'binance', ticker: 'ETHUSDT' };
    const listeners: Array<() => void> = [];
    setPageInvest({
      getSnapshot: () => ({ activeInstrument: active }),
      subscribe: (fn: () => void) => {
        listeners.push(fn);
        return () => { listeners.splice(listeners.indexOf(fn), 1); };
      },
    } as never);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    active = null;
    for (const listener of [...listeners]) listener();
    await settle();
    expect(lastController().getState().symbol).toBe('binance:BTC/USDT');
    view.unmount();
  });
});

describe('首帧:框架先出来', () => {
  it('读文档还没回来时,框架/状态行/画布容器都已经在 DOM 里', () => {
    // fetch 永远不结算:这一帧就是"数据还没到"。
    const shell = mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: () => new Promise<FetchResponseLike>(() => {}),
    });
    void shell;

    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    expect(view.query('.dsh-invest-chart-root')).not.toBeNull();
    // 横条已经拆掉:加载态改由画布里的空状态卡片表达。
    expect(view.query('.dsh-invest-chart-status')).toBeNull();
    expect(view.query('.dsh-invest-chart-empty-card')).not.toBeNull();
    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    expect(view.text()).toContain(DICT_ZH['chart.status.loading']);
    // 控制器还没造:先画框架,再读数据。
    expect(fake.created).toHaveLength(0);
    view.unmount();
  });

  it('文档读到了才造控制器,并且把文档里的市场/画线/指标一起交进去', async () => {
    const document = documentWith('COINBASE:BTC-USD', {
      timeframe: 'D',
      drawings: [{ id: 'd1', type: 'trendline', points: [{ time: 1, price: 2 }] }],
      studies: [{ id: 's1', language: 'pine', visible: true, title: 'EMA', source: 'plot(1)' }],
    });
    mountTestShell([okDocument(document, 'file')]);

    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(fake.created).toHaveLength(1);
    const created = controller();
    expect(created.element).toBe(view.query('.dsh-invest-chart-canvas'));
    expect(created.calls.mount).toHaveLength(1);
    expect(created.options['symbol']).toBe('coinbase:BTC-USD');
    expect(created.options['timeframe']).toBe('D');
    expect(created.options['theme']).toBe('light');
    // 画线与指标走端口铺回(不是靠工厂选项):失败点因此落在页面能接住的地方。
    expect(created.calls.setDrawings).toHaveLength(1);
    expect((created.calls.setDrawings[0] as unknown[]).length).toBe(1);
    expect(created.calls.addStudy).toHaveLength(1);

    view.unmount();
  });

  it('预测市场的新图默认用 Line：概率是阶梯，蜡烛会空档', async () => {
    // 页面先读 /sources 再建图是异步的；这里直接登记元数据，避免用例依赖两条读的先后。
    registerHostVenue({
      id: 'prediction-test',
      timeframes: ['60', 'D'],
      maxLimit: 2000,
      markets: [{ family: 'prediction' }],
    });
    const prediction = {
      id: 'prediction-test',
      label: { zh: '预测市场', en: 'Prediction' },
      assetClass: 'prediction',
      venue: {
        id: 'prediction-test',
        timeframes: ['60', 'D'],
        maxLimit: 2000,
        markets: [{ family: 'prediction' }],
        caps: { history: { markets: ['prediction'], timeframes: ['1h', '1d'], pageSize: 2000, adjust: ['none'] } },
      },
    };
    mountTestShell(
      [okDocument(documentWith('prediction-test:559652', { timeframe: '60' }))],
      undefined,
      undefined,
      [prediction],
    );

    const view = mount(createElement(ChartPage, { slug: 'prediction', t }));
    await settle();

    expect(controller().options['priceStyle']).toBe('line');

    view.unmount();
  });

  it('已有 priceStyle 的预测市场图不被默认值盖掉', async () => {
    registerHostVenue({
      id: 'prediction-keep-test',
      timeframes: ['60'],
      maxLimit: 2000,
      markets: [{ family: 'prediction' }],
    });
    mountTestShell(
      [okDocument(documentWith('prediction-keep-test:1', {
        timeframe: '60',
        priceStyle: 'candles',
      }))],
      undefined,
      undefined,
      [{
        id: 'prediction-keep-test',
        label: { zh: '预测市场', en: 'Prediction' },
        assetClass: 'prediction',
        venue: {
          id: 'prediction-keep-test',
          timeframes: ['60'],
          maxLimit: 2000,
          markets: [{ family: 'prediction' }],
          caps: { history: { markets: ['prediction'], timeframes: ['1h'], pageSize: 2000, adjust: ['none'] } },
        },
      }],
    );

    const view = mount(createElement(ChartPage, { slug: 'prediction-keep', t }));
    await settle();

    expect(controller().options['priceStyle']).toBe('candles');

    view.unmount();
  });

  it('新图没有 workspace、也没有指标时，默认铺 BOLL / MACD / RSI', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);

    const view = mount(createElement(ChartPage, { slug: 'fresh', t }));
    await settle();

    expect(controller().calls.addStudy.map((study) => study.nativeType)).toEqual([
      'bollinger-bands',
      'macd',
      'rsi',
    ]);

    view.unmount();
  });

  it('画面上已经有指标时不再追加默认指标', async () => {
    mountTestShell([okDocument({
      ...DEFAULT_CHART_DOCUMENT,
      studies: [{ id: 's1', language: 'pine', visible: true, title: 'EMA', source: 'plot(1)' }],
    })]);

    const view = mount(createElement(ChartPage, { slug: 'existing', t }));
    await settle();

    expect(controller().calls.addStudy.map((study) => study.id)).toEqual(['s1']);

    view.unmount();
  });

  it('新图默认把常用周期 pin 到顶栏（1/15/60/240/D/W）', async () => {
    fake.workspaceState = { version: 1, layout: '1', timezone: 'Etc/UTC', sync: {}, charts: [] };
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);

    const view = mount(createElement(ChartPage, { slug: 'fresh-tf', t }));
    await settle();

    expect(controller().calls.applied).toContainEqual(expect.objectContaining({
      timeframeFavorites: ['1', '15', '60', '240', 'D', 'W'],
    }));

    view.unmount();
  });

  it('已有 workspace 的图不改动用户自己的周期 pin', async () => {
    const document: ChartDocument = {
      ...DEFAULT_CHART_DOCUMENT,
      workspace: {
        version: 1,
        layout: '1',
        timezone: 'Etc/UTC',
        sync: {},
        charts: [],
        timeframeFavorites: ['D', 'M'],
      },
    };
    mountTestShell([okDocument(document)]);

    const view = mount(createElement(ChartPage, { slug: 'has-tf', t }));
    await settle();

    expect(controller().calls.applied).toHaveLength(0);

    view.unmount();
  });

  it('把注册表里的 vela 引擎交给控制器(没有 velaEngine 的引擎不进去)', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const shell = getShell()!;
    const velaEngine = (): unknown => ({ language: 'pine' });
    shell.indicatorEngines.register({
      language: 'pine',
      side: 'client',
      capabilities: { incremental: false, visibleRange: false, inputs: false },
      run: async () => ({ plots: [] }),
      velaEngine,
    });
    shell.indicatorEngines.register({
      language: 'batchonly',
      side: 'host',
      capabilities: { incremental: false, visibleRange: false, inputs: false },
      run: async () => ({ plots: [] }),
    });

    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    const engines = controller().options['engines'] as Record<string, () => unknown>;
    expect(Object.keys(engines)).toEqual(['pine']);
    expect(engines['pine']?.()).toEqual({ language: 'pine' });
    view.unmount();
  });

  it('没有壳时只画框架(不炸,也不造控制器)', async () => {
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(view.query('.dsh-invest-chart-root')).not.toBeNull();
    expect(fake.created).toHaveLength(0);
    view.unmount();
  });
});

describe('文档来源与降级', () => {
  it('读失败 → 用默认文档,通知说"画线暂不保存"(是降级,不是错误页)', async () => {
    mountTestShell([failed()]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    // 降级只发一条:它已经说明文档没读到、画线不保存,不再额外发"文档来源"。
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.drawingsDisabled']);
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.document.degraded']);
    // 仍然有画布:文档坏了不该把整页压成空白。
    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    expect(controller().options['symbol']).toBe('binance:BTC/USDT');
    // 降级用的是临时默认文档，不铺默认指标：那份图还没有真实落盘位置。
    expect(controller().calls.addStudy).toHaveLength(0);
    view.unmount();
  });

  it('source=default → 状态行说"默认文档"(不是错误)', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT, 'default')]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(document.body.textContent).toContain(DICT_ZH['chart.document.default']);
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.document.degraded']);
    view.unmount();
  });

  it('source=backup → 状态行说"已用备份"', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT, 'backup')]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(document.body.textContent).toContain(DICT_ZH['chart.document.backup']);
    view.unmount();
  });

  it('source=default 且没有 binance 源时改选第一个可用源的 defaultInstrument', async () => {
    const tencent = {
      id: 'tencent',
      defaultInstrument: { ticker: '600519' },
      venue: {
        id: 'tencent',
        timeframes: ['D'],
        maxLimit: 320,
        caps: { history: { markets: ['stock'], timeframes: ['1d'], pageSize: 320, adjust: ['none'] } },
      },
    };
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT, 'default')], undefined, undefined, [tencent]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    // 文档仍是默认来源（状态行会说明），但交给 Vela 的标的换成了源声明的那个。
    expect(document.body.textContent).toContain(DICT_ZH['chart.document.default']);
    expect(controller().options['symbol']).toBe('tencent:600519');
    view.unmount();
  });

  it('source=default 且 binance 源在场时保留默认标的', async () => {
    const binance = {
      id: 'binance',
      defaultInstrument: { market: 'spot', ticker: 'BTC/USDT' },
      venue: {
        id: 'binance',
        timeframes: ['D'],
        maxLimit: 1000,
        caps: { history: { markets: ['spot'], timeframes: ['1d'], pageSize: 1000, adjust: ['none'] } },
      },
    };
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT, 'default')], undefined, undefined, [binance]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(controller().options['symbol']).toBe('binance:BTC/USDT');
    view.unmount();
  });

  it('source=default 时补上源声明的资产类别（状态栏图标按它分类）', async () => {
    const binance = {
      id: 'binance',
      assetClass: 'crypto',
      defaultInstrument: { market: 'spot', ticker: 'BTC/USDT' },
      venue: {
        id: 'binance',
        timeframes: ['D'],
        maxLimit: 1000,
        caps: { history: { markets: ['spot'], timeframes: ['1d'], pageSize: 1000, adjust: ['none'] } },
      },
    };
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT, 'default')], undefined, undefined, [binance]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(controller().options['instrument']).toMatchObject({
      venue: 'binance',
      ticker: 'BTC/USDT',
      assetClass: 'crypto',
    });
    view.unmount();
  });

  it('source=default 但没有源声明 defaultInstrument 时保留空态（不编标的）', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT, 'default')], undefined, undefined, [{
      id: 'tencent',
      venue: { id: 'tencent', timeframes: ['D'], maxLimit: 320 },
    }]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(controller().options['symbol']).toBe('binance:BTC/USDT');
    view.unmount();
  });

  it('source=default 时优先选 caps 声明了 history 的源，跳过不能画图的', async () => {
    const noHistory = {
      id: 'catalog-only',
      defaultInstrument: { ticker: 'ONLY' },
      venue: {
        id: 'catalog-only',
        timeframes: ['D'],
        maxLimit: 0,
        caps: { catalog: { markets: ['stock'] } },
      },
    };
    const tencent = {
      id: 'tencent',
      defaultInstrument: { ticker: '600519' },
      venue: {
        id: 'tencent',
        timeframes: ['D'],
        maxLimit: 320,
        caps: { history: { markets: ['stock'], timeframes: ['1d'], pageSize: 320, adjust: ['none'] } },
      },
    };
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT, 'default')], undefined, undefined, [noHistory, tencent]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(controller().options['symbol']).toBe('tencent:600519');
    view.unmount();
  });

  it('source=file → 不提文档来源(正常情况不该有噪音)', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT, 'file')]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.document.default']);
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.document.backup']);
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.document.degraded']);
    view.unmount();
  });
});

describe('数据源信息不再占一行', () => {
  it('页面里没有 provider 文案，也没有设置/交易按钮（它们在标签条 header 里）', async () => {
    mountTestShell([okDocument(documentWith('BINANCE:BTCUSDT'))]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(view.query('.dsh-invest-chart-provider')).toBeNull();
    expect(view.query('.dsh-invest-chart-settings')).toBeNull();
    expect(view.query('.dsh-invest-chart-watchlist')).toBeNull();
    expect(view.query('.dsh-invest-chart-trade')).toBeNull();
    expect(view.query('select')).toBeNull();
    expect(view.query('.dsh-invest-chart-symbol-input')).toBeNull();
    expect(view.query('.dsh-invest-chart-apply')).toBeNull();
    view.unmount();
  });

  it('文档是自定义源、设置还是出厂值：保存时同步成文档的源', async () => {
    let put: InvestSettings | undefined;
    const custom = normalizeSettings({
      custom: [{ id: 'myapi', label: 'My API', urlTemplate: 'https://example.test/bars' }],
    });
    mountTestShell(
      [okDocument(documentWith('MYAPI:BTC'))],
      undefined,
      async (init) => {
        if (init?.method === 'PUT') {
          put = JSON.parse(String(init.body)) as InvestSettings;
          return okSettings(custom);
        }
        return okSettings(custom);
      },
    );
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await openSettings();
    await flush(async () => {
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    });
    const footer = [...document.querySelectorAll('.dsh-invest-dialog-footer .dsh-invest-dialog-button')] as HTMLElement[];
    await flush(async () => {
      footer.at(-1)?.click();
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    });
    expect(put?.custom.map((provider) => provider.id)).toEqual(['myapi']);
    expect(controller().getState().symbol).toBe('myapi:BTC');
    view.unmount();
  });
});

describe('第一行的状态与引导', () => {
  it('宿主标的也不显示「宿主缓存」/asOf —— 实现细节只在设置里', async () => {
    fake.asOf = 1729000000000;
    mountTestShell([okDocument(documentWith('BINANCE:BTCUSDT'))]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(view.text()).not.toContain('宿主缓存');
    expect(view.text()).not.toContain('asOf');
    // 有数据时既不显示卡片、也不再有任何顶部横条。
    expect(view.query('.dsh-invest-chart-empty-card')).toBeNull();
    view.unmount();
  });

  it('数据没来：卡片只说状态与重试，不给排查步骤', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitStatus({ kind: 'unavailable', message: '上游超时' }); });
    expect(view.query('.dsh-invest-chart-empty-card')).not.toBeNull();
    expect(view.text()).toContain(DICT_ZH['chart.status.unavailable']);
    expect(view.text()).not.toContain('检查网络或代理');
    expect(view.text()).not.toContain('刷新页面');

    const actions = view.queryAll('.dsh-invest-chart-empty-action');
    expect(actions.map((button) => button.textContent)).toEqual([DICT_ZH['chart.action.retry']]);

    await flush(() => { (actions[0] as HTMLButtonElement).click(); });
    expect(controller().calls.retry).toBe(1);
    view.unmount();
  });

  it('数据没来：页面自己退避重试，不用等用户点', async () => {
    vi.useFakeTimers();
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitStatus({ kind: 'unavailable', message: '上游超时' }); });
    expect(controller().calls.retry).toBe(0);
    await flush(async () => { await vi.advanceTimersByTimeAsync(4_999); });
    expect(controller().calls.retry).toBe(0);
    await flush(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(controller().calls.retry).toBe(1);
    view.unmount();
  });

  it('初始化失败用「无法启动」的标题与原因，重试重建控制器', async () => {
    fake.failMount = true;
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(view.text()).toContain(DICT_ZH['chart.status.initFailed']);
    expect(view.text()).toContain('Canvas 挂不上');
    const retry = view.queryAll('.dsh-invest-chart-empty-action')[0] as HTMLButtonElement;
    expect(retry.textContent).toBe(DICT_ZH['chart.action.retry']);

    fake.failMount = false;
    await flush(() => { retry.click(); });
    await settle();
    expect(fake.created).toHaveLength(2);
    expect(lastController().calls.mount).toHaveLength(1);
    expect(view.text()).not.toContain(DICT_ZH['chart.status.initFailed']);
    view.unmount();
  });

  it('源没有该周期：卡片直说，不走通用空态', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitStatus({ kind: 'unavailable', message: '1', cause: 'timeframe' }); });
    expect(view.text()).toContain(DICT_ZH['chart.status.timeframe']);
    expect(view.text()).not.toContain(DICT_ZH['chart.status.unavailable']);
    view.unmount();
  });

  it('退档时给一句说明：哪个周期没有、切到了哪个', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    const fallback = controller().options['onTimeframeFallback'] as (info: unknown) => void;
    await flush(() => {
      fallback({ requested: '1', fallback: '60', requestedLabel: '1m', fallbackLabel: '1h' });
    });
    expect(document.body.textContent).toContain(
      interpolate(DICT_ZH['chart.notice.timeframeFallback'], { from: '1m', to: '1h' }),
    );
    view.unmount();
  });

  it('unresolved：标题带标的，不把确认插件/刷新写成引导', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(() => { controller().emitStatus({ kind: 'unresolved', symbol: 'FOO:bar' }); });
    expect(view.text()).toContain(interpolate(DICT_ZH['chart.status.unresolved'], { symbol: 'FOO:bar' }));
    expect(view.text()).not.toContain('确认它的数据源已启用');
    const action = view.queryAll('.dsh-invest-chart-empty-action')[0] as HTMLButtonElement;
    expect(action.textContent).toBe(DICT_ZH['chart.action.pickSymbol']);
    await flush(() => { action.click(); });
    expect(controller().calls.openSymbolSearch).toEqual(['bar']);
    view.unmount();
  });

  it('下单面板的设置事件直接打开交易账户页', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await flush(() => { window.dispatchEvent(new CustomEvent(OPEN_TRADING_SETTINGS_EVENT)); });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    const tradingTab = [...document.querySelectorAll('.dsh-invest-dialog-tab')]
      .find((tab) => tab.textContent === DICT_ZH['prefs.tab.trading']);
    expect(tradingTab?.getAttribute('aria-selected')).toBe('true');
    view.unmount();
  });

  it('Vela 扩展跟着 DSH locale,而不是 navigator', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t, locale: 'zh' }));
    await settle();
    expect(currentVelaExtensionsBridge()?.locale()).toBe('zh');
    view.unmount();
  });

  it('ready 时不显示状态文案,也不显示引导按钮', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await flush(() => { controller().emitStatus({ kind: 'ready', bars: 1 }); });
    expect(view.text()).not.toContain(DICT_ZH['chart.status.ready']);
    expect(view.query('.dsh-invest-chart-empty-card')).toBeNull();
    // e2e 靠这个属性等「图真的有数据」;状态行拆掉后它是唯一稳定的就绪信号。
    expect(view.query('.dsh-invest-chart-root')?.getAttribute('data-chart-state')).toBe('ready');
    view.unmount();
  });
});

describe('恢复 workspace:文档里的市场优先', () => {
  /** 从替身控制器上取交给 Vela 的存储适配器。 */
  function workspaceStorageOf(): { get(): Promise<string | null> } {
    return lastController().options['workspaceStorage'] as { get(): Promise<string | null> };
  }

  it('文档的 instrument/timeframe 盖到活动 cell 上,非活动 cell 保持原样', async () => {
    /*
     * Vela 恢复持久化状态时会用它自己那份市场覆盖构造参数;而宿主侧动作(后台会话)
     * 只改 chart.json 顶层。不盖回去的话,用户打开看到的是旧标的,页面还会把旧标的
     * 当成用户切市场写回文档。
     */
    const document = documentWith('COINBASE:BTC-USD', {
      timeframe: 'D',
      workspace: {
        version: 1,
        activeCellId: 'c2',
        charts: [
          { id: 'c1', symbol: 'binance:BTCUSDT', timeframe: '60' },
          { id: 'c2', symbol: 'binance:BTCUSDT', timeframe: '60' },
        ],
      },
    });
    mountTestShell([okDocument(document)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    const restored = JSON.parse((await workspaceStorageOf().get()) ?? 'null') as {
      activeCellId: string;
      charts: Array<{ id: string; symbol: string; timeframe: string }>;
    };
    expect(restored.activeCellId).toBe('c2');
    expect(restored.charts[1]).toMatchObject({ symbol: 'coinbase:BTC-USD', timeframe: 'D' });
    expect(restored.charts[0]).toMatchObject({ symbol: 'binance:BTCUSDT', timeframe: '60' });
    view.unmount();
  });

  it('顶层 priceStyle 也盖到活动 cell:宿主动作切的分时打开即生效', async () => {
    const document = documentWith('BINANCE:BTCUSDT', {
      timeframe: '1',
      priceStyle: 'dsh-intraday',
      workspace: {
        version: 1,
        activeCellId: 'c1',
        charts: [{ id: 'c1', symbol: 'binance:BTCUSDT', timeframe: '60', priceStyle: 'candles' }],
      },
    });
    mountTestShell([okDocument(document)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    const restored = JSON.parse((await workspaceStorageOf().get()) ?? 'null') as {
      charts: Array<{ priceStyle?: string; timeframe?: string }>;
    };
    expect(restored.charts[0]).toMatchObject({ priceStyle: 'dsh-intraday', timeframe: '1' });
    view.unmount();
  });

  it('已有 workspace 的图换画法也写回顶层 priceStyle', async () => {
    const shell = mountTestShell([okDocument(documentWith('BINANCE:BTCUSDT', {
      workspace: {
        version: 1,
        activeCellId: 'c1',
        charts: [{ id: 'c1', symbol: 'binance:BTCUSDT', timeframe: '60', priceStyle: 'candles' }],
      },
    }))]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await flush(async () => {
      controller().emitPriceStyle('line');
      for (let index = 0; index < 20; index += 1) await Promise.resolve();
    });
    const patch = (shell.writes.at(-1) as { patch?: Record<string, unknown> } | undefined)?.patch;
    expect(patch?.['priceStyle']).toBe('line');
    view.unmount();
  });

  it('旧 workspace cell 的市场段被读成结构，Vela 串只留 venue:ticker', async () => {
    const document = documentWith('TENCENT:stock:000002', {
      timeframe: 'D',
      workspace: {
        version: 1,
        activeCellId: 'c1',
        charts: [{ id: 'c1', symbol: 'TENCENT:stock:000002', timeframe: 'D' }],
      },
    });
    mountTestShell([okDocument(document)]);
    const view = mount(createElement(ChartPage, { slug: 'old-cell', t }));
    await settle();

    const restored = JSON.parse((await workspaceStorageOf().get()) ?? 'null') as {
      charts: Array<{ id: string; symbol: string }>;
    };
    expect(restored.charts[0]?.symbol).toBe('tencent:000002');
    expect(controller().options['workspaceInstruments']).toEqual({
      c1: { venue: 'tencent', market: 'stock', ticker: '000002' },
    });
    view.unmount();
  });

  it('根文档与 workspace 快照里的画线在挂载时都铺回画布', async () => {
    const document = documentWith('BINANCE:BTCUSDT', {
      workspace: {
        version: 1,
        activeCellId: 'c1',
        charts: [{
          id: 'c1',
          symbol: 'binance:BTCUSDT',
          timeframe: '60',
          drawings: {
            version: 1,
            drawings: [{ id: 'dw_ws', type: 'hline', anchors: [{ time: 2, price: 3 }], style: { lineColor: '#787b86' } }],
          },
        }],
      },
      drawings: [{ id: 'dw_root', type: 'hline', points: [{ time: 1, price: 2 }] }],
    });
    mountTestShell([okDocument(document)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(controller().getState().drawings).toEqual([
      { id: 'dw_ws', type: 'hline', points: [{ time: 2, price: 3 }], style: { color: '#787b86' } },
      { id: 'dw_root', type: 'hline', points: [{ time: 1, price: 2 }] },
    ]);
    view.unmount();
  });

  it('没有 activeCellId 时盖到第一格;形状不认识时原样返回', async () => {
    const document = documentWith('COINBASE:BTC-USD', {
      workspace: {
        version: 1,
        charts: [{ id: 'c1', symbol: 'binance:BTCUSDT', timeframe: '60' }],
      },
    });
    mountTestShell([okDocument(document)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const restored = JSON.parse((await workspaceStorageOf().get()) ?? 'null') as {
      charts: Array<{ symbol: string; timeframe: string }>;
    };
    expect(restored.charts[0]?.symbol).toBe('coinbase:BTC-USD');
    view.unmount();

    // 形状不认识(没有 charts 数组):不猜、不抛,原样交回 Vela。
    const opaque: ChartDocument = {
      ...DEFAULT_CHART_DOCUMENT,
      workspace: { version: 1, whatever: true },
    };
    mountTestShell([okDocument(opaque)]);
    const second = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(JSON.parse((await workspaceStorageOf().get()) ?? 'null')).toEqual({
      version: 1,
      whatever: true,
    });
    second.unmount();
  });
});

describe('display 动作:后台做完,前端跟上', () => {
  /** 宿主推一帧(包在 act 里,状态更新才是批处理的)。 */
  async function deliverDisplay(action: string): Promise<void> {
    await flush(async () => {
      SilentSocket.instances.at(-1)?.deliver({ ch: 'evt', topic: 'display', action });
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
    });
  }

  const PUSHED = documentWith('COINBASE:BTC-USD', {
    timeframe: 'D',
    priceStyle: 'line',
    studies: [{ id: 's_host', language: 'pine', visible: true, title: 'EMA', source: 'plot(1)' }],
  });

  it('收到 chart.* 的 display 通知后重读文档:市场、画法与脚本指标都套上去', async () => {
    // 挂载时读默认文档;宿主写完后再读就是 PUSHED。
    let served = DEFAULT_CHART_DOCUMENT;
    mountTestShell([], undefined, undefined, [], false, () => okDocument(served));
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    served = PUSHED;
    await deliverDisplay('chart.set_symbol');

    expect(controller().getState().symbol).toBe('coinbase:BTC-USD');
    expect(controller().getState().timeframe).toBe('D');
    expect(controller().calls.priceStyles).toContain('line');
    // 按标题去重后再 addStudy:直连 addIndicator 的 handle id 与文档 id 对不上。
    expect(controller().calls.addStudy.map((study) => study.id)).toContain('s_host');
    view.unmount();
  });

  it('display 通知把宿主写入的画线铺回画布', async () => {
    let served = DEFAULT_CHART_DOCUMENT;
    mountTestShell([], undefined, undefined, [], false, () => okDocument(served));
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    served = {
      ...DEFAULT_CHART_DOCUMENT,
      drawings: [{ id: 'dw_host', type: 'trendline', points: [{ time: 1, price: 2 }] }],
    };
    await deliverDisplay('chart.add_drawing');

    expect(controller().calls.setDrawings.at(-1)).toEqual(served.drawings);
    expect(controller().getState().drawings).toEqual(served.drawings);
    view.unmount();
  });

  it('同一条指标重复通知不会画两遍', async () => {    let served = DEFAULT_CHART_DOCUMENT;
    mountTestShell([], undefined, undefined, [], false, () => okDocument(served));
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    served = PUSHED;
    await deliverDisplay('chart.apply_script');
    await deliverDisplay('chart.apply_script');

    expect(controller().calls.addStudy.filter((study) => study.id === 's_host')).toHaveLength(1);
    view.unmount();
  });

  it('同一指标的源码变了:按 id 原地换掉', async () => {
    let served = DEFAULT_CHART_DOCUMENT;
    mountTestShell([], undefined, undefined, [], false, () => okDocument(served));
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    served = PUSHED;
    await deliverDisplay('chart.apply_script');
    served = documentWith('COINBASE:BTC-USD', {
      timeframe: 'D',
      studies: [{ id: 's_host', language: 'pine', visible: true, title: 'EMA', source: 'plot(2)' }],
    });
    await deliverDisplay('chart.apply_script');

    expect(controller().calls.updateStudySource).toEqual([['s_host', 'plot(2)']]);
    expect(controller().getState().studies?.flatMap((study) => study.source ?? [])).toEqual(['plot(2)']);
    view.unmount();
  });

  it('文档里删掉的脚本指标也从画布上摘掉', async () => {
    let served = PUSHED;
    mountTestShell([], undefined, undefined, [], false, () => okDocument(served));
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    served = { ...DEFAULT_CHART_DOCUMENT };
    await deliverDisplay('chart.apply_script');

    expect(controller().calls.removeStudy).toEqual(['s_host']);
    expect((controller().getState().studies ?? []).filter((study) => study.source)).toHaveLength(0);
    view.unmount();
  });

  it('别的 display 动作(不是 chart.*)不碰这一页,也不多读一次文档', async () => {
    let served = DEFAULT_CHART_DOCUMENT;
    const server = mountTestShell([], undefined, undefined, [], false, () => okDocument(served));
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const before = controller().calls.addStudy.length;
    const reads = server.fetchCalls;

    served = PUSHED;
    await deliverDisplay('account.create');

    expect(controller().calls.addStudy).toHaveLength(before);
    expect(controller().getState().symbol).toBe('binance:BTC/USDT');
    expect(server.fetchCalls).toBe(reads);
    view.unmount();
  });

  it('重读失败只给一句可读告警,页面不消失', async () => {
    let working = true;
    mountTestShell([], undefined, undefined, [], false, () => (working ? okDocument(DEFAULT_CHART_DOCUMENT) : failed()));
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    working = false;
    await deliverDisplay('chart.set_symbol');

    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    expect(document.body.textContent).toContain(DICT_ZH['chart.notice.restoreFailed'].replace('{reason}', ''));
    view.unmount();
  });
});

describe('workspace 模式也铺根文档里的脚本指标', () => {
  const WORKSPACE_DOCUMENT: ChartDocument = {
    ...DEFAULT_CHART_DOCUMENT,
    workspace: { version: 1, activeCellId: 'c1', charts: [{ id: 'c1', symbol: 'binance:BTCUSDT', timeframe: '60' }] },
    studies: [
      { id: 's_root', language: 'pine', visible: true, title: '宿主写的', source: 'plot(close)' },
      // 原生指标由 workspace 的 native ledger 恢复:补一遍会多出一个。
      { id: 's_native', language: 'native', visible: true, title: 'Volume', nativeType: 'volume' },
    ],
  };

  it('挂载时补上根文档的脚本指标,跳过原生指标', async () => {
    mountTestShell([okDocument(WORKSPACE_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(controller().calls.addStudy.map((study) => study.id)).toEqual(['s_root']);
    view.unmount();
  });

  it('只铺活动 cell 的 studies', async () => {
    fake.cellId = 'c2';
    const document: ChartDocument = {
      ...DEFAULT_CHART_DOCUMENT,
      workspace: {
        version: 1,
        activeCellId: 'c2',
        charts: [
          { id: 'c1', symbol: 'binance:BTCUSDT', timeframe: '60' },
          { id: 'c2', symbol: 'BINANCE:ETHUSDT', timeframe: '60' },
        ],
      },
      studies: [
        { id: 's_c1', cellId: 'c1', language: 'pine', visible: true, title: '甲', source: 'plot(1)' },
        { id: 's_c2', cellId: 'c2', language: 'pine', visible: true, title: '乙', source: 'plot(2)' },
      ],
    };
    mountTestShell([okDocument(document)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(controller().calls.addStudy.map((study) => study.id)).toEqual(['s_c2']);
    view.unmount();
  });

  it('保存 studies 时按 cell 合并,不动别的 cell', async () => {
    fake.cellId = 'c2';
    const document: ChartDocument = {
      ...DEFAULT_CHART_DOCUMENT,
      workspace: {
        version: 1,
        activeCellId: 'c2',
        charts: [
          { id: 'c1', symbol: 'binance:BTCUSDT', timeframe: '60' },
          { id: 'c2', symbol: 'BINANCE:ETHUSDT', timeframe: '60' },
        ],
      },
      studies: [
        { id: 's_c1', cellId: 'c1', language: 'pine', visible: true, title: '甲', source: 'plot(1)' },
        { id: 's_c2', cellId: 'c2', language: 'pine', visible: true, title: '乙', source: 'plot(2)' },
      ],
    };
    const server = mountTestShell([okDocument(document)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    // 等恢复静默窗口结束，后续 emitStudies 才算用户编辑。
    await settleStudies();

    await flush(async () => {
      controller().emitStudies([
        { id: 's_c2', cellId: 'c2', language: 'pine', visible: true, title: '乙', source: 'plot(3)' },
      ]);
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
    });
    await settleStudies();

    const patches = server.writes.map((body) => body['patch'] as Record<string, unknown> | undefined);
    const last = [...patches].reverse().find((patch) => Array.isArray(patch?.['studies']));
    expect(last?.['studies']).toEqual([
      { id: 's_c1', cellId: 'c1', language: 'pine', visible: true, title: '甲', source: 'plot(1)' },
      { id: 's_c2', cellId: 'c2', language: 'pine', visible: true, title: '乙', source: 'plot(3)' },
    ]);
    expect((last?.['studies'] as Study[]).length).toBe(2);
    view.unmount();
  });

  it('用户删掉指标后文档也减掉(否则下次挂载会"复活")', async () => {
    const server = mountTestShell([okDocument(WORKSPACE_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await settleStudies();

    await flush(async () => {
      controller().emitStudies([]);
      for (let index = 0; index < 10; index += 1) await Promise.resolve();
    });
    await settleStudies();

    const patches = server.writes.map((body) => body['patch'] as Record<string, unknown> | undefined);
    expect(patches.some((patch) => Array.isArray(patch?.['studies']) && patch['studies'].length === 0))
      .toBe(true);
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.notice.studiesFailed'].replace('{message}', ''));
    view.unmount();
  });
});

describe('动作的注册与注销', () => {
  it('挂载时只注册截图这一个动作,卸载后一个都不留', async () => {
    // 设置请求永不结算:这条断言的是「动作同步注册」,设置晚到引发的重渲染不属于它,
    // 而让它在 act 之外发生只会刷一屏警告。
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)], undefined, () => new Promise<FetchResponseLike>(() => {}));
    const shell = getShell()!;
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));

    // 同步注册:还没等文档读完,动作就已经进了宿主看得见的那张表。
    // 文档与脚本动作在**宿主侧**(不需要页面在场),不该出现在这张表里。
    expect(shell.actions.get('chart.screenshot')).toBeDefined();
    for (const name of [
      'chart.get_state',
      'chart.set_symbol',
      'chart.set_timeframe',
      'chart.run_script',
      'chart.apply_script',
    ]) {
      expect(shell.actions.get(name), name).toBeUndefined();
    }

    await settle();
    view.unmount();
    expect(shell.actions.get('chart.screenshot')).toBeUndefined();
  });

  it('截图读到的是当前控制器(挂载前 ui-not-ready,挂载后能截)', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)], undefined, () => new Promise<FetchResponseLike>(() => {}));
    const shell = getShell()!;
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));

    // 控制器还没造:动作给出可重试的 ui-not-ready,而不是空结果。
    await expect(shell.actions.get('chart.screenshot')?.run({}))
      .rejects.toMatchObject({ code: 'ui-not-ready' });

    await settle();
    const result = await shell.actions.get('chart.screenshot')?.run({});
    expect(result).toMatchObject({ dataUrl: expect.stringMatching(/^data:image\/png;base64,/) });
    view.unmount();
  });
});

describe('卸载', () => {
  it('刷新(卸载再挂载)会重新读文档并重新造控制器', async () => {
    const shell = mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    void shell;
    const first = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(fake.created).toHaveLength(1);
    first.unmount();
    // 清理是异步的(先 flush 再 stop/destroy),所以等一轮微任务再断言。
    await settle();
    expect(controller().calls.destroy).toBe(1);

    const second = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(fake.created).toHaveLength(2);
    second.unmount();
  });

  it('文档还没回来就卸载:不会再造控制器,也不会报错', async () => {
    let resolveRead: ((value: FetchResponseLike) => void) | undefined;
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: () => new Promise<FetchResponseLike>((resolve) => { resolveRead = resolve; }),
    });

    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    view.unmount();
    resolveRead?.(okDocument(DEFAULT_CHART_DOCUMENT));
    await settle();
    expect(fake.created).toHaveLength(0);
  });
});

describe('布局菜单', () => {
  it('打开布局 popover;选预设/切同步都调控制器;onWorkspaceChange 更新计数', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await flush(() => { window.dispatchEvent(new Event(OPEN_LAYOUT_EVENT)); });
    expect(document.querySelector('.dsh-invest-layout-popover')).not.toBeNull();
    const preset = document.querySelector<HTMLButtonElement>('[data-layout="g2x2"]')!;
    await flush(() => { preset.click(); });
    expect(controller().calls.layouts).toContain('g2x2');
    expect(document.querySelector('.dsh-invest-layout-popover')).toBeNull();
    await flush(() => { window.dispatchEvent(new Event(OPEN_LAYOUT_EVENT)); });
    const toggle = document.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await flush(() => { toggle.click(); });
    expect(controller().calls.sync).toContainEqual(['symbol', true]);
    await flush(() => { document.querySelectorAll<HTMLButtonElement>('.dsh-invest-layout-custom-cell')[1]!.click(); });
    await flush(() => { document.querySelector<HTMLButtonElement>('.dsh-invest-layout-custom-button[data-primary="true"]')!.click(); });
    expect(document.querySelector('.dsh-invest-layout-popover')).toBeNull();
    await flush(() => {
      (controller().options['onWorkspaceChange'] as (info: WorkspaceInfo) => void)({
        id: 'g2x2', label: '4', rows: 2, cols: 2, cells: 4, sync: {},
      });
    });
    view.unmount();
  });
});


describe('布局弹窗开关', () => {
  it('同一个 topbar 事件第二次到达时关闭', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await flush(() => { window.dispatchEvent(new Event(OPEN_LAYOUT_EVENT)); });
    expect(document.querySelector('.dsh-invest-layout-popover')).not.toBeNull();
    await flush(() => { window.dispatchEvent(new Event(OPEN_LAYOUT_EVENT)); });
    expect(document.querySelector('.dsh-invest-layout-popover')).toBeNull();
    view.unmount();
  });
});

describe('布局弹窗定位', () => {
  it('按 topbar 触发的实际位置落在按钮下方', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const root = view.query('.dsh-invest-chart-root') as HTMLElement;
    const trigger = document.createElement('button');
    trigger.className = 'vela-widget-action-left';
    document.body.appendChild(trigger);
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 1000, height: 700, right: 1000, bottom: 700, x: 0, y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 200, top: 30, width: 34, height: 30, right: 234, bottom: 60, x: 200, y: 30,
      toJSON: () => ({}),
    } as DOMRect);
    await flush(() => { window.dispatchEvent(new Event(OPEN_LAYOUT_EVENT)); });
    const popover = document.querySelector<HTMLElement>('.dsh-invest-layout-popover')!;
    expect(popover.style.left).toBe('200px');
    expect(popover.style.top).toBe('64px');
    trigger.remove();
    view.unmount();
  });

  it('topbar 被 Vela 藏起来时清掉内联坐标,交给窄栏 CSS 定位', async () => {
    // 手机上布局入口在 Vela 底栏,桌面那颗 topbar 按钮 rect 为 0;继续按它定位
    // 会把弹层钉在左上角。这里钉住「量不到就退回 CSS」。
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const trigger = document.createElement('button');
    trigger.className = 'vela-widget-action-left';
    document.body.appendChild(trigger);
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    await flush(() => { window.dispatchEvent(new Event(OPEN_LAYOUT_EVENT)); });
    const popover = document.querySelector<HTMLElement>('.dsh-invest-layout-popover')!;
    expect(popover.style.left).toBe('');
    expect(popover.style.top).toBe('');
    trigger.remove();
    view.unmount();
  });
});

describe('workspace 状态存储', () => {
  it('控制器拿到 Vela storage 适配器;get/set 走 chart.json', async () => {
    const calls: string[] = [];
    mountTestShell([
      // 首读就带 workspace：storage.get 走本地快照，不再为它多打一条 GET。
      okDocument({ ...DEFAULT_CHART_DOCUMENT, workspace: { layout: '1' } }),
      okDocument({ ...DEFAULT_CHART_DOCUMENT, workspace: { layout: '1' } }),
      okDocument({ ...DEFAULT_CHART_DOCUMENT, workspace: { layout: '1' } }),
    ]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const storage = controller().options['workspaceStorage'] as {
      get(): Promise<string | null>;
      set(key: string, value: string): Promise<void>;
    };
    expect(storage).toBeDefined();
    calls.push(String(await storage.get()));
    await storage.set('dsh-invest-workspace', JSON.stringify({ layout: '1' }));
    expect(JSON.parse(calls[0]!).layout).toBe('1');
    view.unmount();

    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const bare = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const bareStorage = controller().options['workspaceStorage'] as { get(): Promise<string | null> };
    await expect(bareStorage.get()).resolves.toBeNull();
    bare.unmount();
  });

  it('workspace 写入带上每个 cell 的结构化标的', async () => {
    const shell = mountTestShell([
      okDocument({ ...DEFAULT_CHART_DOCUMENT, workspace: { layout: '1', activeCellId: 'c1', charts: [] } }),
      okDocument({ ...DEFAULT_CHART_DOCUMENT, workspace: { layout: '1', activeCellId: 'c1', charts: [] } }),
    ]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    fake.instruments = {
      c1: { venue: 'tencent', market: 'stock', ticker: '600519', region: 'cn', type: 'equity' },
    };
    const storage = controller().options['workspaceStorage'] as { set(key: string, value: string): Promise<void> };
    await flush(() => storage.set('dsh-invest-workspace', JSON.stringify({ layout: '1', charts: [] })));
    const patch = (shell.writes.at(-1) as { patch?: Record<string, unknown> } | undefined)?.patch;
    expect(patch?.['workspaceInstruments']).toEqual(fake.instruments);
    view.unmount();
  });
});

describe('扩展桥的失败路径', () => {
  it('回放调速写设置失败:第一行给出保存失败', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)], undefined, (init) => {
      if ((init?.method ?? 'GET') === 'PUT') throw new Error('磁盘满');
      return okSettings();
    });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    currentVelaExtensionsBridge()!.saveReplayInterval(500);
    await settle();
    expect(document.body.textContent).toContain(interpolate(DICT_ZH['chart.notice.saveFailed'], { message: '磁盘满' }));
    view.unmount();
  });
});

describe('设置对话框:打开、读取失败与保存', () => {
  /**
   * 点一下并把这次点击引发的异步链(设置 PUT/GET)在 act 作用域里跑完。
   *
   * 只 `click()` 然后断言会让 React 的后续 setState 落在 act 之外 —— 测试能过,
   * 但控制台会刷一屏 act 警告,而警告里藏着的才是真问题。
   */
  const press = async (element: Element | null): Promise<void> => {
    await flush(async () => {
      (element as HTMLElement | null)?.click();
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    });
  };

  /** portal 在 document.body 里,所以查询走 document。 */
  const q = (selector: string): HTMLElement => {
    const found = document.querySelector(selector);
    if (found === null) throw new Error(`找不到 ${selector}`);
    return found as HTMLElement;
  };

  afterEach(() => {
    // 失败用例可能留下一个 portal。
    document.body.innerHTML = '';
    setCurrentInvestService(undefined);
  });

  it('点齿轮打开对话框;Esc 关闭', async () => {
    /*
     * 关于页的更新面现在挂在 `ctx.invest.update` 上（`apply` 建好再写进当前服务），
     * 不再随壳下发；单挂 ChartPage 的测试要自己把它放进去。
     */
    let notify = (): void => {};
    let snapshot: import('../../../src/client/update/types.ts').InvestUpdateState = {
      phase: 'idle', allowed: true, channel: 'latest', channelWritable: true, channelSwitching: false,
    };
    setCurrentInvestService({
      update: {
        subscribe(listener: () => void) { notify = listener; return () => { notify = (): void => {}; }; },
        getSnapshot: () => snapshot,
        async check() {
          snapshot = { ...snapshot, phase: 'error', failure: 'boom' };
          notify();
        },
        async start() {},
        async setChannel() {},
        dismiss() {},
        setAllowed() {},
        dispose() {},
      },
      providerConfigPanels: { list: () => [] },
    } as never);
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await openSettings();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(q('.dsh-invest-dialog').getAttribute('aria-modal')).toBe('true');

    // 关于页的「检查更新」走壳的设置客户端(这里是同一个注入的 fetch)。
    await press([...document.querySelectorAll('.dsh-invest-dialog-tab')].at(-1) ?? null);
    await press(q('.dsh-invest-dialog-update .dsh-invest-dialog-button'));
    expect(q('.dsh-invest-dialog-update').textContent).toContain('检查更新失败');

    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    view.unmount();
  });

  it('设置读取失败:图表照常画,对话框给出可读错误;重试后恢复', async () => {
    // 挂载与打开对话框都可能读设置；失败态要一直保持到用户点重试。
    let recovered = false;
    mountTestShell(
      [okDocument(documentWith('COINBASE:BTC-USD'))],
      undefined,
      () => (recovered ? okSettings() : failed()),
    );
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    // fail open:框架、画布与降级前的标的都在。
    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    expect(controller().options['symbol']).toBe('coinbase:BTC-USD');

    await openSettings();
    expect(q('.dsh-invest-dialog-state').textContent)
      .toContain(interpolate(DICT_ZH['prefs.loadFailed'], { message: '磁盘不可读' }));

    recovered = true;
    await press(q('.dsh-invest-dialog-state .dsh-invest-dialog-button'));
    await settle();
    expect(document.querySelectorAll('.dsh-invest-dialog-tab')).toHaveLength(6);
    view.unmount();
  });

  it('保存只写设置:不碰图表标的,也不会出现「当前源」字段', async () => {
    let put: InvestSettings | undefined;
    mountTestShell(
      [okDocument(documentWith('BINANCE:BTCUSDT'))],
      undefined,
      (init) => {
        if ((init?.method ?? 'GET') === 'PUT') {
          put = JSON.parse(String(init?.body)) as InvestSettings;
          return okSettings(put);
        }
        return okSettings(DEFAULT_SETTINGS);
      },
    );
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await openSettings();
    const footer = [...document.querySelectorAll('.dsh-invest-dialog-footer .dsh-invest-dialog-button')] as HTMLElement[];
    await press(footer.at(-1) ?? null);

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(controller().getState().symbol).toBe('binance:BTCUSDT');
    view.unmount();
  });

  it('保存失败:对话框留在原地显示原因,图表不切换', async () => {
    mountTestShell(
      [okDocument(documentWith('BINANCE:BTCUSDT'))],
      undefined,
      (init) => ((init?.method ?? 'GET') === 'PUT' ? failed() : okSettings(DEFAULT_SETTINGS)),
    );
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await openSettings();
    const footer = [...document.querySelectorAll('.dsh-invest-dialog-footer .dsh-invest-dialog-button')] as HTMLElement[];
    await press(footer.at(-1) ?? null);

    expect(q('.dsh-invest-dialog-error').textContent).toContain('保存失败');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(controller().getState().symbol).toBe('binance:BTCUSDT');
    view.unmount();
  });

  it('设置晚到:自定义数据源在控制器建好之后补注册,并解开挂起的加载', async () => {
    let release: ((response: FetchResponseLike) => void) | undefined;
    const custom = normalizeSettings({
      custom: [{ id: 'myapi', label: 'My API', urlTemplate: 'https://example.test/bars' }],
    });
    mountTestShell(
      [okDocument(documentWith('MYAPI:BTC'))],
      undefined,
      () => new Promise<FetchResponseLike>((resolve) => { release = resolve; }),
    );
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    /*
     * 只注册「这张图用到的 venue」之后,建控制器时表里只有文档里的源;文档写的是
     * `MYAPI:BTC`,而 `myapi` 还不存在于设置里(设置还没到),所以这里为空。
     */
    expect(providerIdsSeen.at(-1)).toEqual([]);

    await flush(async () => {
      release?.(okSettings(custom));
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    });
    expect(controller().calls.ensureProviders.at(-1)).toEqual(['myapi']);
    view.unmount();
  });
});


describe('插件 venue', () => {
  /** 一个带 venue 的插件源。 */
  const tencent = {
    id: 'tencent',
    label: '腾讯行情',
    assetClass: 'equity',
    marketType: 'stock',
    venue: { id: 'tencent', timeframes: ['1', 'D'], maxLimit: 320 },
  };

  it('/sources 的 venue 进 provider 表,周期表进 host adapter', async () => {
    mountTestShell(
      [okDocument(documentWith('TENCENT:600519'))],
      undefined,
      undefined,
      [tencent, { id: 'meta-only', label: '元数据源' }],
    );
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(providerIdsSeen.at(-1)).toContain('tencent');
    expect(createHostProvider('tencent').info().supportedTimeframes).toEqual(['1', 'D']);
    view.unmount();
  });





  it('空图兜底取当前可用 venue 的第一个,而不是写死的 binance', async () => {
    const longTail = {
      id: 'kucoin',
      label: 'KuCoin',
      assetClass: 'crypto',
      venue: { id: 'kucoin', timeframes: ['D'], maxLimit: 500 },
    };
    mountTestShell(
      [okDocument(DEFAULT_CHART_DOCUMENT)],
      undefined,
      undefined,
      [longTail],
    );
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(providerIdsSeen.at(-1)).toEqual(['kucoin']);
    view.unmount();
  });

  it('一个可用源都没有时保持空表,不编一个 venue 出来', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(providerIdsSeen.at(-1)).toEqual([]);
    view.unmount();
  });

  it('插件源读取失败:图表照常画,只是少一个 provider', async () => {
    mountTestShell(
      [okDocument(DEFAULT_CHART_DOCUMENT)],
      undefined,
      undefined,
      [],
      true,
    );
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    expect(view.query('.dsh-invest-chart-canvas')).not.toBeNull();
    expect(controller().getState().symbol).toBe('binance:BTC/USDT');
    view.unmount();
  });

  it('保存不动标的:TENCENT 文档原样留着', async () => {
    let put: InvestSettings | undefined;
    mountTestShell(
      [okDocument(documentWith('TENCENT:600519'))],
      undefined,
      (init) => {
        if ((init?.method ?? 'GET') === 'PUT') {
          put = JSON.parse(String(init?.body)) as InvestSettings;
          return okSettings(put);
        }
        return okSettings(DEFAULT_SETTINGS);
      },
      [tencent],
    );
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    await openSettings();
    const footer = [...document.querySelectorAll('.dsh-invest-dialog-footer .dsh-invest-dialog-button')] as HTMLElement[];
    await flush(async () => {
      footer.at(-1)?.click();
      await new Promise((resolve) => { setTimeout(resolve, 0); });
    });

    expect(controller().getState().symbol).toBe('tencent:600519');
    view.unmount();
  });
});

describe('多图：slug 与 flush 句柄', () => {
  it('给了 slug 后所有文档请求都打 /charts/{slug}，不再碰 /chart', async () => {
    const urls: string[] = [];
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: async (input) => {
        urls.push(input);
        if (input.includes('/settings')) return okSettings();
        if (input.includes('/sources')) return { ok: true, status: 200, json: async () => ({ sources: [] }) };
        return okDocument(DEFAULT_CHART_DOCUMENT);
      },
    });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    expect(urls).toContain('/dsh-invest/charts/btc-1h');
    expect(urls).not.toContain('/dsh-invest/chart');
    view.unmount();
  });

  it('导入的无 workspace 旧图：种子升级把 origin.appliedRevision 追平', async () => {
    fake.workspaceState = { layout: '1', charts: [] };
    const doc: ChartDocument = {
      ...DEFAULT_CHART_DOCUMENT,
      origin: { kind: 'file', importedAt: 1, appliedRevision: 0 },
    };
    const calls: Array<{ url: string; body?: string }> = [];
    mountShell(new TestCtx(), {
      WebSocketImpl: SilentSocket as unknown as new (url: string) => WebSocketLike,
      fetchImpl: async (input, init) => {
        calls.push({ url: input, ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
        if (input.includes('/settings')) return okSettings();
        if (input.includes('/sources')) return { ok: true, status: 200, json: async () => ({ sources: [] }) };
        return okDocument(doc);
      },
    });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const post = calls.filter((call) => call.url === '/dsh-invest/charts/btc-1h' && call.body !== undefined).at(-1);
    const body = JSON.parse(post!.body!) as { patch: { workspace?: unknown; origin?: { appliedRevision?: number } }; baseRevision: number };
    expect(body.patch.workspace).toBeDefined();
    expect(body.patch.origin?.appliedRevision).toBe(body.baseRevision + 1);
    view.unmount();
  });

  it('flush 会把 Vela 还没入队的 workspace 状态补写一次，且没变时不重复写', async () => {
    /*
     * 防抖的真实形状：控制器里的状态已经变了，但 `storage.set` 还没被调用。
     * flush 必须主动去要一份当前状态 —— 只等 write 队列会立刻返回，切 tab 就丢了它。
     */
    fake.workspaceState = { layout: '1' };
    const tracker = mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const seen: Array<(() => Promise<void>) | undefined> = [];
    const view = mount(createElement(ChartPage, {
      slug: 'btc-1h',
      t,
      registerFlush: (fn: (() => Promise<void>) | undefined) => { seen.push(fn); },
    }));
    await settle();
    const flushFn = seen.at(-1)!;

    fake.workspaceState = { layout: '4' };
    const before = tracker.fetchCalls;
    await flushFn();
    const afterFirst = tracker.fetchCalls;
    expect(afterFirst).toBeGreaterThan(before);

    await flushFn();
    // 状态没变：第二次 flush 不该再写一遍。
    expect(tracker.fetchCalls).toBe(afterFirst);
    view.unmount();
  });

  it('registerFlush：挂载后交出函数，卸载后收回 undefined', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const seen: Array<(() => Promise<void>) | undefined> = [];
    const view = mount(createElement(ChartPage, {
      slug: 'btc-1h',
      t,
      registerFlush: (fn: (() => Promise<void>) | undefined) => { seen.push(fn); },
    }));
    await settle();

    const flushFn = seen.at(-1);
    expect(typeof flushFn).toBe('function');
    // 排空一次不该抛：它等的是画线同步与 workspace 写入队列（都可能是空的）。
    await flushFn?.();

    view.unmount();
    expect(seen.at(-1)).toBeUndefined();
  });
});

describe('标的搜索文案', () => {
  it('把实时翻译交给控制器（切语言不重建图）', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    const controller = lastController();
    const translate = controller.options['translate'] as () => (key: string) => string;
    expect(translate()('symbolSearch.title')).toBe('品种搜索');
    view.unmount();
  });
});

describe('旧文档身份', () => {
  const sources = [{
    id: 'tencent',
    venue: { id: 'tencent', timeframes: ['1', '60', 'D'], markets: [{ family: 'stock' }, { family: 'etf' }] },
  }];

  it('venue 已不在源表：卡片改成换标的，并把 ticker 预填进搜索', async () => {
    mountTestShell([okDocument(documentWith('hyperliquid.host:BTC', { timeframe: '60' }))], undefined, undefined, sources);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await flush(() => { controller().emitStatus({ kind: 'unavailable', message: 'x' }); });

    expect(view.text()).toContain(
      interpolate(DICT_ZH['chart.status.unresolved'], { symbol: 'hyperliquid.host:BTC' }),
    );
    const action = view.queryAll('.dsh-invest-chart-empty-action')[0] as HTMLButtonElement;
    expect(action.textContent).toBe(DICT_ZH['chart.action.pickSymbol']);
    await flush(() => { action.click(); });
    expect(controller().calls.openSymbolSearch).toEqual(['BTC']);
    view.unmount();
  });

  it('市场轴已不在源的声明里：去掉市场轴并按同一标的写回文档', async () => {
    const document = {
      ...DEFAULT_CHART_DOCUMENT,
      instrument: { venue: 'tencent', market: 'gone', ticker: '000021' },
      symbol: 'tencent:gone:000021',
      timeframe: '60',
    } as ChartDocument;
    const server = mountTestShell([okDocument(document)], undefined, undefined, sources);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await flush(async () => { for (let index = 0; index < 10; index += 1) await Promise.resolve(); });

    expect(lastController().getState().symbol).toBe('tencent:000021');
    const patches = server.writes.map((body) => body['patch'] as Record<string, unknown> | undefined);
    expect(patches.some((patch) => JSON.stringify(patch?.['instrument']) === JSON.stringify({ venue: 'tencent', ticker: '000021' }))).toBe(true);
    view.unmount();
  });
});

describe('换源建议', () => {
  it('数据源不可用时把候选源画成按钮，点一下切到那个源', async () => {
    mountTestShell([okDocument(documentWith('tencent:600519', { timeframe: '1d' }))]);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        name: '贵州茅台',
        candidates: [
          { instrument: 'eastmoney.sh.stock:600519', venue: 'eastmoney.sh.stock', ticker: '600519' },
          // 当前标的自己不该重复画成一个按钮。
          { instrument: 'tencent:600519', venue: 'tencent', ticker: '600519' },
        ],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();
    await flush(() => { controller().emitStatus({ kind: 'unavailable', message: '数据源不可用' }); });
    await flush(async () => { await Promise.resolve(); });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/catalog/alternatives?venue=tencent&ticker=600519&timeframe=1d'),
      expect.anything(),
    );
    const buttons = view.queryAll('.dsh-invest-chart-empty-action');
    const target = buttons.find((one) => one.textContent?.includes('eastmoney.sh.stock'));
    expect(target?.textContent).toContain('600519');
    expect(buttons.filter((one) => one.textContent?.includes('tencent'))).toHaveLength(0);

    await flush(() => { (target as HTMLButtonElement | undefined)?.click(); });
    expect(controller().getState().symbol).toBe('eastmoney.sh.stock:600519');
    view.unmount();
  });
});

describe('失败通知', () => {
  it('保存失败弹通知,连续两次只留一张', async () => {
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)], undefined, (init) => {
      if ((init?.method ?? 'GET') === 'PUT') throw new Error('磁盘满');
      return okSettings();
    });
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    currentVelaExtensionsBridge()!.saveReplayInterval(500);
    await settle();
    const saves = (): Element[] => [...document.querySelectorAll('[role="status"], [role="alert"]')]
      .filter((one) => one.textContent?.includes('画线未能保存') === true);
    expect(saves()).toHaveLength(1);
    expect(saves()[0]!.textContent).toContain(interpolate(DICT_ZH['chart.notice.saveFailed'], { message: '磁盘满' }));

    // 同一个失败再来一次:原地更新,不叠第二张。
    currentVelaExtensionsBridge()!.saveReplayInterval(2000);
    await settle();
    expect(saves()).toHaveLength(1);
    view.unmount();
  });
});

describe('实时连接', () => {
  it('断线持续 3 秒才说,首帧的连接中不算断线', async () => {
    vi.useFakeTimers();
    mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    const view = mount(createElement(ChartPage, { slug: 'btc-1h', t }));
    await settle();

    // 首帧 mux 还在连:先不能说。
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.status.liveDown']);
    await flush(async () => { await vi.advanceTimersByTimeAsync(2999); });
    expect(document.body.textContent).not.toContain(DICT_ZH['chart.status.liveDown']);

    await flush(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(document.body.textContent).toContain(DICT_ZH['chart.status.liveDown']);
    view.unmount();
  });
});

describe('跨会话写回', () => {
  it('页面卸载前换了会话:挂起的画线不写进新会话', async () => {
    const mounted = mountTestShell([okDocument(DEFAULT_CHART_DOCUMENT)]);
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    const view = mount(createElement(ChartPage, { slug: 'cross', t }));
    await settle();

    const line: Drawing = { id: 'd1', type: 'trend', points: [{ time: 1_700_000_000_000, price: 1.5 }] };
    await flush(() => { controller().emitDrawings([line]); });

    // 画线还在防抖窗口里:先换会话,再卸载 —— 提交阶段才是 flush 真正跑的时刻。
    setSessionId('session-b');
    setRequestWorkspace('/ws/b');
    view.unmount();
    await flush(async () => { await Promise.resolve(); await Promise.resolve(); });

    const posted = mounted.requests
      .filter((request) => request.method === 'POST')
      .map((request) => request.headers?.['x-dsh-invest-session']);
    expect(posted).not.toContain('session-b');
  });
});
