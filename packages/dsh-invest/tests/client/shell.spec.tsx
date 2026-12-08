// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面级 shell:连接、ready 握手、动作分发、导航、文档客户端与发布订阅。
 *
 * 这里用的是**真的** TestCtx(会重放延迟注入)与真的 React 渲染(ShellBody 的
 * effect 才会发 ready)。覆盖不到的只有「产物接线」,那是 verify.mjs 的职责。
 * @module tests/client/shell
 */

import { createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { WebSocketLike } from '../../src/client/channel/client.ts';
import { InvestTab } from '../../src/client/components/invest-tab.tsx';
import { TAB_ID } from '../../src/client/constants.ts';
import { DICT_EN } from '../../src/client/i18n.ts';
import { createLocaleSource } from '../../src/client/locale-source.ts';
import { installMuxChannelLane } from '../../src/client/mux/lane.ts';
import {
  declineRequest,
  getApproval,
  requestApproval,
  resetApproval,
} from '../../src/client/invest/approval.ts';
import {
  getSessionId,
  getShell,
  mountShell,
  setSessionId,
  type Shell,
} from '../../src/client/shell.ts';
import { getRequestWorkspace, setRequestWorkspace } from '../../src/client/session.ts';
import { apply } from '../../src/client/index.ts';
import type { FetchResponseLike, FetchLike } from '../../src/client/shell.ts';
import { DEFAULT_CHART_DOCUMENT } from '../../src/shared/document.ts';
import { actionInfo, ENSURE_UI_ACTION, type InvestAction, type InvestActionInfo } from '../../src/shared/actions.ts';
import type { IndicatorEngine } from '../../src/shared/indicator/engine.ts';
import { TestCtx } from './helpers/harness.ts';
import { flush, mount } from './helpers/kit.ts';

/** 已注册动作的元数据。`class` 会被清单物化(客户端动作缺省 `render`)。 */
const ACTION_INFO: InvestActionInfo = {
  name: 'chart.get_state',
  side: 'client',
  class: 'render',
  title: '读取图表状态',
  args: { type: 'object' },
  autoOpen: 'chart',
  idempotency: 'pure',
};

/** 注册进表后的清单形状：`actionInfo` 会并上 `ACTION_DOCS` 的 returns / links。 */
const ACTION = { ...ACTION_INFO, run: async () => null };
const ACTION_READY = actionInfo(ACTION);

/** 一个最小可注册的引擎。 */
const ENGINE: IndicatorEngine = {
  language: 'pine',
  side: 'client',
  capabilities: { incremental: true, visibleRange: false, inputs: false },
  run: async () => ({ plots: [] }),
};

/** 一条可编程的假 socket。 */
class FakeSocket implements WebSocketLike {
  static instances: FakeSocket[] = [];

  readonly url: string;
  readonly sent: string[] = [];
  closed = false;
  private readonly listeners = new Map<string, Array<(event: any) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }

  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  /** 模拟握手完成。 */
  open(): void {
    for (const listener of [...(this.listeners.get('open') ?? [])]) listener({});
  }

  /** 模拟连接断开。 */
  drop(): void {
    for (const listener of [...(this.listeners.get('close') ?? [])]) listener({});
  }

  /** 模拟服务端下发一帧。 */
  deliver(frame: unknown): void {
    const data = typeof frame === 'string' ? frame : JSON.stringify(frame);
    for (const listener of [...(this.listeners.get('message') ?? [])]) listener({ data });
  }

  /** 收到的帧(按 JSON 解析)。 */
  frames(): Array<Record<string, unknown>> {
    return this.sent.map((text) => JSON.parse(text) as Record<string, unknown>);
  }
}

/** 最近一条 socket。 */
function lastSocket(): FakeSocket {
  return FakeSocket.instances.at(-1)!;
}

/** 排一次微任务队列,让 onRequest 的 await 结算完。 */
async function ticks(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
}

/** 挂 shell(默认注入假 socket)。 */
function mountTestShell(
  ctx: TestCtx = new TestCtx(),
  options: {
    epoch?: number;
    fetchImpl?: FetchLike;
    url?: string;
    timeoutMs?: number;
    sidebarWaitMs?: number;
    panelSwitch?: () => 'switch' | 'ask';
    openSession?: () => ((id: string) => void) | undefined;
    screenFlipTimeoutMs?: number;
  } = {},
): Shell {
  return mountShell(ctx, { WebSocketImpl: FakeSocket, ...options });
}

/** 选择器看到的会话快照(结构替身;真实宿主未必带 session.header)。 */
interface TestSessionSnapshot {
  sessionId?: unknown;
  session?: { header?: { cwd?: unknown } };
}

/** 会话列表快照(真实宿主的形状:`byId[id].cwd`)。 */
interface TestSessionsSnapshot {
  byId?: Record<string, { cwd?: unknown } | undefined>;
}

/** tab 正文的会话 props 替身。 */
interface TestSessionProps {
  sessionId?: unknown;
  useSession?: (selector: (snapshot: TestSessionSnapshot) => unknown) => unknown;
  useSessions?: (selector: (snapshot: TestSessionsSnapshot) => unknown) => unknown;
}

/** 渲染 tab 正文(真的 React)。 */
function renderTab(props: TestSessionProps = {}): ReturnType<typeof mount> {
  return mount(createElement(InvestTab, {
    localeSource: createLocaleSource(),
    ...props,
  }));
}

/** 一个成功的 fetch 响应。 */
function response(status: number, body: unknown): FetchResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

/** 记录调用的 fetch 替身。 */
function trackedFetch(
  handler: (input: string, init?: Parameters<FetchLike>[1]) => Promise<FetchResponseLike>,
): { fetchImpl: FetchLike; calls: Array<{ input: string; init?: Parameters<FetchLike>[1] }> } {
  const calls: Array<{ input: string; init?: Parameters<FetchLike>[1] }> = [];
  return {
    calls,
    fetchImpl: (input, init) => {
      calls.push({ input, ...(init === undefined ? {} : { init }) });
      return handler(input, init);
    },
  };
}

beforeEach(() => {
  FakeSocket.instances = [];
});

