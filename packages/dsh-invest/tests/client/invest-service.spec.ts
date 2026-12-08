// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 插件宿主(核心 client 半)的单测。
 *
 * 这一层没有 DOM、没有 React —— 它是纯状态机,所以每条纪律都能被单独钉住。
 * 最值钱的三条:
 * - **快照引用只在变更时换新**(否则 `useSyncExternalStore` 会无限重渲染);
 * - **无操作不提交**(重复聚焦已置顶的窗口、把活动标的设成同一个值,都不该自增版本);
 * - **显示哪个标的是派生值**(位置:改一个图,其它图跟不跟)。
 */

import { describe, expect, it, vi } from 'vitest';
import { fakeDetailFace } from './helpers/detail-face.ts';
import { instrumentId } from '../../src/shared/market/ids.ts';
import { createElement } from 'react';
import type { InvestDataApi } from '../../src/client/data-api.ts';

vi.mock('../../src/client/diagnostics.ts', () => ({ reportToHost: vi.fn() }));
import { reportToHost } from '../../src/client/diagnostics.ts';

import {
  INVEST_FEATURES,
  INVEST_SERVICE_VERSION,
  createInvestWorkbenchService,
  displayedInstrument,
  globalScope,
  scopeKey,
  sessionScope,
  workspaceScope,
  type InvestWindow,
  type WindowTypeDescriptor,
} from '../../src/client/invest/index.ts';

/** 造一个服务,并把 warn 收进数组。 */
function makeService() {
  const warnings: string[] = [];
  const service = createInvestWorkbenchService({ warn: (message) => { warnings.push(message); }, instrumentDetail: fakeDetailFace() });
  return { service, warnings };
}

/** 一个最小的窗口类型描述符。 */
function windowType(patch: Partial<WindowTypeDescriptor> = {}): WindowTypeDescriptor {
  return {
    id: 'test:chart',
    title: () => '图表',
    component: () => createElement('div'),
    ...patch,
  };
}

/** 一个最小的 widget 描述符。 */
function widget(id = 'test:clock') {
  return { id, title: '时钟', component: () => createElement('div') };
}

/** 一个最小的数据视图描述符。 */
function dataView(id = 'test:kline') {
  return {
    id,
    title: 'K 线',
    request: () => ({
      kind: 'series' as const,
      request: {
        instrumentId: instrumentId('inst-1'),
        resolution: '1d' as const,
        asOf: { kind: 'latest' as const },
        fields: ['close' as const],
        range: {},
      },
      scope: { venue: 'SSE', assetClass: 'equity' as const },
    }),
    component: () => createElement('div'),
  };
}

describe('作用域', () => {
  it('三种作用域与它们的稳定键', () => {
    expect(globalScope()).toEqual({ kind: 'global', workspaceId: null, sessionId: null });
    expect(workspaceScope('w1')).toEqual({ kind: 'workspace', workspaceId: 'w1', sessionId: null });
    expect(sessionScope('s1')).toEqual({ kind: 'session', workspaceId: null, sessionId: 's1' });
    // 会话知道自己的工作区时带上它(数据面的归属依据)。
    expect(sessionScope('s1', 'w1').workspaceId).toBe('w1');
    expect(scopeKey(globalScope())).toBe('global');
    expect(scopeKey(workspaceScope('w1'))).toBe('workspace:w1');
    expect(scopeKey(sessionScope('s1'))).toBe('session:s1');
    // id 缺失也要给出稳定键(而不是 `...:undefined`)。
    expect(scopeKey({ kind: 'session', workspaceId: null, sessionId: null })).toBe('session:');
    expect(scopeKey({ kind: 'workspace', workspaceId: null, sessionId: null })).toBe('workspace:');
  });

  it('工作区是**数据边界**:同一会话 id 在不同工作区是两套状态', () => {
    const a = workspaceScope('w1');
    const b = workspaceScope('w2');
    expect(scopeKey(a)).not.toBe(scopeKey(b));
  });
});