afterEach(() => {
  getShell()?.dispose();
  // 会话 id 是模块级持有者:不重置会让下一条用例带着上一条的会话发请求。
  setSessionId(undefined);
  setRequestWorkspace(undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('mountShell', () => {
  test('提供 action/engine 注册表,并立刻连接注入的 socket', () => {
    const ctx = new TestCtx();
    const provided = new Map<string, unknown>();
    const original = ctx.provide.bind(ctx);
    ctx.provide = (name: string, value: unknown): void => {
      provided.set(name, value);
      original(name, value);
    };

    const shell = mountTestShell(ctx);
    expect(provided.get('investActions')).toBe(shell.actions);
    expect(provided.get('investIndicatorEngines')).toBe(shell.indicatorEngines);
    expect(getShell()).toBe(shell);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  test('装了 mux lane：通道落在共享 socket 上', () => {
    /*
     * W7 的判据是「页面恰好一条 socket」：lane 在，通道拨号时走 `laneAwareSocketImpl`，
     * `FakeSocket`（旧实现）一条都不该被创建。
     */
    const before = FakeSocket.instances.length;
    let laneOpened = 0;
    class LaneSocket {
      constructor(_url: string) { laneOpened += 1; }
      addEventListener(): void {}
      send(): void {}
      close(): void {}
    }
    const release = installMuxChannelLane(LaneSocket as never);
    try {
      // 注意：**不注入** `WebSocketImpl` —— 注入了就走注入那条（测试用的假 socket），
      // 而产品路径是 `laneAwareSocketImpl()`：lane 在就用它。
      mountShell(new TestCtx());
      // 通道确实拨号了（一条），但走的是 lane —— 旧实现的 FakeSocket 一条都没多。
      expect(laneOpened).toBe(1);
      expect(FakeSocket.instances.length).toBe(before);
    } finally {
      release();
    }
  });

  test('显式 url 覆盖默认端点', () => {
    mountTestShell(undefined, { url: 'wss://example.test/custom' });
    expect(lastSocket().url).toBe('wss://example.test/custom');
  });

  test('ctx.provide 抛错时注册表照常可用', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = new TestCtx();
    ctx.provide = () => { throw new Error('命名空间被占了'); };
    const shell = mountTestShell(ctx);
    expect(typeof shell.actions.register).toBe('function');
  });

  test('ctx.provide 不可用时也能挂(只是子插件发现不到)', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = { inject: () => ({ dispose() {} }) } as unknown as TestCtx;
    const shell = mountShell(ctx, { WebSocketImpl: FakeSocket });
    expect(shell.paths()).toEqual(['chart']);
  });

  test('重复 mount 会先撤掉旧 shell(不留两条连接)', () => {
    const first = mountTestShell();
    const firstSocket = lastSocket();
    const second = mountTestShell();
    expect(firstSocket.closed).toBe(true);
    expect(getShell()).toBe(second);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  test('重复 mount 先撤旧壳再 provide(真实 ctx 不会撞 already-provided)', () => {
    const ctx = new TestCtx();
    const first = mountTestShell(ctx);
    const shellWasGone: boolean[] = [];
    const original = ctx.provide.bind(ctx);
    ctx.provide = (name: string, value: unknown): void => {
      shellWasGone.push(getShell() === undefined);
      original(name, value);
    };
    const second = mountTestShell(ctx);
    expect(shellWasGone.every((gone) => gone)).toBe(true);
    expect(getShell()).toBe(second);
    expect(first).not.toBe(second);
  });

  test('dispose 撤掉单例,之后再 mount 是新壳', () => {
    const first = mountTestShell();
    first.dispose();
    expect(getShell()).toBeUndefined();
    const second = mountTestShell();
    expect(getShell()).toBe(second);
  });
});

describe('会话 id 的落点', () => {
  test('InvestTab 把 sessionId 写进请求头持有者', () => {
    const view = renderTab({ sessionId: 'session-a' });
    expect(getSessionId()).toBe('session-a');
    view.unmount();
  });

  test('没有 sessionId 时用 useSession 选择器兜底', () => {
    const useSession = (selector: (snapshot: { sessionId?: unknown }) => unknown): unknown =>
      selector({ sessionId: 'session-b' });
    const view = renderTab({ useSession });
    expect(getSessionId()).toBe('session-b');
    view.unmount();
  });

  test('两者都没有或值非法时保持「没有会话」', () => {
    const useSession = (selector: (snapshot: { sessionId?: unknown }) => unknown): unknown =>
      selector({});
    const view = renderTab({ sessionId: 42, useSession });
    expect(getSessionId()).toBeUndefined();
    view.unmount();
  });
});

/*
 * 身份跟着 tab 正文实例活着。
 *
 * 留在页面上的后果不是洁癖:宿主会把这条 ws 算成「别的会话的页面」而排除出候选,
 * 于是那个会话连 `ui.ensure` 都发不过来 —— 面板还没开的时候最需要它可以开。
 * 而「谁当前在位」这件事只有实例知道,所以撤销必须由实例自己发起。
 */
describe('会话身份的生命周期', () => {
  test('tab 正文卸载即撤销:本页不再自称属于那个会话', () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.setPage('chart', () => createElement('div', null, 'ready'));

    const view = renderTab({ sessionId: 'sess-a' });
    expect(shell.getBinding()).toEqual({ sessionId: 'sess-a' });
    expect(socket.frames().at(-1)).toMatchObject({ topic: 'ready', sessionId: 'sess-a' });

    view.unmount();
    expect(shell.getBinding()).toEqual({});
  });

  test('换会话再挂载:ready 带的是新会话,不是上一个', () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.setPage('chart', () => createElement('div', null, 'ready'));

    renderTab({ sessionId: 'sess-a' }).unmount();
    const view = renderTab({ sessionId: 'sess-b' });
    const ready = socket.frames().filter((frame) => frame.topic === 'ready').at(-1);
    expect(ready).toMatchObject({ topic: 'ready', sessionId: 'sess-b' });
    view.unmount();
  });

  test('先退出的实例不把后登记的那位清掉', () => {
    const shell = mountTestShell();
    shell.setPage('chart', () => createElement('div', null, 'ready'));

    const viewA = renderTab({ sessionId: 'sess-a' });
    const viewB = renderTab({ sessionId: 'sess-b' });
    expect(shell.getBinding()).toEqual({ sessionId: 'sess-b' });

    viewA.unmount();
    expect(shell.getBinding()).toEqual({ sessionId: 'sess-b' });
    viewB.unmount();
    expect(shell.getBinding()).toEqual({});
  });
});

describe('ready 握手', () => {
  test('页面挂载后才 ready;路径/动作/引擎/epoch 都在帧里', () => {
    const shell = mountTestShell(undefined, { epoch: 42 });
    const socket = lastSocket();
    socket.open();
    shell.actions.register(ACTION);
    shell.indicatorEngines.register(ENGINE);
    shell.setPage('chart', () => createElement('div', null, 'ready'));

    const view = renderTab();
    const ready = socket.frames().find((frame) => frame.topic === 'ready');
    expect(ready).toEqual({
      ch: 'evt',
      topic: 'ready',
      path: 'chart',
      paths: ['chart'],
      actions: [ACTION_READY],
      indicatorEngines: [{ language: 'pine', side: 'client', incremental: true }],
      epoch: 42,
    });
    expect(shell.getSnapshot()).toEqual({ path: 'chart', ready: true, readonly: false });

    view.unmount();
    expect(socket.frames().at(-1)).toEqual({ ch: 'evt', topic: 'not-ready' });
    expect(shell.getSnapshot().ready).toBe(false);
  });

  test('setPage 之前只画可读占位,不发 ready', () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();

    const view = renderTab();
    expect(view.text()).toContain(DICT_EN['page.pending']);
    expect(view.query('.dsh-invest-placeholder')).not.toBeNull();
    expect(socket.frames()).toEqual([]);
    expect(shell.getSnapshot().ready).toBe(false);
    view.unmount();
  });

  test('setPage 也能登记一个新路径(为后续页面留出口)', () => {
    const shell = mountTestShell();
    function Later(): ReactElement | null {
      return null;
    }
    shell.setPage('backtest/1', Later);
    expect(shell.paths()).toEqual(['chart', 'backtest/1']);
    expect(shell.resolvePage('backtest/1')).toBe(Later);
  });

  test('setPage 填入组件后从占位切到页面(并且只在这时 ready)', async () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();

    const view = renderTab();
    expect(view.text()).toContain(DICT_EN['page.pending']);

    await flush(() => {
      shell.setPage('chart', () => createElement('div', { className: 'dsh-invest-page' }, 'chart body'));
    });
    expect(view.query('.dsh-invest-page')).not.toBeNull();
    const readyBefore = socket.frames().filter((frame) => frame.topic === 'ready').length;
    expect(readyBefore).toBe(1);

    // 换一个页面组件:恰好再发一次 ready(不是两次,也不是零次)。
    await flush(() => {
      shell.setPage('chart', () => createElement('div', { className: 'dsh-invest-page' }, 'chart body v2'));
    });
    expect(view.text()).toContain('chart body v2');
    expect(socket.frames().filter((frame) => frame.topic === 'ready')).toHaveLength(readyBefore + 1);
    view.unmount();
  });

  test('没有 shell 时 InvestTab 回退到静态 InvestPage(fail open)', () => {
    expect(getShell()).toBeUndefined();
    const view = renderTab();
    expect(view.queryAll('.dsh-invest-stage')).toHaveLength(3);
    expect(view.query('.dsh-invest-placeholder')).toBeNull();
    view.unmount();
  });

  test('ready 之后注册动作/引擎会重发 ready 清单(异步注册可见)', () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.setPage('chart', () => createElement('div', null, 'x'));
    const view = renderTab();
    const readies = (): Array<Record<string, unknown>> =>
      socket.frames().filter((frame) => frame.topic === 'ready');
    expect(readies()).toHaveLength(1);

    shell.actions.register(ACTION);
    expect(readies()).toHaveLength(2);
    expect(readies()[1]?.actions).toEqual([ACTION_READY]);

    shell.indicatorEngines.register(ENGINE);
    expect(readies()).toHaveLength(3);
    expect(readies()[2]?.indicatorEngines).toEqual([{ language: 'pine', side: 'client', incremental: true }]);
    view.unmount();
  });

  test('未就绪时注册注册表不会重发 ready', () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.actions.register(ACTION);
    expect(socket.frames()).toEqual([]);
  });

  test('页面卸载后快照 ready=false,但路径保留', async () => {
    const shell = mountTestShell();
    lastSocket().open();
    const view = renderTab();
    await flush(() => { shell.setPage('chart', () => createElement('div', null, 'x')); });
    expect(shell.getSnapshot().ready).toBe(true);
    view.unmount();
    expect(shell.getSnapshot()).toEqual({ path: 'chart', ready: false, readonly: false });
  });
});

describe('会话绑定(P0a)', () => {
  /** 选择器替身:按会话 id 返回快照(带 header.cwd)。 */
  function sessionHook(id: string) {
    return (selector: (snapshot: TestSessionSnapshot) => unknown): unknown =>
      selector({ sessionId: id, session: { header: { cwd: `/ws/${id}` } } });
  }

  test('ready 带上 useSession 里的 sessionId 与 workspace', () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.setPage('chart', () => createElement('div', null, 'ready'));

    const view = renderTab({ useSession: sessionHook('session-a') });

    const ready = socket.frames().find((frame) => frame.topic === 'ready');
    expect(ready).toMatchObject({ sessionId: 'session-a', workspace: '/ws/session-a' });
    view.unmount();
  });

  test('真实宿主形状:useSession 没有 header,工作区来自 useSessions 列表', () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.setPage('chart', () => createElement('div', null, 'ready'));

    /*
     * 宿主 0.2 的 `useSession` snapshot 只有 sessionId/投影,没有 session.header;
     * cwd 只存在于会话列表。这条用例钉住那份形状 —— 否则工作区永远是 undefined,
     * 图表侧栏的自选面板会被判成 global scope。
     */
    const useSession = (selector: (snapshot: TestSessionSnapshot) => unknown): unknown =>
      selector({ sessionId: 'session-a' });
    const useSessions = (selector: (snapshot: TestSessionsSnapshot) => unknown): unknown =>
      selector({ byId: { 'session-a': { cwd: '/ws/session-a' } } });

    const view = renderTab({ useSession, useSessions });

    const ready = socket.frames().find((frame) => frame.topic === 'ready');
    expect(ready).toMatchObject({ sessionId: 'session-a', workspace: '/ws/session-a' });
    expect(getRequestWorkspace()).toBe('/ws/session-a');
    view.unmount();
  });

  test('两个选择器都在时,工作区以会话列表为准', () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.setPage('chart', () => createElement('div', null, 'ready'));

    const useSessions = (selector: (snapshot: TestSessionsSnapshot) => unknown): unknown =>
      selector({ byId: { 'session-a': { cwd: '/ws/listed' } } });
    const view = renderTab({
      sessionId: 'session-a',
      useSession: sessionHook('session-a'),
      useSessions,
    });

    const ready = socket.frames().find((frame) => frame.topic === 'ready');
    expect(ready).toMatchObject({ sessionId: 'session-a', workspace: '/ws/listed' });
    view.unmount();
  });

  test('同一页换会话:后绑定者胜出,重新自报', () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.setPage('chart', () => createElement('div', null, 'ready'));
    const localeSource = createLocaleSource();
    const readies = (): Array<Record<string, unknown>> =>
      socket.frames().filter((frame) => frame.topic === 'ready');

    const view = mount(createElement(InvestTab, {
      localeSource,
      useSession: sessionHook('session-a'),
    }));
    expect(readies().at(-1)).toMatchObject({ sessionId: 'session-a', workspace: '/ws/session-a' });

    // 一个页面只有一个壳:绑定变了就重新自报,旧会话不再有执行体。
    view.rerender(createElement(InvestTab, {
      localeSource,
      useSession: sessionHook('session-b'),
    }));
    expect(readies()).toHaveLength(2);
    expect(readies().at(-1)).toMatchObject({ sessionId: 'session-b', workspace: '/ws/session-b' });
    view.unmount();
  });

  test('navigate 帧的会话与本页绑定不符时忽略', async () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const socket = lastSocket();
    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => opened.push(kind) });
    shell.router.register('backtest/1', () => createElement('div', null, 'bt'));
    const view = renderTab({ sessionId: 'session-a' });

    await flush(() => {
      socket.deliver({ ch: 'evt', topic: 'navigate', path: 'backtest/1', sessionId: 'session-b' });
    });
    expect(shell.getSnapshot().path).toBe('chart');
    expect(opened).toEqual([]);

    await flush(() => {
      socket.deliver({ ch: 'evt', topic: 'navigate', path: 'backtest/1', sessionId: 'session-a' });
    });
    expect(shell.getSnapshot().path).toBe('backtest/1');
    expect(opened).toEqual([TAB_ID]);
    view.unmount();
  });

  test('未绑定会话的页面仍接受带会话的导航(旧宿主/拿不到会话)', async () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const socket = lastSocket();
    shell.router.register('backtest/1', () => createElement('div', null, 'bt'));
    const view = renderTab();

    await flush(() => {
      socket.deliver({ ch: 'evt', topic: 'navigate', path: 'backtest/1', sessionId: 'session-b' });
    });
    expect(shell.getSnapshot().path).toBe('backtest/1');
    view.unmount();
  });
});