describe('注册表', () => {
  it('三张注册表各自独立,重复 id 抛错', () => {
    const { service } = makeService();
    service.registerWindowType(windowType());
    service.registerWidget(widget());
    service.registerDataView(dataView());
    expect(() => service.registerWindowType(windowType())).toThrow('已经注册过了');
    expect(service.registrations().windowTypes.map((item) => item.id)).toEqual(['test:chart']);
    expect(service.registrations().widgets).toHaveLength(1);
    expect(service.registrations().dataViews).toHaveLength(1);
  });

  it('注销靠返回的 disposer,而且它是身份检查过的', () => {
    const { service } = makeService();
    const unregister = service.registerWidget(widget());
    expect(service.registrations().widgets).toHaveLength(1);
    unregister();
    expect(service.registrations().widgets).toEqual([]);
    // 再调一次:没有副作用(幂等)。
    unregister();
    expect(service.registrations().widgets).toEqual([]);
  });

  it('版本与能力清单:', () => {
    const { service } = makeService();
    expect(service.version).toBe(INVEST_SERVICE_VERSION);
    expect(service.features).toBe(INVEST_FEATURES);
    expect(service.features).toContain('windowType');
    expect(service.features).toContain('linkInstrument');



    // 版本可以被显式覆盖(诊断用);但能力探测一律看 features,不看版本号。
    const pinned = createInvestWorkbenchService({ warn: () => { /* 静音 */ }, version: '9.9.9', instrumentDetail: fakeDetailFace() });
    expect(pinned.version).toBe('9.9.9');
  });
});

describe('开窗', () => {
  it('打开一个窗口:默认几何、联动开、标的继承活动标的', () => {
    const { service } = makeService();
    service.registerWindowType(windowType());
    const scope = sessionScope('s1');
    service.setActiveInstrument({ venue: 'test', ticker: 'inst-1' }, scope);
    const id = service.openWindow({ typeId: 'test:chart' }, scope);
    expect(id).toBe('win:1');
    const snapshot = service.getSnapshot(scope);
    expect(snapshot.windows).toHaveLength(1);
    expect(snapshot.windows[0]).toMatchObject({
      id: 'win:1',
      typeId: 'test:chart',
      title: '图表',
      state: 'normal',
      home: 'float',
      link: true,
      instrument: { venue: 'test', ticker: 'inst-1' },
      visible: true,
      z: 1,
    });
    expect(snapshot.version).toBe(2); // 设置标的 +1,开窗 +1
  });

  it('描述符默认几何 → 种子覆盖几何 → 否则级联(且级联循环,不越跑越远)', () => {
    const { service } = makeService();
    service.registerWindowType(windowType({ geometry: { w: 800, h: 600 } }));
    const scope = globalScope();
    const first = service.getSnapshot(scope);
    service.openWindow({ typeId: 'test:chart' }, scope);
    const a = service.getSnapshot(scope).windows[0] as InvestWindow;
    expect(a.geometry).toEqual({ x: 48, y: 48, w: 800, h: 600 });
    service.openWindow({ typeId: 'test:chart', geometry: { x: 10, y: 20 } }, scope);
    const b = service.getSnapshot(scope).windows[1] as InvestWindow;
    expect(b.geometry).toEqual({ x: 10, y: 20, w: 800, h: 600 });
    // 级联:偏移是**循环**的(不会无限往外跑)。
    // 注意 window[1] 是带种子几何的那个,它不参与级联 —— 别拿它当对照。
    for (let index = 0; index < 6; index += 1) service.openWindow({ typeId: 'test:chart' }, scope);
    const windows = service.getSnapshot(scope).windows;
    expect(windows.length).toBe(8);
    expect(windows[2]?.geometry).toMatchObject({ x: 48 + 2 * 28, y: 48 + 2 * 24 });
    // count 6 ⇒ 6 % 6 = 0 ⇒ 回到起点。
    expect(windows[6]?.geometry).toEqual({ x: 48, y: 48, w: 800, h: 600 });
    // count 7 ⇒ step 1,与"若 window[1] 走级联"的偏移相同。
    expect(windows[7]?.geometry).toEqual({ x: 76, y: 72, w: 800, h: 600 });
    expect(first.windows).toHaveLength(0);
  });

  it('标题可以在种子里覆盖(thunk 会求值)', () => {
    const { service } = makeService();
    service.registerWindowType(windowType({ title: () => '动态标题' }));
    const scope = globalScope();
    service.openWindow({ typeId: 'test:chart', title: '我改的名字' }, scope);
    expect(service.getSnapshot(scope).windows[0]?.title).toBe('我改的名字');
    service.openWindow({ typeId: 'test:chart' }, scope);
    expect(service.getSnapshot(scope).windows[1]?.title).toBe('动态标题');
  });

  it('标题写成普通字符串也支持(不是所有描述符都需要跟随语言)', () => {
    const { service } = makeService();
    service.registerWindowType(windowType({ title: '静态标题' }));
    const scope = globalScope();
    service.openWindow({ typeId: 'test:chart' }, scope);
    expect(service.getSnapshot(scope).windows[0]?.title).toBe('静态标题');
  });

  it('未注册的类型要抛(而不是画一个空窗口)', () => {
    const { service } = makeService();
    expect(() => service.openWindow({ typeId: 'nope:type' }, globalScope()))
      .toThrow("窗口类型 'nope:type' 还没注册");
  });

  it('描述符要求、而核心没有的能力 ⇒ 拒绝注册(第二道防护)', () => {
    const { service } = makeService();
    service.registerWindowType(windowType({ requires: ['windowType', 'timeTravel'] }));
    expect(() => service.openWindow({ typeId: 'test:chart' }, globalScope()))
      .toThrow('需要核心能力 timeTravel');
    // 全部具备时正常打开。
    service.registerWindowType(windowType({ id: 'test:chart2', requires: ['windowType'] }));
    expect(service.openWindow({ typeId: 'test:chart2' }, globalScope())).toBe('win:1');
  });

  it('singleton:第二次打开变成聚焦同一个窗口', () => {
    const { service } = makeService();
    service.registerWindowType(windowType({ singleton: true }));
    const scope = globalScope();
    const first = service.openWindow({ typeId: 'test:chart' }, scope);
    const second = service.openWindow({ typeId: 'test:chart' }, scope);
    expect(second).toBe(first);
    expect(service.getSnapshot(scope).windows).toHaveLength(1);
  });
});

describe('窗口状态', () => {
  it('关窗:返回是否真的关掉了', () => {
    const { service } = makeService();
    service.registerWindowType(windowType());
    const scope = globalScope();
    const id = service.openWindow({ typeId: 'test:chart' }, scope);
    expect(service.closeWindow(id, scope)).toBe(true);
    expect(service.getSnapshot(scope).windows).toEqual([]);
    expect(service.closeWindow(id, scope)).toBe(false);
  });

  it('聚焦:提到最上;已经在最上时**不提交**(否则一次点击全工作台重渲染)', () => {
    const { service } = makeService();
    service.registerWindowType(windowType());
    const scope = globalScope();
    const first = service.openWindow({ typeId: 'test:chart' }, scope);
    const second = service.openWindow({ typeId: 'test:chart' }, scope);
    expect(service.getSnapshot(scope).windows.map((win) => win.id)).toEqual([first, second]);
    expect(service.focusWindow(first, scope)).toBe(true);
    const raised = service.getSnapshot(scope);
    expect(raised.windows.map((win) => win.id)).toEqual([second, first]);
    const version = raised.version;
    expect(service.focusWindow(first, scope)).toBe(true);
    expect(service.getSnapshot(scope).version).toBe(version);
    expect(service.focusWindow('win:999', scope)).toBe(false);
  });

  it('改窗口:几何是合并、其余是整字段替换,并且重算可见性', () => {
    const { service } = makeService();
    service.registerWindowType(windowType());
    const scope = globalScope();
    const id = service.openWindow({ typeId: 'test:chart' }, scope);
    expect(service.updateWindow(id, { geometry: { x: 5 } }, scope)).toBe(true);
    const moved = service.getSnapshot(scope).windows[0] as InvestWindow;
    expect(moved.geometry).toMatchObject({ x: 5, y: 48, w: 560, h: 380 });
    expect(service.updateWindow(id, { title: '改名', state: 'minimized', link: false, instrument: null, meta: { a: 1 } }, scope)).toBe(true);
    const patched = service.getSnapshot(scope).windows[0] as InvestWindow;
    expect(patched).toMatchObject({ title: '改名', state: 'minimized', link: false, instrument: null, meta: { a: 1 }, visible: false });
    expect(service.updateWindow(id, { state: 'maximized' }, scope)).toBe(true);
    expect(service.getSnapshot(scope).windows[0]?.visible).toBe(true);
    expect(service.updateWindow('win:999', { title: 'x' }, scope)).toBe(false);
  });

  it('活动标的:设成同一个值不提交', () => {
    const { service } = makeService();
    const scope = globalScope();
    const before = service.getSnapshot(scope);
    service.setActiveInstrument({ venue: 'test', ticker: 'inst-1' }, scope);
    expect(service.getSnapshot(scope).version).toBe(before.version + 1);
    const version = service.getSnapshot(scope).version;
    service.setActiveInstrument({ venue: 'test', ticker: 'inst-1' }, scope);
    expect(service.getSnapshot(scope).version).toBe(version);
    service.setActiveInstrument(null, scope);
    expect(service.getSnapshot(scope).activeInstrument).toBeNull();
  });
});