describe('动作分发', () => {
  /** 挂一个已就绪、已挂页面的 shell。 */
  function readyShell(): { shell: Shell; socket: FakeSocket; view: ReturnType<typeof mount> } {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.setPage('chart', () => createElement('div', null, 'ready'));
    const view = renderTab();
    return { shell, socket, view };
  }

  test('未就绪时回 ui-not-ready,不排队', async () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    socket.deliver({ ch: 'req', id: 'r0', action: ACTION_INFO.name, args: {} });
    await ticks();
    expect(socket.frames().at(-1)).toMatchObject({ ch: 'res', id: 'r0', ok: false, code: 'ui-not-ready' });
    shell.dispose();
  });

  test('就绪后按名字执行,结果原样回包', async () => {
    const { shell, socket, view } = readyShell();
    shell.actions.register({ ...ACTION_INFO, run: async (args) => ({ echoed: args }) });
    socket.deliver({ ch: 'req', id: 'r1', action: ACTION_INFO.name, args: { a: 1 } });
    await ticks();
    expect(socket.frames().at(-1)).toEqual({
      ch: 'res',
      id: 'r1',
      ok: true,
      result: { echoed: { a: 1 } },
    });
    view.unmount();
  });

  test('结果对象里的数值 revision 被带进回包', async () => {
    const { shell, socket, view } = readyShell();
    shell.actions.register({ ...ACTION_INFO, run: async () => ({ revision: 9, value: 1 }) });
    socket.deliver({ ch: 'req', id: 'r2', action: ACTION_INFO.name, args: {} });
    await ticks();
    expect(socket.frames().at(-1)).toEqual({ ch: 'res', id: 'r2', ok: true, result: { revision: 9, value: 1 }, revision: 9 });
    view.unmount();
  });

  test('未知动作回 action-unknown', async () => {
    const { socket, view } = readyShell();
    socket.deliver({ ch: 'req', id: 'r3', action: 'nope', args: {} });
    await ticks();
    expect(socket.frames().at(-1)).toMatchObject({ ok: false, code: 'action-unknown' });
    view.unmount();
  });

  test('抛出的 Error 带合法 code 时用那个码,否则 script-error', async () => {
    const { shell, socket, view } = readyShell();
    shell.actions.register({
      ...ACTION_INFO,
      name: 'chart.stale',
      run: async () => {
        const error = new Error('页面过期') as Error & { code?: string };
        error.code = 'stale-revision';
        throw error;
      },
    });
    shell.actions.register({
      ...ACTION_INFO,
      name: 'chart.boom',
      run: async () => { throw new Error('没写码'); },
    });

    socket.deliver({ ch: 'req', id: 'r4', action: 'chart.stale', args: {} });
    await ticks();
    expect(socket.frames().at(-1)).toMatchObject({ id: 'r4', ok: false, code: 'stale-revision' });

    socket.deliver({ ch: 'req', id: 'r5', action: 'chart.boom', args: {} });
    await ticks();
    const boom = socket.frames().at(-1) as { code: string; message: string };
    expect(boom).toMatchObject({ id: 'r5', ok: false, code: 'script-error' });
    expect(boom.message).toContain('没写码');

    // 非 Error 抛出也得有文本。
    shell.actions.register({ ...ACTION_INFO, name: 'chart.raw', run: async () => { throw 'raw'; } });
    socket.deliver({ ch: 'req', id: 'r6', action: 'chart.raw', args: {} });
    await ticks();
    expect(socket.frames().at(-1)).toMatchObject({ id: 'r6', ok: false, code: 'script-error' });
    view.unmount();
  });
});

describe('display 动作的刷新通知', () => {
  test('宿主推来的 display 帧分派给订阅者;退订后不再收', async () => {
    const shell = mountTestShell();
    lastSocket().open();
    const seen: string[] = [];
    const off = shell.onDisplayApplied((action) => seen.push(action));

    await flush(() => { lastSocket().deliver({ ch: 'evt', topic: 'display', action: 'chart.set_symbol' }); });
    expect(seen).toEqual(['chart.set_symbol']);

    off();
    await flush(() => { lastSocket().deliver({ ch: 'evt', topic: 'display', action: 'chart.apply_script' }); });
    expect(seen).toEqual(['chart.set_symbol']);
  });

  test('单个订阅者抛错不连累其它订阅者', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    const shell = mountTestShell();
    lastSocket().open();
    const seen: string[] = [];
    shell.onDisplayApplied(() => { throw new Error('页面自己的 bug'); });
    shell.onDisplayApplied((action) => seen.push(action));

    await flush(() => { lastSocket().deliver({ ch: 'evt', topic: 'display', action: 'chart.apply_script' }); });
    expect(seen).toEqual(['chart.apply_script']);
  });

  test('dispose 之后不再回调(订阅者集合随壳清空)', async () => {
    const shell = mountTestShell();
    lastSocket().open();
    const seen: string[] = [];
    shell.onDisplayApplied((action) => seen.push(action));
    shell.dispose();

    await flush(() => { lastSocket().deliver({ ch: 'evt', topic: 'display', action: 'chart.apply_script' }); });
    expect(seen).toEqual([]);
  });
});

describe('view 请求的自动展示', () => {
  const VIEW = {
    ch: 'evt',
    topic: 'view',
    kind: 'executor-session',
    params: { executorSessionId: 'es_1' },
    title: '会话一',
  } as const;

  test('宿主推来的 view 帧分派给订阅者;退订后不再收', async () => {
    const shell = mountTestShell();
    lastSocket().open();
    const seen: string[] = [];
    const off = shell.onViewRequested((view) => seen.push(`${view.kind}:${String(view.params?.['executorSessionId'])}`));

    await flush(() => { lastSocket().deliver(VIEW); });
    expect(seen).toEqual(['executor-session:es_1']);

    off();
    await flush(() => { lastSocket().deliver({ ...VIEW, params: { executorSessionId: 'es_2' } }); });
    expect(seen).toEqual(['executor-session:es_1']);
  });

  test('绑定了别的会话的 view 帧不交给本页', async () => {
    const shell = mountTestShell();
    lastSocket().open();
    shell.bindSession({ sessionId: 'A' });
    const seen: string[] = [];
    shell.onViewRequested((view) => seen.push(view.kind));

    await flush(() => { lastSocket().deliver({ ...VIEW, sessionId: 'B' }); });
    expect(seen).toEqual([]);

    // 同会话的照常收;没带会话的旧宿主也照常收。
    await flush(() => { lastSocket().deliver({ ...VIEW, sessionId: 'A' }); });
    await flush(() => { lastSocket().deliver(VIEW); });
    expect(seen).toEqual(['executor-session', 'executor-session']);
  });

  test('单个订阅者抛错不连累其它订阅者', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    const shell = mountTestShell();
    lastSocket().open();
    const seen: string[] = [];
    shell.onViewRequested(() => { throw new Error('页面自己的 bug'); });
    shell.onViewRequested((view) => seen.push(view.kind));

    await flush(() => { lastSocket().deliver(VIEW); });
    expect(seen).toEqual(['executor-session']);
  });

  test('dispose 之后不再回调', async () => {
    const shell = mountTestShell();
    lastSocket().open();
    const seen: string[] = [];
    shell.onViewRequested((view) => seen.push(view.kind));
    shell.dispose();

    await flush(() => { lastSocket().deliver(VIEW); });
    expect(seen).toEqual([]);
  });
});