describe('联动位(窗口管理器最容易做错的一处)', () => {
  /** 造一个窗口视图。 */
  function win(patch: Partial<InvestWindow> = {}): InvestWindow {
    return {
      id: 'win:1', typeId: 'test:chart', title: 't',
      geometry: { x: 0, y: 0, w: 1, h: 1 }, state: 'normal', home: 'float',
      z: 1, link: true, instrument: null, meta: null, visible: true,
      ...patch,
    };
  }

  it('联动开 ⇒ 只看活动标的(不看自己那个)', () => {
    expect(displayedInstrument(win({ link: true, instrument: { venue: 'test', ticker: 'own' } }), { venue: 'test', ticker: 'active' }))
      .toEqual({ venue: 'test', ticker: 'active' });
  });

  it('联动关 ⇒ 有自己绑定的就用它,否则退回活动标的', () => {
    expect(displayedInstrument(win({ link: false, instrument: { venue: 'test', ticker: 'own' } }), { venue: 'test', ticker: 'active' }))
      .toEqual({ venue: 'test', ticker: 'own' });
    expect(displayedInstrument(win({ link: false, instrument: null }), { venue: 'test', ticker: 'active' }))
      .toEqual({ venue: 'test', ticker: 'active' });
  });

  it('两边都没有 ⇒ null(而不是抛错)', () => {
    expect(displayedInstrument(win({ link: true }), null)).toBeNull();
    expect(displayedInstrument(win({ link: false }), null)).toBeNull();
  });
});

describe('快照与订阅', () => {
  it('同一作用域在两次变更之间返回同一个对象', () => {
    const { service } = makeService();
    const scope = globalScope();
    const first = service.getSnapshot(scope);
    expect(service.getSnapshot(scope)).toBe(first);
    service.registerWindowType(windowType());
    service.openWindow({ typeId: 'test:chart' }, scope);
    expect(service.getSnapshot(scope)).not.toBe(first);
  });

  it('作用域彼此隔离', () => {
    const { service } = makeService();
    service.registerWindowType(windowType());
    service.openWindow({ typeId: 'test:chart' }, sessionScope('s1'));
    expect(service.getSnapshot(sessionScope('s1')).windows).toHaveLength(1);
    expect(service.getSnapshot(sessionScope('s2')).windows).toEqual([]);
  });

  it('订阅:变更时通知,退订后不再通知', () => {
    const { service } = makeService();
    let seen = 0;
    const off = service.subscribe(() => { seen += 1; });
    const scope = globalScope();
    service.setActiveInstrument({ venue: 'test', ticker: 'inst-1' }, scope);
    expect(seen).toBe(1);
    off();
    service.setActiveInstrument({ venue: 'test', ticker: 'inst-2' }, scope);
    expect(seen).toBe(1);
  });

  it('坏订阅者被隔离,而且说出来', () => {
    const { service, warnings } = makeService();
    const seen: string[] = [];
    service.subscribe(() => { seen.push('坏'); throw new Error('读错字段'); });
    service.subscribe(() => { seen.push('好'); });
    service.setActiveInstrument({ venue: 'test', ticker: 'inst-1' }, globalScope());
    expect(seen).toEqual(['坏', '好']);
    expect(warnings[0]).toContain('工作空间: 订阅者抛错,已隔离(读错字段)');
  });
});