describe('导航', () => {
  test('命中路径:切路径并 openTab(TAB_ID)', async () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => opened.push(kind) });
    const view = renderTab();

    shell.router.register('backtest/1', () => createElement('div', null, 'bt'));
    await flush(() => { shell.navigate('backtest/1'); });

    expect(opened).toEqual([TAB_ID]);
    expect(shell.getSnapshot().path).toBe('backtest/1');
    view.unmount();
  });

  test('navigate(strategy):切到投资 tab 内的策略页', async () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => opened.push(kind) });
    const view = renderTab();

    shell.router.register('strategy', () => createElement('div', null, 'strategy'));
    await flush(() => { shell.navigate('strategy'); });

    expect(opened).toEqual([TAB_ID]);
    // 只有一个 tab:策略是它内部的页面,所以路径必须跟着走。
    expect(shell.getSnapshot().path).toBe('strategy');
    view.unmount();
  });

  test('openTab(kind) 只开 tab,不切本页路径(批准框的第二步)', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => opened.push(kind) });

    shell.openTab('other-kind');

    expect(opened).toEqual(['other-kind']);
    // 路径不动:切页是 navigate 的职责。
    expect(shell.getSnapshot().path).toBe('chart');
  });

  test('openBrowserTab: 有浏览器 tab 类型时带 url 打开,没有就如实返回 false', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const opened: Array<[string, unknown]> = [];
    ctx.provide('sidebarRight', {
      openTab: (kind: string, options?: unknown) => { opened.push([kind, options]); },
    });
    // TestCtx 没有 `get()`;真实 cordis 一直有,这里按同形补一个读面。
    const registry = {
      register: () => () => {},
      get: (kind: string) => (kind === 'browser' ? { id: 'browser' } : undefined),
    };
    ctx.provide('sidebarRightTabs', registry);
    (ctx as unknown as { get(name: string): unknown }).get = (name: string) =>
      (name === 'sidebarRightTabs' ? registry : undefined);

    expect(shell.openBrowserTab('https://example.com/a')).toBe(true);
    expect(opened).toEqual([['browser', { params: { url: 'https://example.com/a' } }]]);

    // 这个部署没装浏览器 tab 类型(Web profile 默认如此):不开,也不退回我们的 tab。
    (ctx as unknown as { get(name: string): unknown }).get = () => ({
      register: () => () => {},
      get: () => undefined,
    });
    opened.length = 0;
    expect(shell.openBrowserTab('https://example.com/b')).toBe(false);
    expect(opened).toEqual([]);
  });

  test('openBrowserTab: 宿主拒绝(没有在屏会话)时返回 false,不抛出', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const registry = { register: () => () => {}, get: () => ({ id: 'browser' }) };
    ctx.provide('sidebarRightTabs', registry);
    (ctx as unknown as { get(name: string): unknown }).get = () => registry;
    ctx.provide('sidebarRight', {
      openTab: () => { throw new Error('no session surface is mounted'); },
    });

    expect(shell.openBrowserTab('https://example.com/a')).toBe(false);
  });

  test('openBrowserTab: 右侧栏服务还没到时不排队(与 openTab 不同)', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const registry = { register: () => () => {}, get: () => ({ id: 'browser' }) };
    ctx.provide('sidebarRightTabs', registry);
    (ctx as unknown as { get(name: string): unknown }).get = () => registry;

    expect(shell.openBrowserTab('https://example.com/a')).toBe(false);
    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => { opened.push(kind); } });
    // 服务晚到也不会补开一个用户可能已经改主意不要的 tab。
    expect(opened).toEqual([]);
  });

  test('openTab 在服务晚到时只记最后一个 kind', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    shell.openTab(TAB_ID);
    shell.openTab('other-kind');

    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => opened.push(kind) });
    expect(opened).toEqual(['other-kind']);
  });

  test('openTab 以服务对象为 this 调用(真实实现是类方法)', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    class Sidebar {
      opened: string[] = [];
      openTab(kind: string): void {
        this.opened.push(kind);
      }
    }
    const sidebar = new Sidebar();
    ctx.provide('sidebarRight', sidebar);

    shell.navigate('chart');

    expect(sidebar.opened).toEqual([TAB_ID]);
  });

  test('未命中路径被忽略(切路径与开 tab 都不做)', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => opened.push(kind) });

    shell.navigate('nope');
    expect(opened).toEqual([]);
    expect(shell.getSnapshot().path).toBe('chart');
  });

  test('ctx.inject 不可用时导航不抛错', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = {} as unknown as TestCtx;
    const shell = mountShell(ctx, { WebSocketImpl: FakeSocket });
    expect(() => shell.navigate('chart')).not.toThrow();
  });

  test('sidebarRight 晚到:navigate 不丢,服务到达时开 tab', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    // 注入在 mount 时就登记了(不是每次 navigate 再登记一条)。
    expect(ctx.pendingCount()).toBe(1);
    shell.navigate('chart');
    expect(ctx.pendingCount()).toBe(1);

    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => opened.push(kind) });
    expect(opened).toEqual([TAB_ID]);
  });

  test('反复 navigate 只留一条 inject,openTab 每次导航都调', () => {
    const calls: string[][] = [];
    const ctx = new TestCtx();
    const inject = ctx.inject.bind(ctx);
    ctx.inject = (deps, fn) => {
      calls.push([...deps]);
      return inject(deps, fn);
    };
    const shell = mountTestShell(ctx);
    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => opened.push(kind) });

    shell.navigate('chart');
    shell.navigate('chart');
    shell.navigate('chart');

    expect(calls.filter((deps) => deps.includes('sidebarRight'))).toHaveLength(1);
    expect(opened).toEqual([TAB_ID, TAB_ID, TAB_ID]);
  });

  test('pageUnmounted 清掉待办:之后服务到达不再开 tab', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    shell.navigate('chart');
    shell.pageUnmounted('chart');

    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => opened.push(kind) });
    expect(opened).toEqual([]);
  });

  test('dispose 撤销 sidebarRight 注入', () => {
    const disposed = vi.fn();
    const ctx = new TestCtx();
    const inject = ctx.inject.bind(ctx);
    ctx.inject = (deps, fn) => {
      inject(deps, fn);
      return { dispose: disposed };
    };
    const shell = mountTestShell(ctx);
    shell.dispose();
    expect(disposed).toHaveBeenCalledTimes(1);
  });

  test('sidebarRight 的 openTab 抛错不冒回消息循环', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    ctx.provide('sidebarRight', { openTab: () => { throw new Error('host boom'); } });

    expect(() => shell.navigate('chart')).not.toThrow();
  });

  test('sidebarRight 形状不符时不抛错', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    ctx.provide('sidebarRight', {});
    expect(() => shell.navigate('chart')).not.toThrow();
  });
});

describe('ui.ensure(把面板摆到位)', () => {
  /** 送一条壳级请求并等回包。 */
  async function ensureOn(socket: FakeSocket, args: unknown, id = 'e0'): Promise<Record<string, unknown>> {
    socket.deliver({ ch: 'req', id, action: ENSURE_UI_ACTION, args });
    await ticks();
    return socket.frames().at(-1) as Record<string, unknown>;
  }

  test('页面还没 ready 也处理:展开右侧栏并打开投资 tab', async () => {
    const ctx = new TestCtx();
    const opened: string[] = [];
    ctx.provide('sidebarRight', {
      openTab: (kind: string) => { opened.push(kind); },
      isExpanded: () => false,
      active: () => undefined,
    });
    const shell = mountTestShell(ctx);
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, {});
    expect(opened).toEqual([TAB_ID]);
    expect(reply).toMatchObject({
      ch: 'res',
      id: 'e0',
      ok: true,
      result: { path: 'chart', kind: TAB_ID, readyExpected: true },
    });
    // 壳自己还没有 ready:这正是它能被调用的理由。
    expect(shell.getSnapshot().ready).toBe(false);
    shell.dispose();
  });

  test('strategy 切到投资 tab 内的策略页(不再开第二个 tab)', async () => {
    const ctx = new TestCtx();
    const opened: string[] = [];
    ctx.provide('sidebarRight', {
      openTab: (kind: string) => { opened.push(kind); },
      isExpanded: () => false,
      active: () => undefined,
    });
    const shell = mountTestShell(ctx);
    // 真实入口(index.ts)会把 strategy 登记进导航组;这里手工补上路径。
    shell.setPage('strategy', () => createElement('div', null, 'strategy'));
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, { path: 'strategy' });
    expect(opened).toEqual([TAB_ID]);
    expect(shell.getSnapshot().path).toBe('strategy');
    expect(reply).toMatchObject({
      ok: true,
      result: { path: 'strategy', kind: TAB_ID, readyExpected: true },
    });
    shell.dispose();
  });

  test('已经展开且停在本插件的 tab 上:不抢焦点', async () => {
    const ctx = new TestCtx();
    const openTab = vi.fn();
    ctx.provide('sidebarRight', {
      openTab,
      isExpanded: () => true,
      active: () => ({ kind: TAB_ID }),
    });
    const shell = mountTestShell(ctx);
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, {});
    expect(openTab).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ ok: true, result: { path: 'chart', kind: TAB_ID } });
    shell.dispose();
  });

  /*
   * 「面板开了」和「开在本会话里」是两件事。宿主自己在 ready 之前查不到后者,
   * 所以回包必须带上本页当下的身份,否则它会对着一个画着别人会话的页面报成功。
   */
  test('回包里带上本页当下的会话身份', async () => {
    const ctx = new TestCtx();
    ctx.provide('sidebarRight', {
      openTab: () => {},
      isExpanded: () => true,
      active: () => ({ kind: TAB_ID }),
    });
    const shell = mountTestShell(ctx);
    shell.bindSession({ sessionId: 'sess-a' });
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, {});
    expect(reply).toMatchObject({ ok: true, result: { sessionId: 'sess-a' } });
    shell.dispose();
  });

  test('还没绑定会话时回包里没有 sessionId 这个键(缺席 ≠ 空串)', async () => {
    const ctx = new TestCtx();
    ctx.provide('sidebarRight', {
      openTab: () => {},
      isExpanded: () => true,
      active: () => ({ kind: TAB_ID }),
    });
    const shell = mountTestShell(ctx);
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, {});
    const result = (reply as { result: Record<string, unknown> }).result;
    expect('sessionId' in result).toBe(false);
    shell.dispose();
  });

  /*
   * 「后台会话要面板」两条路。
   *
   * 判据是**在屏会话**(`screen()`),不是「哪条 ws 属于谁」:一个页面可以连着,
   * 却正在画别人的会话 —— 那正是要在开 tab 之前拦住的现场。
   */
  test('switch(默认):在屏不是你 → 先切过去再开 tab', async () => {
    const ctx = new TestCtx();
    const opened: string[] = [];
    let onScreen: string | undefined = 'sess-b';
    const move = vi.fn((id: string) => { onScreen = id; });
    ctx.provide('sidebarRight', {
      openTab: (kind: string) => { opened.push(kind); },
      isExpanded: () => false,
      active: () => ({ kind: TAB_ID }),
      screen: () => ({ sessionId: onScreen }),
    });
    const shell = mountTestShell(ctx, { openSession: () => move, screenFlipTimeoutMs: 50 });
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, { path: 'chart', sessionId: 'sess-a' });
    expect(reply).toMatchObject({ ok: true });
    expect(move).toHaveBeenCalledWith('sess-a');
    expect(opened).toEqual([TAB_ID]);
    shell.dispose();
  });

  test('switch:切不过去时不 openTab,回 blocked-session', async () => {
    const ctx = new TestCtx();
    const opened: string[] = [];
    const move = vi.fn();
    ctx.provide('sidebarRight', {
      openTab: (kind: string) => { opened.push(kind); },
      screen: () => ({ sessionId: 'sess-b' }),
    });
    const shell = mountTestShell(ctx, { openSession: () => move, screenFlipTimeoutMs: 20 });
    const socket = lastSocket();
    socket.open();

    socket.deliver({ ch: 'req', id: 'e0', action: ENSURE_UI_ACTION, args: { path: 'chart', sessionId: 'sess-a' } });
    // 切换超时要等一个真实的定时器,微任务批次不足以看到回包。
    await new Promise((resolve) => { setTimeout(resolve, 80); });
    const reply = socket.frames().at(-1) as Record<string, unknown>;
    expect(reply).toMatchObject({ ok: false, code: 'blocked-session' });
    expect(opened).toEqual([]);
    shell.dispose();
  });

  test('switch:没有切会话的能力时同样拒绝,并说清是这个部署做不到', async () => {
    const ctx = new TestCtx();
    const opened: string[] = [];
    ctx.provide('sidebarRight', {
      openTab: (kind: string) => { opened.push(kind); },
      screen: () => ({ sessionId: 'sess-b' }),
    });
    const shell = mountTestShell(ctx);
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, { path: 'chart', sessionId: 'sess-a' });
    expect(reply).toMatchObject({ ok: false, code: 'blocked-session' });
    expect(String((reply as { message?: string }).message)).toContain('自动切换没有生效');
    expect(opened).toEqual([]);
    shell.dispose();
  });

  test('ask:在屏不是你 → 不切不开,登记待批准并回 blocked-session', async () => {
    resetApproval();
    const ctx = new TestCtx();
    const opened: string[] = [];
    const move = vi.fn();
    ctx.provide('sidebarRight', {
      openTab: (kind: string) => { opened.push(kind); },
      screen: () => ({ sessionId: 'sess-b' }),
    });
    const shell = mountTestShell(ctx, { panelSwitch: () => 'ask', openSession: () => move, screenFlipTimeoutMs: 20 });
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, { path: 'chart', sessionId: 'sess-a' });
    expect(reply).toMatchObject({ ok: false, code: 'blocked-session' });
    expect(move).not.toHaveBeenCalled();
    expect(opened).toEqual([]);
    expect(getApproval()).toMatchObject({ caller: 'sess-a', onScreen: 'sess-b', kind: TAB_ID });
    resetApproval();
    shell.dispose();
  });

  test('ask:在屏就是你 → 照常打开,不打扰人', async () => {
    resetApproval();
    const ctx = new TestCtx();
    const opened: string[] = [];
    ctx.provide('sidebarRight', {
      openTab: (kind: string) => { opened.push(kind); },
      screen: () => ({ sessionId: 'sess-a' }),
    });
    const shell = mountTestShell(ctx, { panelSwitch: () => 'ask' });
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, { path: 'chart', sessionId: 'sess-a' });
    expect(reply).toMatchObject({ ok: true });
    expect(opened).toEqual([TAB_ID]);
    expect(getApproval()).toBeUndefined();
    shell.dispose();
  });

  test('ask:刚被拒绝过的会话不再登记(冷却),回包里说清是「拒绝」而不是「等你批准」', async () => {
    resetApproval();
    const ctx = new TestCtx();
    ctx.provide('sidebarRight', { openTab: () => {}, screen: () => ({ sessionId: 'sess-b' }) });
    const shell = mountTestShell(ctx, { panelSwitch: () => 'ask', screenFlipTimeoutMs: 20 });
    const socket = lastSocket();
    socket.open();

    requestApproval({ caller: 'sess-a', onScreen: 'sess-b', kind: TAB_ID });
    declineRequest();
    const reply = await ensureOn(socket, { path: 'chart', sessionId: 'sess-a' });
    expect(reply).toMatchObject({ ok: false, code: 'blocked-session' });
    expect(String((reply as { message?: string }).message)).toContain('拒绝');
    expect(getApproval()).toBeUndefined();
    resetApproval();
    shell.dispose();
  });

  test('没有 screen 能力(旧宿主):照旧打开,不因为判不出来就锁死面板', async () => {
    const ctx = new TestCtx();
    const opened: string[] = [];
    ctx.provide('sidebarRight', {
      openTab: (kind: string) => { opened.push(kind); },
      isExpanded: () => false,
      active: () => ({ kind: TAB_ID }),
    });
    const shell = mountTestShell(ctx, { panelSwitch: () => 'ask' });
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, { path: 'chart', sessionId: 'sess-a' });
    expect(reply).toMatchObject({ ok: true });
    expect(opened).toEqual([TAB_ID]);
    shell.dispose();
  });

  test('没有 sidebarRight 服务:回 not-implemented(不是超时,也不假装成功)', async () => {
    const shell = mountTestShell(undefined, { sidebarWaitMs: 1 });
    const socket = lastSocket();
    socket.open();
    socket.deliver({ ch: 'req', id: 'e1', action: ENSURE_UI_ACTION, args: {} });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await ticks();
    // not-implemented = 这个部署里做不到,宿主不该退回 navigate 再等一次。
    expect(socket.frames().at(-1)).toMatchObject({ ch: 'res', id: 'e1', ok: false, code: 'not-implemented' });
    shell.dispose();
  });

  test('sidebarRight 晚到:请求等它一次,到了就把 tab 打开', async () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const socket = lastSocket();
    socket.open();
    socket.deliver({ ch: 'req', id: 'e2', action: ENSURE_UI_ACTION, args: {} });
    await ticks();
    // 服务还没到,请求在等(不该已经回包)。
    expect(socket.frames()).toEqual([]);

    const opened: string[] = [];
    ctx.provide('sidebarRight', { openTab: (kind: string) => { opened.push(kind); } });
    await ticks();
    expect(opened).toEqual([TAB_ID]);
    expect(socket.frames().at(-1)).toMatchObject({ ch: 'res', id: 'e2', ok: true });
    shell.dispose();
  });

  test('不指定路径时留在当前页(可能是策略页),不强行切回图表', async () => {
    const ctx = new TestCtx();
    const openTab = vi.fn();
    ctx.provide('sidebarRight', {
      openTab,
      isExpanded: () => true,
      active: () => ({ kind: TAB_ID }),
    });
    const shell = mountTestShell(ctx);
    shell.setPage('strategy', () => createElement('div', null, 'strategy'));
    const socket = lastSocket();
    socket.open();
    shell.navigate('strategy');
    openTab.mockClear();

    const reply = await ensureOn(socket, {});
    expect(openTab).not.toHaveBeenCalled();
    expect(reply).toMatchObject({
      ok: true,
      result: { path: 'strategy', kind: TAB_ID, readyExpected: true },
    });
    shell.dispose();
  });

  test('显式要 strategy 且它已经在前台:不抢焦点', async () => {
    const ctx = new TestCtx();
    const openTab = vi.fn();
    ctx.provide('sidebarRight', {
      openTab,
      isExpanded: () => true,
      active: () => ({ kind: TAB_ID }),
    });
    const shell = mountTestShell(ctx);
    shell.setPage('strategy', () => createElement('div', null, 'strategy'));
    const socket = lastSocket();
    socket.open();

    const reply = await ensureOn(socket, { path: 'strategy' });
    expect(openTab).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ ok: true, result: { path: 'strategy', kind: TAB_ID, readyExpected: true } });
    shell.dispose();
  });

  test('未登记的路径回 unknown-path', async () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const socket = lastSocket();
    socket.open();
    ctx.provide('sidebarRight', { openTab: () => {} });

    const reply = await ensureOn(socket, { path: 'nope' });
    expect(reply).toMatchObject({ ok: false, code: 'unknown-path' });
    shell.dispose();
  });
});