describe('自选扩展面', () => {
  it('能力清单含 watchlist,服务面暴露同一个注册表', () => {
    const { service } = makeService();
    expect(service.features).toContain('watchlist');
    expect(service.features).toContain('quoteFields');
    expect(service.watchlist.features).toContain('watchlist:columns');
    const dispose = service.watchlist.registerColumn({
      id: 'test:pe',
      title: 'PE',
      width: 64,
      cell: () => null,
    });
    expect(service.watchlist.snapshot().columns.map((one) => one.id)).toEqual(['test:pe']);
    dispose();
    expect(service.watchlist.snapshot().columns).toEqual([]);
  });

  it('加一列不会让所有窗口快照换新(自选与窗口两个生命周期)', () => {
    const { service } = makeService();
    const scope = globalScope();
    const first = service.getSnapshot(scope);
    service.watchlist.registerColumn({ id: 'test:pe', title: 'PE', width: 64, cell: () => null });
    expect(service.getSnapshot(scope)).toBe(first);
  });
});


describe('标的详情服务面', () => {
  it('service.instrumentDetail 就是注入的那个 face', () => {
    const face = fakeDetailFace();
    const service = createInvestWorkbenchService({ warn: () => { /* 静音 */ }, instrumentDetail: face });
    expect(service.instrumentDetail).toBe(face);
  });
});

describe('数据集服务面(ctx.invest.data)', () => {
  /** 契约上的数据面替身（dataset + 场景两个入口）。 */
  function fakeDataApi(): InvestDataApi {
    return {
      subscribe: () => () => { /* 替身不退订 */ },
      refresh: () => { /* 替身不刷新 */ },
      peek: () => undefined,
      status: () => 'live' as const,
      scene: {
        subscribe: () => () => { /* 替身不退订 */ },
        refresh: () => { /* 替身不刷新 */ },
        peek: () => undefined,
      },
    };
  }

  it('service.data 就是注入的数据面,能力清单宣告 datasets', () => {
    const data = fakeDataApi();
    const service = createInvestWorkbenchService({
      warn: () => { /* 静音 */ },
      instrumentDetail: fakeDetailFace(),
      data,
    });

    expect(service.data).toBe(data);
    expect(service.features).toContain('datasets');
    // 只增不减:原有能力一个都不许被换掉。
    expect(service.features).toContain('windowType');
    expect(service.features).toContain('watchlist');
    // 能力清单是常量数组,不该有重复项。
    expect(new Set(INVEST_FEATURES).size).toBe(INVEST_FEATURES.length);
  });

  it('service.history 就是注入的历史面，能力清单宣告 history', () => {
    const history = {
      async readLine() { return undefined; },
      async writeLine() { /* 替身不落盘 */ },
    };
    const service = createInvestWorkbenchService({
      warn: () => { /* 静音 */ },
      instrumentDetail: fakeDetailFace(),
      history,
    });
    expect(service.history).toBe(history);
    expect(service.features).toContain('history');
  });

  it('不传 data 的老调用照常工作:只是没有数据面,其余能力不变', () => {
    const { service } = makeService();
    expect(service.data).toBeUndefined();
    // 能力清单仍然宣告数据集(能力是核心提供的,与这一次装配有没有数据面无关)。
    expect(service.features).toContain('datasets');
  });
});

describe('浏览器行为上报', () => {
  it('report 把 UI 事件转给诊断桥(子插件不 value-import 核心)', () => {
    const { service } = makeService();
    service.report('ui.nav.switch', { to: 'chart' });
    expect(reportToHost).toHaveBeenCalledWith('ui.nav.switch', { to: 'chart' });
  });
});