describe('左侧栏全局面板', () => {
  /** 最小的可观察快照(宿主的 `sidebarRight.mounted` 就是这个形状)。 */
  function observable<T>(initial: T): {
    getSnapshot(): T;
    subscribe(listener: () => void): () => void;
    set(next: T): void;
  } {
    let value = initial;
    const listeners = new Set<() => void>();
    return {
      getSnapshot: () => value,
      subscribe(listener) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      set(next) {
        value = next;
        for (const listener of [...listeners]) listener();
      },
    };
  }

  test('记住最后一次在屏的会话,面板顶掉会话之后仍然留着', () => {
    const ctx = new TestCtx();
    const shell = mountTestShell(ctx);
    const mounted = observable<string | undefined>(undefined);
    ctx.provide('sidebarRight', { openTab: () => {}, mounted });

    expect(shell.lastScreenSession()).toBeUndefined();
    mounted.set('sess-a');
    expect(shell.lastScreenSession()).toBe('sess-a');
    // 全局面板把会话顶出主列:宿主报 undefined,但我们记住上一个。
    mounted.set(undefined);
    expect(shell.lastScreenSession()).toBe('sess-a');
    mounted.set('sess-b');
    expect(shell.lastScreenSession()).toBe('sess-b');
    shell.dispose();
  });

  test('setPath 只切路径,不开右侧栏 tab', () => {
    const ctx = new TestCtx();
    const openTab = vi.fn();
    ctx.provide('sidebarRight', { openTab });
    const shell = mountTestShell(ctx);
    shell.setPage('strategy', () => createElement('div', null, 'strategy'));

    shell.setPath('strategy');
    expect(shell.getSnapshot().path).toBe('strategy');
    expect(openTab).not.toHaveBeenCalled();
    // 未登记路径不动(不谎报可选路径)。
    shell.setPath('nope');
    expect(shell.getSnapshot().path).toBe('strategy');
    shell.dispose();
  });

  test('全局面板在时 ui.ensure 直接成功,不去开开不了的 tab', async () => {
    const ctx = new TestCtx();
    const openTab = vi.fn();
    ctx.provide('sidebarRight', {
      openTab,
      screen: () => undefined,
      mounted: observable<string | undefined>(undefined),
    });
    const shell = mountTestShell(ctx);
    shell.setPage('strategy', () => createElement('div', null, 'strategy'));
    const release = shell.retainGlobalSurface();
    shell.bindSession({ sessionId: 'sess-a' });
    const socket = lastSocket();
    socket.open();

    socket.deliver({ ch: 'req', id: 'g0', action: ENSURE_UI_ACTION, args: { path: 'strategy', sessionId: 'sess-a' } });
    await ticks();
    const reply = socket.frames().at(-1) as Record<string, unknown>;
    // 面板已经在屏幕上:不 openTab(那一刻宿主会抛 no session surface)。
    expect(openTab).not.toHaveBeenCalled();
    expect(reply).toMatchObject({
      ok: true,
      result: { path: 'strategy', kind: TAB_ID, readyExpected: true, sessionId: 'sess-a' },
    });
    expect(shell.getSnapshot().path).toBe('strategy');
    release();
    shell.dispose();
  });

  test('别的全局面板占着主列时,回一句能读懂的话而不是宿主的内部错误', async () => {
    const ctx = new TestCtx();
    ctx.provide('sidebarRight', { openTab: () => {}, screen: () => undefined });
    const shell = mountTestShell(ctx);
    const socket = lastSocket();
    socket.open();

    socket.deliver({ ch: 'req', id: 'g1', action: ENSURE_UI_ACTION, args: {} });
    await ticks();
    const reply = socket.frames().at(-1) as Record<string, unknown>;
    expect(reply).toMatchObject({ ok: false, code: 'blocked-session' });
    expect(String(reply.message)).toContain('全局面板');
    shell.dispose();
  });

  test('全局面板 + 别的后台会话请求:先切会话,再照常开 tab', async () => {
    const ctx = new TestCtx();
    let onScreen: string | undefined;
    const opened: string[] = [];
    ctx.provide('sidebarRight', {
      openTab: (kind: string) => { opened.push(kind); },
      isExpanded: () => false,
      active: () => undefined,
      screen: () => (onScreen === undefined ? undefined : { sessionId: onScreen }),
    });
    const shell = mountTestShell(ctx, {
      openSession: () => (target: string) => { onScreen = target; },
      screenFlipTimeoutMs: 50,
    });
    const release = shell.retainGlobalSurface();
    shell.bindSession({ sessionId: 'sess-a' });
    onScreen = undefined;
    const socket = lastSocket();
    socket.open();

    socket.deliver({ ch: 'req', id: 'g2', action: ENSURE_UI_ACTION, args: { sessionId: 'sess-a' } });
    await ticks();
    // 调用方就是本页画着的会话:不切、不开 tab。
    expect(opened).toEqual([]);

    socket.deliver({ ch: 'req', id: 'g3', action: ENSURE_UI_ACTION, args: { sessionId: 'sess-b' } });
    await new Promise((resolve) => setTimeout(resolve, 80));
    await ticks();
    // 换了会话:先把它提到前台(主列回到会话),再走原本的开 tab 路径。
    expect(onScreen).toBe('sess-b');
    expect(opened).toEqual([TAB_ID]);
    release();
    shell.dispose();
  });
});

describe('只读与接管', () => {
  test('收到 superseded 后快照变只读,界面给出可断言的提示', async () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    const view = renderTab();

    await flush(() => { socket.deliver({ ch: 'evt', topic: 'superseded' }); });
    expect(shell.getSnapshot().readonly).toBe(true);
    expect(view.text()).toContain(DICT_EN['page.readonly']);
    view.unmount();
  });

  test('只读后 mutable 动作本地回 superseded;pure 动作照常执行', async () => {
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.actions.register({ ...ACTION_INFO, name: 'chart.write', idempotency: 'mutable', run: async () => 'wrote' });
    shell.actions.register({ ...ACTION_INFO, name: 'chart.read', run: async () => 'read' });
    const view = renderTab();
    await flush(() => { shell.setPage('chart', () => createElement('div', null, 'x')); });
    await flush(() => { socket.deliver({ ch: 'evt', topic: 'superseded' }); });

    socket.deliver({ ch: 'req', id: 'w1', action: 'chart.write', args: {} });
    await ticks();
    expect(socket.frames().at(-1)).toMatchObject({ id: 'w1', ok: false, code: 'superseded' });

    socket.deliver({ ch: 'req', id: 'w2', action: 'chart.read', args: {} });
    await ticks();
    expect(socket.frames().at(-1)).toEqual({ ch: 'res', id: 'w2', ok: true, result: 'read' });
    view.unmount();
  });

  test('被接管后:注册表变化、pageReady、重连都不再发 ready;重新挂载是新 epoch', async () => {
    vi.useFakeTimers();
    const shell = mountTestShell();
    const socket = lastSocket();
    socket.open();
    shell.setPage('chart', () => createElement('div', null, 'x'));
    const view = renderTab();
    const readies = (): Array<Record<string, unknown>> => FakeSocket.instances
      .flatMap((one) => one.frames())
      .filter((frame) => frame.topic === 'ready');
    expect(readies()).toHaveLength(1);
    const oldEpoch = shell.epoch;

    await flush(() => { socket.deliver({ ch: 'evt', topic: 'superseded' }); });
    expect(shell.getSnapshot().readonly).toBe(true);

    // 注册表变化会通知 sendReady,但只读页必须沉默。
    shell.actions.register(ACTION);
    // 直接 pageReady 也不能自报。
    shell.pageReady('chart');
    expect(readies()).toHaveLength(1);

    // 断线重连同样不能把旧的 ready 重发出去。
    /*
     * 页面上其它模块（设置轮询、pageReady 防抖）可能还挂着定时器；先清空，
     * 让计数只反映「drop 之后排的那一次重连」。不清的话这个断言会随 CI 的
     * 异步时序在 1/2 之间抖。
     */
    vi.clearAllTimers();
    socket.drop();
    expect(vi.getTimerCount()).toBe(1);
    // 重连有 ±20% 抖动,推满 1 s 才能保证第一次重连一定发生。
    vi.advanceTimersByTime(1_000);
    const reopened = lastSocket();
    expect(reopened).not.toBe(socket);
    reopened.open();
    expect(readies()).toHaveLength(1);

    view.unmount();
    shell.dispose();
    const fresh = mountTestShell();
    expect(fresh.epoch).toBeGreaterThan(oldEpoch);
  });

  test('只读后 documents.commit 直接返回 superseded,不发请求', async () => {
    const tracker = trackedFetch(async () => response(200, { revision: 1 }));
    const shell = mountTestShell(undefined, { fetchImpl: tracker.fetchImpl });
    await flush(() => { lastSocket().deliver({ ch: 'evt', topic: 'superseded' }); });

    expect(await shell.documentsFor('main').commit({ symbol: 'ETH' }, 0)).toMatchObject({
      ok: false,
      code: 'superseded',
    });
    expect(tracker.calls).toEqual([]);
  });
});

describe('documents 客户端', () => {
  test('read 返回 document/revision/source', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(200, {
        document: DEFAULT_CHART_DOCUMENT,
        revision: 3,
        source: 'file',
      }),
    });
    expect(await shell.documentsFor('main').read()).toEqual({
      document: DEFAULT_CHART_DOCUMENT,
      revision: 3,
      source: 'file',
    });
  });

  test('第二次 read 带 If-None-Match;304 复用缓存,不再解析文档', async () => {
    const calls: Array<Record<string, string> | undefined> = [];
    const shell = mountTestShell(undefined, {
      fetchImpl: async (_url, init) => {
        calls.push(init?.headers);
        return calls.length === 1
          ? response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 3, source: 'file' })
          : response(304, {});
      },
    });
    const client = shell.documentsFor('main');
    const first = await client.read();
    const second = await client.read();
    expect(second).toEqual(first);
    expect(calls[1]?.['if-none-match']).toBe('"chart-3-file"');
  });

  test('bootstrap 聚合读一次，并预热该 slug 的文档缓存', async () => {
    const tracker = trackedFetch(async (input) => (input.startsWith('/dsh-invest/bootstrap')
      ? response(200, {
        charts: {
          charts: [{ slug: 'main', name: 'Main', instrument: DEFAULT_CHART_DOCUMENT.instrument }],
          open: ['main'],
          active: 'main',
        },
        chartSlug: 'main',
        document: DEFAULT_CHART_DOCUMENT,
        revision: 3,
        source: 'file',
      })
      : response(500, { message: '不应再发请求' })));
    const shell = mountTestShell(undefined, { fetchImpl: tracker.fetchImpl });
    const boot = await shell.bootstrap('main');
    expect(boot?.chartSlug).toBe('main');
    const read = await shell.documentsFor('main').read();
    expect(read).toEqual({ document: DEFAULT_CHART_DOCUMENT, revision: 3, source: 'file' });
    expect(tracker.calls).toHaveLength(1);
  });

  test('bootstrap 按请求身份分桶:同一身份单飞,换会话或工作区都重新请求', async () => {
    const tracker = trackedFetch(async (_input, init) => response(200, {
      charts: { charts: [], open: [], active: null },
      _session: init?.headers?.['x-dsh-invest-session'],
    }));
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    const shell = mountTestShell(undefined, { fetchImpl: tracker.fetchImpl });
    await shell.bootstrap();
    // 同一个会话 + 工作区仍单飞:第二次不再请求。
    await shell.bootstrap();
    expect(tracker.calls).toHaveLength(1);

    // 同一会话、工作区晚到:换一把键重读,不拿回退目录的那份结果。
    setRequestWorkspace('/ws/a2');
    await shell.bootstrap();
    expect(tracker.calls).toHaveLength(2);
    expect(tracker.calls[1]?.init?.headers).toMatchObject({
      'x-dsh-invest-session': 'session-a',
      'x-dsh-invest-workspace': '/ws/a2',
    });

    setSessionId('session-b');
    setRequestWorkspace('/ws/b');
    await shell.bootstrap();
    expect(tracker.calls).toHaveLength(3);

    // 切回 A 命中 A 自己的桶,不再请求。
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    await shell.bootstrap();
    expect(tracker.calls).toHaveLength(3);
  });

  test('请求途中换了身份:旧响应返回 undefined,不种子进新身份的缓存', async () => {
    let release: ((value: FetchResponseLike) => void) | undefined;
    const fetchImpl: FetchLike = (_input, init) => {
      const session = init?.headers?.['x-dsh-invest-session'];
      if (session === 'session-a') {
        return new Promise<FetchResponseLike>((resolve) => { release = resolve; });
      }
      return Promise.resolve(response(200, {
        charts: { charts: [{ slug: 'b', name: 'B', symbol: 'B' }], open: ['b'], active: 'b' },
        chartSlug: 'b',
        document: DEFAULT_CHART_DOCUMENT,
        revision: 1,
        source: 'file',
      }));
    };
    setSessionId('session-a');
    const shell = mountTestShell(undefined, { fetchImpl });
    const stale = shell.bootstrap();
    setSessionId('session-b');
    const fresh = await shell.bootstrap();
    expect(fresh?.charts.charts.map((chart) => chart.slug)).toEqual(['b']);

    release?.(response(200, {
      charts: { charts: [{ slug: 'a', name: 'A', symbol: 'A' }], open: ['a'], active: 'a' },
      chartSlug: 'a',
      document: DEFAULT_CHART_DOCUMENT,
      revision: 9,
      source: 'file',
    }));
    expect(await stale).toBeUndefined();
    // 旧响应没有预热 a 的文档缓存:新身份下读 a 仍要发请求。
    const read = await shell.documentsFor('a').read();
    expect(read.revision).toBe(1);
  });

  test('同一 slug 的文档缓存按身份分桶:不拿上一个会话的 ETag 换 304', async () => {
    const tracker = trackedFetch(async (_input, init) => {
      if (init?.headers?.['if-none-match'] !== undefined) return response(304, {});
      return response(200, {
        document: DEFAULT_CHART_DOCUMENT,
        revision: init?.headers?.['x-dsh-invest-session'] === 'session-b' ? 5 : 3,
        source: 'file',
      });
    });
    const shell = mountTestShell(undefined, { fetchImpl: tracker.fetchImpl });
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    expect((await shell.documentsFor('main').read()).revision).toBe(3);

    setSessionId('session-b');
    setRequestWorkspace('/ws/b');
    const next = await shell.documentsFor('main').read();
    expect(next.revision).toBe(5);
    expect(tracker.calls[1]?.init?.headers?.['if-none-match']).toBeUndefined();

    // 切回 A:命中 A 自己的缓存,只发条件请求。
    setSessionId('session-a');
    setRequestWorkspace('/ws/a');
    expect((await shell.documentsFor('main').read()).revision).toBe(3);
    expect(tracker.calls[2]?.init?.headers?.['if-none-match']).toBe('"chart-3-file"');
  });

  test('read 在请求头里带当前会话 id(供 Host 选工作区)', async () => {
    setSessionId('session-a');
    const tracker = trackedFetch(async () => response(200, {
      document: DEFAULT_CHART_DOCUMENT,
      revision: 1,
      source: 'file',
    }));
    const shell = mountTestShell(undefined, { fetchImpl: tracker.fetchImpl });
    await shell.documentsFor('main').read();
    expect(tracker.calls[0]?.init?.headers).toEqual({ 'x-dsh-invest-session': 'session-a' });
  });

  test('read 保留 backup source;未知 source 映射为 default', async () => {
    const backup = mountTestShell(undefined, {
      fetchImpl: async () => response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 5, source: 'backup' }),
    });
    expect(await backup.documentsFor('main').read()).toEqual({
      document: DEFAULT_CHART_DOCUMENT,
      revision: 5,
      source: 'backup',
    });

    const unknown = mountTestShell(undefined, {
      fetchImpl: async () => response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 1, source: 'mystery' }),
    });
    expect(await unknown.documentsFor('main').read()).toEqual({
      document: DEFAULT_CHART_DOCUMENT,
      revision: 1,
      source: 'default',
    });
  });

  test('read 的 200 没有有限 revision 时抛错(不编一个 0 去撞 CAS)', async () => {
    for (const revision of [undefined, '3', 1.0 / 0]) {
      const shell = mountTestShell(undefined, {
        fetchImpl: async () => response(200, { document: DEFAULT_CHART_DOCUMENT, revision, source: 'file' }),
      });
      await expect(shell.documentsFor('main').read()).rejects.toThrow('revision');
    }
  });

  test('read 非 2xx:用扁平 message 说明原因', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(503, { code: 'not-implemented', message: '没有存储' }),
    });
    await expect(shell.documentsFor('main').read()).rejects.toThrow('没有存储');
  });

  test('read 非 2xx:也认 `{ error: { message } }` 信封', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(500, { error: { code: 'x', message: '坏了' } }),
    });
    await expect(shell.documentsFor('main').read()).rejects.toThrow('坏了');
  });

  test('read 响应不是 JSON / 形状不对时抛出可读错误', async () => {
    const brokenJson = mountTestShell(undefined, {
      fetchImpl: async () => ({ ok: false, status: 500, json: async () => { throw new Error('bad json'); } }),
    });
    await expect(brokenJson.documentsFor('main').read()).rejects.toThrow('HTTP 500');

    const noDocument = mountTestShell(undefined, {
      fetchImpl: async () => response(200, { revision: 0, source: 'file' }),
    });
    await expect(noDocument.documentsFor('main').read()).rejects.toThrow('形状');
  });

  test('commit 带 x-dsh-invest-epoch,body 是 {patch, baseRevision}', async () => {
    const tracker = trackedFetch(async () => response(200, { revision: 4 }));
    const shell = mountTestShell(undefined, { epoch: 17, fetchImpl: tracker.fetchImpl });

    expect(await shell.documentsFor('main').commit({ symbol: 'ETH' }, 3)).toEqual({ ok: true, revision: 4 });
    expect(tracker.calls).toHaveLength(1);
    const [call] = tracker.calls;
    expect(call?.input).toBe('/dsh-invest/charts/main');
    expect(call?.init?.method).toBe('POST');
    expect(call?.init?.headers).toEqual({
      'content-type': 'application/json',
      'x-dsh-invest-epoch': '17',
    });
    expect(JSON.parse(call?.init?.body ?? '')).toEqual({ patch: { symbol: 'ETH' }, baseRevision: 3 });
  });

  test('commit 也带会话头(与 epoch 并存,互不覆盖)', async () => {
    setSessionId('session-a');
    const tracker = trackedFetch(async () => response(200, { revision: 2 }));
    const shell = mountTestShell(undefined, { epoch: 9, fetchImpl: tracker.fetchImpl });
    await shell.documentsFor('main').commit({ symbol: 'ETH' }, 1);
    expect(tracker.calls[0]?.init?.headers).toEqual({
      'content-type': 'application/json',
      'x-dsh-invest-epoch': '9',
      'x-dsh-invest-session': 'session-a',
    });
  });

  test('commit 409 stale-revision 带当前 revision', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(409, { code: 'stale-revision', revision: 8 }),
    });
    expect(await shell.documentsFor('main').commit({}, 1)).toEqual({
      ok: false,
      code: 'stale-revision',
      revision: 8,
    });
  });

  test('commit 409 stale-revision 没有 revision 时返回明确的 not-implemented', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(409, { code: 'stale-revision' }),
    });
    const result = await shell.documentsFor('main').commit({}, 1);
    expect(result).toMatchObject({ ok: false, code: 'not-implemented' });
    if (result.ok) throw new Error('预期失败');
    expect(result.code).not.toBe('stale-revision');
    expect('message' in result ? result.message : '').toContain('revision');
  });

  test('commit 4xx 扁平错误原样带回 code/message', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(400, { code: 'bad-args', message: 'symbol 不能为空' }),
    });
    expect(await shell.documentsFor('main').commit({}, 1)).toEqual({
      ok: false,
      code: 'bad-args',
      message: 'symbol 不能为空',
    });
  });

  test('commit 被宿主按 epoch 拒绝(409 superseded)时带回信封 message', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(409, { error: { code: 'superseded', message: '已被接管' } }),
    });
    expect(await shell.documentsFor('main').commit({}, 1)).toEqual({
      ok: false,
      code: 'superseded',
      message: '已被接管',
    });
  });

  test('commit 没有 message 时给出带状态码的兜底文案', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(500, {}),
    });
    expect(await shell.documentsFor('main').commit({}, 1)).toMatchObject({
      ok: false,
      message: expect.stringContaining('HTTP 500'),
    });
  });

  test('commit 成功但没有 revision 时明确失败(不假装成功)', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(200, {}),
    });
    expect(await shell.documentsFor('main').commit({}, 1)).toMatchObject({
      ok: false,
      code: 'not-implemented',
    });
  });

  test('commit 网络失败按 timeout(状态未知)返回,不抛异常', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
    });
    expect(await shell.documentsFor('main').commit({}, 1)).toMatchObject({
      ok: false,
      code: 'timeout',
      message: expect.stringContaining('ECONNREFUSED'),
    });
  });

  test('没有注入 fetchImpl 时走全局 fetch', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      calls.push(input);
      return response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 1, source: 'file' });
    });
    const shell = mountTestShell();
    await shell.documentsFor('main').read();
    expect(calls).toEqual(['/dsh-invest/charts/main']);
  });

  test('每次读/写都带超时信号:挂住的请求会被 abort(read 拒绝、commit 按 timeout 返回)', async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const shell = mountTestShell(undefined, {
      timeoutMs: 5,
      fetchImpl: (_input, init) => {
        signals.push(init?.signal);
        return new Promise<FetchResponseLike>((_resolve, reject) => {
          // 真实网络挂住:永远不 resolve,只可能在 abort 时拒绝。
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted by timeout')));
        });
      },
    });

    // 读超时 = 一次读失败(ChartPage 据此降级),不是永恒的 loading。
    await expect(shell.documentsFor('main').read()).rejects.toThrow();
    // 写超时 = 状态未知,按已有的 timeout 语义返回 —— 不冒未处理拒绝。
    expect(await shell.documentsFor('main').commit({ symbol: 'ETH' }, 1)).toMatchObject({
      ok: false,
      code: 'timeout',
    });
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal !== undefined)).toBe(true);
  });
});

describe('apply 的接线', () => {
  test('apply 挂上 shell 并连接;卸载时撤掉(InvestTab 回落静态页)', async () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const ctx = new TestCtx();
    apply(ctx);

    const shell = getShell();
    expect(shell).toBeDefined();
    /*
     * 没有 mux lane 就不拨号：W7 之后没有独立 `/dsh-invest/mux` 可退。
     */
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(FakeSocket.instances).toHaveLength(0);

    ctx.disposeAll();
    expect(getShell()).toBeUndefined();
    const view = renderTab();
    expect(view.queryAll('.dsh-invest-stage')).toHaveLength(3);
    view.unmount();
  });

  test('apply 提供的 investActions/investIndicatorEngines 就是 shell 的注册表', () => {
    vi.stubGlobal('WebSocket', FakeSocket);
    const provided = new Map<string, unknown>();
    const ctx = new TestCtx();
    const original = ctx.provide.bind(ctx);
    ctx.provide = (name: string, value: unknown): void => {
      provided.set(name, value);
      original(name, value);
    };
    apply(ctx);
    expect(provided.get('investActions')).toBe(getShell()?.actions);
    expect(provided.get('investIndicatorEngines')).toBe(getShell()?.indicatorEngines);
    ctx.disposeAll();
  });
});

describe('documentsFor(slug) 客户端', () => {
  test('GET 与 POST 都打 /dsh-invest/charts/{slug}', async () => {
    const tracker = trackedFetch(async (_input, init) =>
      init?.method === 'POST'
        ? response(200, { revision: 2 })
        : response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 1, source: 'file' }));
    const shell = mountTestShell(undefined, { fetchImpl: tracker.fetchImpl });

    await shell.documentsFor('btc-1h').read();
    await shell.documentsFor('btc-1h').commit({ symbol: 'ETH' }, 1);

    expect(tracker.calls.map((call) => call.input)).toEqual([
      '/dsh-invest/charts/btc-1h',
      '/dsh-invest/charts/btc-1h',
    ]);
  });

  test('slug 参与 URL 编码', async () => {
    const tracker = trackedFetch(async () =>
      response(200, { document: DEFAULT_CHART_DOCUMENT, revision: 1, source: 'file' }));
    const shell = mountTestShell(undefined, { fetchImpl: tracker.fetchImpl });
    await shell.documentsFor('a b').read();
    expect(tracker.calls[0]?.input).toBe('/dsh-invest/charts/a%20b');
  });

  test('同一 slug 只有一个客户端实例（依赖身份稳定）', () => {
    const shell = mountTestShell(undefined, { fetchImpl: async () => response(200, {}) });
    expect(shell.documentsFor('btc')).toBe(shell.documentsFor('btc'));
    expect(shell.documentsFor('btc')).not.toBe(shell.documentsFor('eth'));
  });
});

describe('charts 客户端', () => {
  test('list 解析 charts/open/active', async () => {
    const body = {
      charts: [{ slug: 'btc', name: 'BTC', symbol: 'BINANCE:BTCUSDT', timeframe: '60', revision: 1, updatedAt: 1, source: 'file' }],
      open: ['btc'],
      active: 'btc',
      migrated: { slug: 'btc', from: '/w/.dsh/invest/chart.json' },
    };
    const shell = mountTestShell(undefined, { fetchImpl: async () => response(200, body) });
    expect(await shell.charts.list()).toEqual(body);
  });

  test('list 形状不对时抛出可读错误', async () => {
    const shell = mountTestShell(undefined, { fetchImpl: async () => response(200, { charts: 'nope' }) });
    await expect(shell.charts.list()).rejects.toThrow('形状');
  });

  test('create / rename / remove / setActive 打对了方法与路径', async () => {
    const tracker = trackedFetch(async (input) => {
      if (input === '/dsh-invest/charts') return response(201, { slug: 'btc' });
      if (input === '/dsh-invest/charts/active') return response(200, { schemaVersion: 1, open: ['btc'], active: 'btc' });
      if (input.endsWith('/btc')) return response(200, input.includes('active') ? {} : { name: 'BTC' });
      return response(200, {});
    });
    const shell = mountTestShell(undefined, { fetchImpl: tracker.fetchImpl });

    expect(await shell.charts.create({ name: 'btc' })).toEqual({ slug: 'btc' });
    expect(await shell.charts.rename('btc', 'BTC')).toEqual({ name: 'BTC' });
    await shell.charts.remove('btc');
    expect(await shell.charts.setActive({ active: 'btc', open: ['btc'] }))
      .toEqual({ schemaVersion: 1, open: ['btc'], active: 'btc' });

    expect(tracker.calls.map((call) => `${call.init?.method ?? 'GET'} ${call.input}`)).toEqual([
      'POST /dsh-invest/charts',
      'PATCH /dsh-invest/charts/btc',
      'DELETE /dsh-invest/charts/btc',
      'PUT /dsh-invest/charts/active',
    ]);
    expect(tracker.calls[3]?.init?.body).toBe(JSON.stringify({ active: 'btc', open: ['btc'] }));
  });

  test('create / rename / setActive 的响应形状不对时抛错', async () => {
    for (const body of [{}, { slug: '' }]) {
      const shell = mountTestShell(undefined, { fetchImpl: async () => response(201, body) });
      await expect(shell.charts.create()).rejects.toThrow('形状');
    }
    const badName = mountTestShell(undefined, { fetchImpl: async () => response(200, {}) });
    await expect(badName.charts.rename('btc', 'x')).rejects.toThrow('形状');
    const badActive = mountTestShell(undefined, { fetchImpl: async () => response(200, { open: 'no' }) });
    await expect(badActive.charts.setActive({ active: null })).rejects.toThrow('形状');
  });

  test('200 里带 superseded 码也按「本页已被接管」拒绝', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(200, { code: 'superseded', message: '被接管了' }),
    });
    await expect(shell.charts.list()).rejects.toThrow('被接管了');
  });

  test('list 的 active 只接受字符串或 null', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(200, { charts: [], open: [], active: 7 }),
    });
    await expect(shell.charts.list()).rejects.toThrow('形状');
  });

  test('失败时用扁平 message 说明原因', async () => {
    const shell = mountTestShell(undefined, {
      fetchImpl: async () => response(404, { code: 'unknown-chart', message: '没有这张图:nope' }),
    });
    await expect(shell.charts.rename('nope', 'x')).rejects.toThrow('没有这张图');
  });

  test('只读后写方法直接拒绝，不发请求', async () => {
    const tracker = trackedFetch(async () => response(200, {}));
    const shell = mountTestShell(undefined, { fetchImpl: tracker.fetchImpl });
    await flush(() => { lastSocket().deliver({ ch: 'evt', topic: 'superseded' }); });
    await expect(shell.charts.create()).rejects.toThrow();
    await expect(shell.charts.remove('btc')).rejects.toThrow();
    await expect(shell.charts.rename('btc', 'x')).rejects.toThrow();
    await expect(shell.charts.setActive({ active: null })).rejects.toThrow();
    expect(tracker.calls).toEqual([]);
  });
});
