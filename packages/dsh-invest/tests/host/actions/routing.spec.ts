// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 代理的路由与 autoOpen。
 *
 * 钉的是设计 §8.4 的四条分支,外加两条容易混的边界:
 *  · 「没有 socket」与「有 socket 但页面没 ready」是两种不同的答案
 *    (`client-unavailable` vs `ui-not-ready`);
 *  · `autoOpen` 只在**页面还没停在目标路径**时才导航,且导航后要等 ready。
 *
 * 这里用替身 `ClientFace` 而不是真通道:路由的判据是接口上的四个状态查询,
 * 通道自己的行为由 tests/host/channel 钉住。
 * @module tests/host/actions/routing
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { createBroker, type Broker, type ClientFace } from '../../../src/host/actions/broker.ts';
import { createChannel, type ChannelSocket } from '../../../src/host/channel/server.ts';
import type { HostFrame } from '../../../src/host/channel/frames.ts';
import { createActionRegistry } from '../../../src/host/actions/registry.ts';
import { invoke, registerInvestActionTool, type InvestActionToolDefinition } from '../../../src/host/actions/tool.ts';
import {
  ENSURE_UI_ACTION,
  failure,
  type ActionErrorCode,
  type ActionResult,
  type InvestAction,
  type InvestActionInfo,
} from '../../../src/shared/actions.ts';
import type { IndicatorEngineInfo } from '../../../src/shared/indicator/engine.ts';

/** 客户端动作的元数据(执行体在浏览器)。 */
function clientAction(name = 'chart.run_script', overrides: Partial<InvestActionInfo> = {}): InvestActionInfo {
  return {
    name,
    side: 'client',
    title: name,
    args: { type: 'object' },
    autoOpen: 'chart',
    idempotency: 'pure',
    ...overrides,
  };
}

/** 宿主动作。 */
function hostAction(name = 'backtest.run', overrides: Partial<InvestAction> = {}): InvestAction {
  return {
    name,
    side: 'host',
    title: name,
    args: { type: 'object' },
    idempotency: 'pure',
    run: async (args) => ({ echo: args }),
    ...overrides,
  };
}

/** 一个默认「已连接、面板已开、停在 chart」的客户端面;用例只覆写关心的成员。 */
function face(overrides: Partial<ClientFace> = {}): ClientFace {
  return {
    connected: () => true,
    paths: () => ['chart'],
    readyPath: () => 'chart',
    actions: () => [],
    indicatorEngines: () => [],
    request: async () => ({ ok: true, result: null }),
    // 壳级请求:默认「已经开在 chart 上,而且要等 ready」。
    shellRequest: async () => ({ ok: true, result: { path: 'chart', readyExpected: true } }),
    navigate: () => {},
    waitReady: async () => true,
    ...overrides,
  };
}

/** 造一个只装了给定动作的代理。 */
function makeBroker(options: {
  readonly hostActions?: readonly InvestAction[];
  readonly clientActions?: readonly InvestActionInfo[];
  readonly face?: ClientFace;
  readonly indicatorEngines?: () => readonly IndicatorEngineInfo[];
} = {}): Broker {
  const registry = createActionRegistry();
  for (const action of options.hostActions ?? []) registry.register(action);
  return createBroker({
    hostActions: registry,
    clientActions: () => options.clientActions ?? [],
    ...(options.face === undefined ? {} : { client: options.face }),
    ...(options.indicatorEngines === undefined ? {} : { indicatorEngines: options.indicatorEngines }),
  });
}

/** 真实通道的替身 socket:只实现 ChannelSocket,没有静态 ready 状态。 */
class FakeSocket implements ChannelSocket {
  readonly sent: string[] = [];
  private messageListeners: Array<(data: unknown) => void> = [];
  private closeListeners: Array<() => void> = [];
  private errorListeners: Array<(error: unknown) => void> = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    for (const listener of this.closeListeners) listener();
  }

  on(event: 'message', listener: (data: unknown) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'error', listener: (error: unknown) => void): void;
  on(event: string, listener: ((data: unknown) => void) | (() => void)): void {
    if (event === 'message') this.messageListeners.push(listener as (data: unknown) => void);
    else if (event === 'error') this.errorListeners.push(listener as (error: unknown) => void);
    else this.closeListeners.push(listener as () => void);
  }

  receive(frame: unknown): void {
    const text = typeof frame === 'string' ? frame : JSON.stringify(frame);
    for (const listener of this.messageListeners) listener(text);
  }

  frames(): HostFrame[] {
    return this.sent.map((text) => JSON.parse(text) as HostFrame);
  }
}

/** 断言失败码,并把失败结果返回给后续断言。 */
function expectCode(result: ActionResult, code: ActionErrorCode): Extract<ActionResult, { ok: false }> {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error(`预期失败码 ${code},实际成功`);
  expect(result.code).toBe(code);
  return result;
}

/** 取成功结果的 `result`。 */
function resultOf(result: ActionResult): unknown {
  if (!result.ok) throw new Error(`预期成功,实际是 ${result.code}: ${result.message}`);
  return result.result;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('dispatch:宿主动作', () => {
  test('把调用方 cwd 上下文透传给宿主动作', async () => {
    const seen: unknown[] = [];
    const broker = makeBroker({
      hostActions: [hostAction('probe', {
        run: async (_args, context) => {
          seen.push(context);
          return null;
        },
      })],
    });
    expect(await broker.dispatch('probe', {}, { cwd: '/ws/a' })).toEqual({
      ok: true,
      result: null,
    });
    expect(seen).toEqual([{ cwd: '/ws/a' }]);
    // 省略上下文时给空对象,而不是 undefined —— 动作可以无条件解构它。
    expect(await broker.dispatch('probe', {})).toEqual({ ok: true, result: null });
    expect(seen[1]).toEqual({});
  });

  test('宿主动作直接执行,不碰客户端面', async () => {
    const request = vi.fn(async () => ({ ok: true, result: 'remote' }) as ActionResult);
    const broker = makeBroker({
      hostActions: [hostAction()],
      clientActions: [clientAction()],
      face: face({ request }),
    });
    expect(await broker.dispatch('backtest.run', { a: 1 })).toEqual({
      ok: true,
      result: { echo: { a: 1 } },
    });
    expect(request).not.toHaveBeenCalled();
  });

  test('宿主动作抛出带合法失败码的错误时保留该码', async () => {
    // 宿主动作只能用封闭集合里的码说话。把它改写成 script-error 会让
    // engine-missing / bad-args 这些「重试无用、但要让人去修的东西」全部丢失。
    const broker = makeBroker({
      hostActions: [hostAction('backtest.run', {
        run: async () => {
          throw Object.assign(new Error('x'), { code: 'engine-missing' });
        },
      })],
    });
    const result = expectCode(await broker.dispatch('backtest.run', {}), 'engine-missing');
    expect(result.retryable).toBe(false);
    expect(result.message).toContain('backtest.run');
    expect(result.message).toContain('x');
  });

  test('code 不在封闭集合里时仍折成 script-error', async () => {
    const broker = makeBroker({
      hostActions: [hostAction('backtest.run', {
        run: async () => {
          throw Object.assign(new Error('内部炸了'), { code: 'internal-io' });
        },
      })],
    });
    const result = expectCode(await broker.dispatch('backtest.run', {}), 'script-error');
    expect(result.message).toContain('内部炸了');
  });

  test('toString 这类原型链上的名字不算合法失败码', async () => {
    const broker = makeBroker({
      hostActions: [hostAction('backtest.run', {
        run: async () => {
          throw Object.assign(new Error('冒名顶替'), { code: 'toString' });
        },
      })],
    });
    expectCode(await broker.dispatch('backtest.run', {}), 'script-error');
  });

  test('display 动作成功后推一条刷新通知;headless 动作不推', async () => {
    const notifyDisplay = vi.fn();
    const broker = makeBroker({
      hostActions: [
        hostAction('chart.set_symbol', { class: 'display' }),
        hostAction('chart.get_state'),
      ],
      face: face({ notifyDisplay }),
    });
    expect(await broker.dispatch('chart.set_symbol', {}, { sessionId: 'A' })).toMatchObject({ ok: true });
    expect(notifyDisplay).toHaveBeenCalledWith('A', 'chart.set_symbol');

    // 读文档不需要前端跟:没有落盘就没有要刷的东西。
    expect(await broker.dispatch('chart.get_state', {}, { sessionId: 'A' })).toMatchObject({ ok: true });
    expect(notifyDisplay).toHaveBeenCalledTimes(1);
  });

  test('动作失败不推通知', async () => {
    const notifyDisplay = vi.fn();
    const broker = makeBroker({
      hostActions: [hostAction('chart.set_symbol', {
        class: 'display',
        run: async () => { throw new Error('boom'); },
      })],
      face: face({ notifyDisplay }),
    });
    expectCode(await broker.dispatch('chart.set_symbol', {}), 'script-error');
    expect(notifyDisplay).not.toHaveBeenCalled();
  });

  test('通知抛错不改写一次成功的动作(通知是建议)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    const broker = makeBroker({
      hostActions: [hostAction('chart.set_symbol', { class: 'display' })],
      face: face({ notifyDisplay: () => { throw new Error('socket gone'); } }),
    });
    await expect(broker.dispatch('chart.set_symbol', {})).resolves.toMatchObject({ ok: true });
  });
});

describe('reveal(成功之后自动展示视图)', () => {
  const VIEW = {
    kind: 'executor-session',
    params: { executorSessionId: 'es_1' },
    title: '会话一',
  };

  test('动作成功后推一条 notifyView,带上调用方会话', async () => {
    const notifyView = vi.fn();
    const broker = makeBroker({
      hostActions: [hostAction('session.create', { class: 'display', reveal: () => VIEW })],
      face: face({ notifyView }),
    });
    expect(await broker.dispatch('session.create', {}, { sessionId: 'A' })).toMatchObject({ ok: true });
    expect(notifyView).toHaveBeenCalledWith('A', VIEW);
  });

  test('没有 reveal / 动作失败 / kind 为空时都不推', async () => {
    const notifyView = vi.fn();
    const broker = makeBroker({
      hostActions: [
        hostAction('plain.action'),
        hostAction('boom.action', { reveal: () => VIEW, run: async () => { throw new Error('boom'); } }),
        hostAction('empty.action', { reveal: () => ({ kind: '', params: {} }) }),
      ],
      face: face({ notifyView }),
    });
    expect(await broker.dispatch('plain.action', {})).toMatchObject({ ok: true });
    expectCode(await broker.dispatch('boom.action', {}), 'script-error');
    expect(await broker.dispatch('empty.action', {})).toMatchObject({ ok: true });
    expect(notifyView).not.toHaveBeenCalled();
  });

  test('reveal 抛错或推送抛错都不改写一次成功的动作', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 静音 */ });
    const broker = makeBroker({
      hostActions: [
        hostAction('throw.reveal', { reveal: () => { throw new Error('reveal bug'); } }),
        hostAction('throw.notify', { reveal: () => VIEW }),
      ],
      face: face({
        notifyView: () => { throw new Error('socket gone'); },
      }),
    });
    await expect(broker.dispatch('throw.reveal', {})).resolves.toMatchObject({ ok: true });
    await expect(broker.dispatch('throw.notify', {})).resolves.toMatchObject({ ok: true });
  });
});

describe('dispatch:客户端动作已就绪', () => {
  test('已停在目标路径时直接下发,默认超时 20s', async () => {
    const request = vi.fn(async () => ({ ok: true, result: { revision: 1 } }) as ActionResult);
    const navigate = vi.fn();
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({ request, navigate }),
    });

    expect(await broker.dispatch('chart.run_script', { source: 'x' })).toEqual({
      ok: true,
      result: { revision: 1 },
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith('chart.run_script', { source: 'x' }, 20_000);
  });

  test('动作自己的 timeoutMs 优先于默认值', async () => {
    const request = vi.fn(async () => ({ ok: true, result: null }) as ActionResult);
    const broker = makeBroker({
      clientActions: [clientAction('chart.run_script', { timeoutMs: 30_000 })],
      face: face({ request }),
    });
    await broker.dispatch('chart.run_script', {});
    expect(request).toHaveBeenCalledWith('chart.run_script', {}, 30_000);
  });

  test('客户端返回的 ActionResult 原样透传(成功带 revision)', async () => {
    const remote: ActionResult = { ok: true, result: { done: true }, revision: 9 };
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({ request: async () => remote }),
    });
    expect(await broker.dispatch('chart.run_script', {})).toBe(remote);
  });

  test('请求超时原样翻译成 timeout', async () => {
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({ request: async () => failure('timeout', '没回包') }),
    });
    expectCode(await broker.dispatch('chart.run_script', {}), 'timeout');
  });

  test('target 在 paths 里但 readyPath 不同:导航、等 ready、再下发', async () => {
    let readyPath: string | undefined = 'backtest/1';
    const navigate = vi.fn((path: string) => {
      expect(path).toBe('chart');
    });
    const waitReady = vi.fn(async (path: string) => {
      expect(path).toBe('chart');
      readyPath = 'chart';
      return true;
    });
    const request = vi.fn(async () => ({ ok: true, result: 'ran' }) as ActionResult);
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({
        paths: () => ['chart', 'backtest/1'],
        readyPath: () => readyPath,
        navigate,
        waitReady,
        request,
      }),
    });

    expect(await broker.dispatch('chart.run_script', { source: 'x' })).toEqual({
      ok: true,
      result: 'ran',
    });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(waitReady).toHaveBeenCalledWith('chart', 10_000);
    expect(request).toHaveBeenCalledWith('chart.run_script', { source: 'x' }, 20_000);
  });
});

describe('dispatch:有连接但页面没就绪', () => {
  test('autoOpen 在 paths 里、当前没 ready:导航 → 等 ready → 下发', async () => {
    let readyPath: string | undefined;
    const navigate = vi.fn();
    const waitReady = vi.fn(async () => {
      readyPath = 'chart';
      return true;
    });
    const request = vi.fn(async () => ({ ok: true, result: 1 }) as ActionResult);
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({ readyPath: () => readyPath, navigate, waitReady, request }),
    });

    expect(await broker.dispatch('chart.run_script', {})).toEqual({ ok: true, result: 1 });
    expect(navigate).toHaveBeenCalledWith('chart');
    expect(waitReady).toHaveBeenCalledWith('chart', 10_000);
    expect(request).toHaveBeenCalled();
  });

  test('等 ready 超时回 ui-not-ready,不下发', async () => {
    const request = vi.fn(async () => ({ ok: true, result: null }) as ActionResult);
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({
        readyPath: () => undefined,
        navigate: () => {},
        waitReady: async () => false,
        request,
      }),
    });

    const result = expectCode(await broker.dispatch('chart.run_script', {}), 'ui-not-ready');
    expect(result.retryable).toBe(true);
    expect(result.message).toContain('chart');
    expect(request).not.toHaveBeenCalled();
  });

  test('没有 autoOpen 且页面没 ready:立即 ui-not-ready', async () => {
    const request = vi.fn(async () => ({ ok: true, result: null }) as ActionResult);
    const broker = makeBroker({
      clientActions: [clientAction('chart.get_state', { autoOpen: undefined })],
      face: face({ readyPath: () => undefined, request }),
    });

    expectCode(await broker.dispatch('chart.get_state', {}), 'ui-not-ready');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('dispatch:未知路径', () => {
  test('autoOpen 已知不在 paths 里:unknown-path,不导航', async () => {
    const navigate = vi.fn();
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({ paths: () => ['backtest/1'], readyPath: () => 'backtest/1', navigate }),
    });

    const result = expectCode(await broker.dispatch('chart.run_script', {}), 'unknown-path');
    expect(result.message).toContain('chart');
    expect(result.message).toContain('backtest/1');
    expect(navigate).not.toHaveBeenCalled();
  });

  test('导航并 ready 后 paths 仍不含目标:unknown-path,不下发', async () => {
    let paths = ['chart'];
    const request = vi.fn(async () => ({ ok: true, result: null }) as ActionResult);
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({
        paths: () => paths,
        readyPath: () => undefined,
        waitReady: async () => {
          paths = ['backtest/1'];
          return true;
        },
        request,
      }),
    });

    const result = expectCode(await broker.dispatch('chart.run_script', {}), 'unknown-path');
    expect(result.message).toContain('backtest/1');
    expect(request).not.toHaveBeenCalled();
  });

  test('未 ready 的空 paths 不拦(不知道);ready 后仍报空才 unknown-path', async () => {
    let readyPath: string | undefined;
    const navigate = vi.fn();
    const request = vi.fn(async () => ({ ok: true, result: null }) as ActionResult);
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({
        paths: () => [],
        readyPath: () => readyPath,
        navigate,
        waitReady: async () => {
          // 页面确实 ready 了,但它报的 paths 是空的:这是「确定没有」。
          readyPath = 'chart';
          return true;
        },
        request,
      }),
    });
    const result = expectCode(await broker.dispatch('chart.run_script', {}), 'unknown-path');
    expect(result.message).toContain('无');
    expect(navigate).toHaveBeenCalledWith('chart');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('dispatch:真的没有连接', () => {
  test('没有 socket 时即使有 autoOpen 也回 client-unavailable,不导航', async () => {
    const navigate = vi.fn();
    const request = vi.fn(async () => ({ ok: true, result: null }) as ActionResult);
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({ connected: () => false, navigate, request }),
    });

    const result = expectCode(await broker.dispatch('chart.run_script', {}), 'client-unavailable');
    expect(result.retryable).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  test('完全没有 client 面时同样是 client-unavailable', async () => {
    const broker = makeBroker({ clientActions: [clientAction()] });
    expectCode(await broker.dispatch('chart.run_script', {}), 'client-unavailable');
  });
});

describe('manifest', () => {
  test('就绪时带上 client.path;没就绪时不带', () => {
    const ready = makeBroker({ face: face({ readyPath: () => 'chart' }) });
    expect(ready.manifest().client).toEqual({ connected: true, paths: ['chart'], path: 'chart' });

    const notReady = makeBroker({ face: face({ readyPath: () => undefined }) });
    expect(notReady.manifest().client).toEqual({ connected: true, paths: ['chart'] });
  });

  test('引擎清单合并宿主引擎与客户端上报', () => {
    const hostEngines: IndicatorEngineInfo[] = [{ language: 'python', side: 'host' }];
    const clientEngines: IndicatorEngineInfo[] = [{ language: 'pine', side: 'client', incremental: true }];
    const broker = makeBroker({
      indicatorEngines: () => hostEngines,
      face: face({ indicatorEngines: () => clientEngines }),
    });
    expect(broker.manifest().indicatorEngines).toEqual([...hostEngines, ...clientEngines]);
  });

  /*
   * 旧页面半仍会自报已经搬到宿主的 `chart.*`。清单若原样并列,agent 会看到一个
   * 名字两条路;而 `dispatch` 只会走宿主那一条 —— 清单与派发必须说同一件事。
   */
  test('同名动作只出现一次,宿主在前(旧页面半的自报被去重)', () => {
    const broker = makeBroker({
      hostActions: [hostAction('chart.set_symbol')],
      clientActions: [
        clientAction('chart.set_symbol'),
        clientAction('chart.screenshot'),
      ],
    });
    const listed = broker.manifest().actions;
    expect(listed.map((action) => action.name)).toEqual(['chart.set_symbol', 'chart.screenshot']);
    expect(listed[0]?.side).toBe('host');
    expect(listed[1]?.side).toBe('client');
  });
});

describe('openPath(list_actions 的起手式)', () => {
  test('有客户端且路径未知缺失:导航并返回成功(不执行任何动作)', () => {
    const navigate = vi.fn();
    const request = vi.fn();
    const broker = makeBroker({ face: face({ navigate, request }) });

    expect(broker.openPath('chart')).toEqual({ ok: true, result: null });
    expect(navigate).toHaveBeenCalledWith('chart');
    expect(request).not.toHaveBeenCalled();
  });

  test('没有客户端时是 no-op:发现调用必须照常工作', () => {
    expect(makeBroker().openPath('chart')).toEqual({ ok: true, result: null });
  });

  test('连接着但没有 socket 也算没有客户端:no-op', () => {
    const navigate = vi.fn();
    const broker = makeBroker({ face: face({ connected: () => false, navigate }) });
    expect(broker.openPath('chart')).toMatchObject({ ok: true });
    expect(navigate).not.toHaveBeenCalled();
  });

  test('目标路径已知缺失时回 unknown-path', () => {
    const broker = makeBroker({ face: face({ paths: () => ['backtest/1'] }) });
    const result = expectCode(broker.openPath('chart'), 'unknown-path');
    expect(result.message).toContain('backtest/1');
  });
});

describe('ensurePage(把面板摆到位的那一步)', () => {
  test('已经停在目标路径:请壳确认一次(它负责展开侧栏),不等 ready', async () => {
    const shellRequest = vi.fn(async (): Promise<ActionResult> => ({ ok: true, result: { path: 'chart', readyExpected: true } }));
    const waitReady = vi.fn(async () => true);
    const broker = makeBroker({ face: face({ shellRequest, waitReady, readyPath: () => 'chart' }) });
    await expect(broker.ensurePage('chart')).resolves.toEqual({ opened: true, path: 'chart' });
    expect(shellRequest).toHaveBeenCalledWith(ENSURE_UI_ACTION, { path: 'chart' }, expect.any(Number), undefined);
    expect(waitReady).not.toHaveBeenCalled();
  });

  test('壳打开 tab 后等到就绪:opened true', async () => {
    let ready = false;
    const broker = makeBroker({
      face: face({ readyPath: () => (ready ? 'chart' : undefined), waitReady: async () => { ready = true; return true; } }),
    });
    await expect(broker.ensurePage('chart')).resolves.toEqual({ opened: true, path: 'chart' });
  });

  test('壳说不用等 ready(固定页面 tab):立刻算打开,不等', async () => {
    const waitReady = vi.fn(async () => false);
    const broker = makeBroker({
      face: face({
        shellRequest: async () => ({ ok: true, result: { path: 'strategy', readyExpected: false } }),
        readyPath: () => undefined,
        waitReady,
      }),
    });
    await expect(broker.ensurePage('strategy')).resolves.toEqual({ opened: true, path: 'strategy' });
    expect(waitReady).not.toHaveBeenCalled();
  });

  test('不带路径:把空 args 交给壳,由它决定停在哪', async () => {
    const shellRequest = vi.fn(async (): Promise<ActionResult> => ({ ok: true, result: { path: 'chart', readyExpected: true } }));
    const broker = makeBroker({ face: face({ shellRequest }) });
    await expect(broker.ensurePage(undefined)).resolves.toEqual({ opened: true, path: 'chart' });
    expect(shellRequest).toHaveBeenCalledWith(ENSURE_UI_ACTION, {}, expect.any(Number), undefined);
  });

  test('壳报「这个部署做不到」:opened false + 壳给的原因,不退回导航', async () => {
    const navigate = vi.fn();
    const broker = makeBroker({
      face: face({
        shellRequest: async () => failure('not-implemented', '页面里没有 sidebarRight 服务'),
        navigate,
      }),
    });
    const outcome = await broker.ensurePage('chart');
    expect(outcome).toEqual({ opened: false, cause: 'shell-error', reason: '页面里没有 sidebarRight 服务' });
    expect(navigate).not.toHaveBeenCalled();
  });

  test('旧页面半只有 navigate:退回「导航 + 等 ready」', async () => {
    const navigate = vi.fn();
    let ready = false;
    const broker = makeBroker({
      face: face({
        shellRequest: undefined,
        navigate,
        readyPath: () => (ready ? 'chart' : undefined),
        waitReady: async () => { ready = true; return true; },
      }),
    });
    await expect(broker.ensurePage('chart')).resolves.toEqual({ opened: true, path: 'chart' });
    expect(navigate).toHaveBeenCalledWith('chart');
  });

  test('旧页面半回 action-unknown:退回 navigate(混合部署不必刷新页面)', async () => {
    const navigate = vi.fn();
    let ready = false;
    const broker = makeBroker({
      face: face({
        shellRequest: async () => failure('action-unknown', '没有这个动作'),
        navigate,
        readyPath: () => (ready ? 'chart' : undefined),
        waitReady: async () => { ready = true; return true; },
      }),
    });
    await expect(broker.ensurePage('chart')).resolves.toEqual({ opened: true, path: 'chart' });
    expect(navigate).toHaveBeenCalledWith('chart');
  });

  test('旧页面半没 ready,先回 ui-not-ready:同样退回 navigate', async () => {
    const navigate = vi.fn();
    let ready = false;
    const broker = makeBroker({
      face: face({
        shellRequest: async () => failure('ui-not-ready', 'ui.ensure:页面还没就绪(动作不排队)'),
        navigate,
        readyPath: () => (ready ? 'chart' : undefined),
        waitReady: async () => { ready = true; return true; },
      }),
    });
    await expect(broker.ensurePage('chart')).resolves.toEqual({ opened: true, path: 'chart' });
    expect(navigate).toHaveBeenCalledWith('chart');
  });

  test('旧页面半 + 没有目标路径:已经 ready 就算开好,不 ready 就如实说做不到', async () => {
    const shellRequest = undefined;
    await expect(
      makeBroker({ face: face({ shellRequest }) }).ensurePage(undefined),
    ).resolves.toEqual({ opened: true, path: 'chart' });
    await expect(
      makeBroker({ face: face({ shellRequest, readyPath: () => undefined }) }).ensurePage(undefined),
    ).resolves.toMatchObject({ opened: false });
  });

  test('等不到就绪:opened false + 一句原因(不是失败)', async () => {
    const broker = makeBroker({ face: face({ readyPath: () => undefined, waitReady: async () => false }) });
    const outcome = await broker.ensurePage('chart');
    expect(outcome.opened).toBe(false);
    expect((outcome as { reason: string }).reason).toContain('chart');
  });

  test('没有客户端/该会话没有页面时回 opened false,而不是抛', async () => {
    await expect(makeBroker().ensurePage('chart')).resolves.toMatchObject({ opened: false, cause: 'no-client' });
    await expect(
      makeBroker({ face: face({ connected: () => false }) }).ensurePage('chart'),
    ).resolves.toMatchObject({ opened: false, cause: 'no-page', reason: expect.stringContaining('一台页面都没连着') });
  });

  /*
   * 「一台页面都没有」与「有页面,但都属于别的会话」是两件不同的事:
   * 前者该让用户打开面板,后者该让用户切会话。写错一句,用户就会去做一件
   * 已经做过的事(面板明明开着)。
   */
  test('有页面但都自报了别的会话:原因说清是谁的页面,不谎报「没打开」', async () => {
    const broker = makeBroker({
      face: face({ connected: () => false, pageSessions: () => ['sess-a', 'sess-a'] }),
    });
    await expect(broker.ensurePage('chart', { sessionId: 'sess-b' })).resolves.toMatchObject({
      opened: false,
      cause: 'foreign-session',
      sessions: ['sess-a'],
    });
  });

  /*
   * 视图门与会话门分开:展开侧栏、打开 tab 是窗口级资源。只要还有页面连着,
   * 就不该因为「这一页属于别的会话」而连请求都发不出去 —— 那正是死锁的样子:
   * 面板关着 ⇒ 身份没重报 ⇒ 被当别人的页面 ⇒ 开不了面板。
   */
  test('有页面但都不是本会话:改走不限会话的壳请求(视图不受会话门限制)', async () => {
    const shellRequestAny = vi.fn(async (): Promise<ActionResult> => ({
      ok: true,
      result: { path: 'chart', readyExpected: true, sessionId: 'sess-b' },
    }));
    const broker = makeBroker({
      face: face({
        connected: () => false,
        pageSessions: () => ['sess-a'],
        shellRequestAny,
        readyPath: () => 'chart',
      }),
    });
    await expect(broker.ensurePage('chart', { sessionId: 'sess-b' }))
      .resolves.toEqual({ opened: true, path: 'chart' });
    // 必须带调用方会话:壳靠它判断「这一页画的是不是我」。
    expect(shellRequestAny).toHaveBeenCalledWith(
      ENSURE_UI_ACTION,
      { path: 'chart', sessionId: 'sess-b' },
      expect.any(Number),
    );
  });

  test('不限会话地打开了,但那一页画的是别的会话:仍然如实说不成', async () => {
    const broker = makeBroker({
      face: face({
        connected: () => false,
        pageSessions: () => ['sess-a'],
        shellRequestAny: async () => ({
          ok: true,
          result: { path: 'chart', readyExpected: true, sessionId: 'sess-a' },
        }),
      }),
    });
    await expect(broker.ensurePage('chart', { sessionId: 'sess-b' })).resolves.toMatchObject({
      opened: false,
      cause: 'foreign-session',
      sessions: ['sess-a'],
    });
  });

  /*
   * 页面自己拒绝(而不是宿主事后发现):这说明**它没开 tab**。宿主该把它翻成
   * 「面板在别人的前台」而不是「壳出错」—— 前者能让人做对一件事,后者不能。
   */
  test('壳回 blocked-session:翻成 foreground-elsewhere,并说清是别人的前台', async () => {
    const broker = makeBroker({
      face: face({
        connected: () => false,
        pageSessions: () => ['sess-b'],
        shellRequestAny: async () => failure('blocked-session', '这一页现在画的是会话 B,不是 A'),
      }),
    });
    await expect(broker.ensurePage('chart', { sessionId: 'sess-a' })).resolves.toMatchObject({
      opened: false,
      cause: 'foreground-elsewhere',
    });
  });

  test('blocked-session 的提醒:不叫人重试、不叫人手动打开,更不叫人为了调动作去切窗口', async () => {
    const broker = makeBroker({
      face: face({
        connected: () => false,
        pageSessions: () => ['sess-b'],
        shellRequestAny: async () => failure('blocked-session', '这一页现在画的是会话 B,不是 A'),
      }),
    });
    const result = await invoke(broker, { name: 'list_actions', args: { auto_open_path: 'chart' } }, { sessionId: 'sess-a' });
    // 发现调用照常成功:清单是清单,提醒只是提醒。
    expect(result.ok).toBe(true);
    const reminder = (resultOf(result) as { reminder?: string }).reminder ?? '';
    expect(reminder).toContain('前台');
    // 除了截图这类 render 动作,其余都不需要前台 —— 提醒不能变成「先切窗口」。
    expect(reminder).toContain('不要为了');
    expect(reminder).not.toContain('请先重试');
    expect(reminder).not.toContain('手动打开');
  });

  test('壳回包里自报的会话不是本会话:不报成功(否则 agent 立刻去调 chart.* 再撞一次)', async () => {
    const broker = makeBroker({
      face: face({
        // 连接是候选(未自报),但这一页同时画着 sess-a。
        shellRequest: async () => ({ ok: true, result: { path: 'chart', readyExpected: true, sessionId: 'sess-a' } }),
      }),
    });
    await expect(broker.ensurePage('chart', { sessionId: 'sess-b' })).resolves.toMatchObject({
      opened: false,
      cause: 'foreign-session',
      sessions: ['sess-a'],
    });
  });

  test('壳自报的就是本会话:照常算打开', async () => {
    const broker = makeBroker({
      face: face({
        shellRequest: async () => ({ ok: true, result: { path: 'chart', readyExpected: true, sessionId: 'sess-b' } }),
      }),
    });
    await expect(broker.ensurePage('chart', { sessionId: 'sess-b' }))
      .resolves.toEqual({ opened: true, path: 'chart' });
  });

  test('等不到就绪时把「页面上自报的是谁」写进原因', async () => {
    const broker = makeBroker({
      face: face({
        readyPath: () => undefined,
        waitReady: async () => false,
        pageSessions: () => ['sess-a'],
      }),
    });
    const outcome = await broker.ensurePage('chart', { sessionId: 'sess-b' });
    expect(outcome).toMatchObject({ opened: false, cause: 'not-ready', sessions: ['sess-a'] });
    expect((outcome as { reason: string }).reason).toContain('sess-a');
  });

  test('waitReady 抛错被折成 opened false:发现调用不该被它带崩', async () => {
    const broker = makeBroker({
      face: face({ readyPath: () => undefined, waitReady: async () => { throw new Error('socket gone'); } }),
    });
    const outcome = await broker.ensurePage('chart');
    expect(outcome).toMatchObject({ opened: false });
    expect((outcome as { reason: string }).reason).toContain('socket gone');
  });
});

describe('list_actions 的 auto_open_path', () => {
  test('带 auto_open_path 时先请壳停在那个页面,仍然返回清单', async () => {
    const shellRequest = vi.fn(async (): Promise<ActionResult> => ({ ok: true, result: { path: 'chart', readyExpected: true } }));
    const broker = makeBroker({ face: face({ shellRequest }) });

    const result = await invoke(broker, { name: 'list_actions', args: { auto_open_path: 'chart' } });
    const manifest = resultOf(result) as { groups: unknown[]; client: { path?: string } };
    expect(manifest.client.path).toBe('chart');
    expect(shellRequest).toHaveBeenCalledWith(ENSURE_UI_ACTION, { path: 'chart' }, expect.any(Number), undefined);
  });

  test('不带 auto_open_path 时不碰窗口:发现默认只读', async () => {
    const shellRequest = vi.fn(async (): Promise<ActionResult> => ({ ok: true, result: { path: 'chart', readyExpected: true } }));
    const broker = makeBroker({ face: face({ shellRequest }) });
    const result = await invoke(broker, { name: 'list_actions' });
    expect(result.ok).toBe(true);
    expect(shellRequest).not.toHaveBeenCalled();
  });

  test('不带 auto_open_path 且本会话没有就绪页面:提醒说清客户端动作不在清单里', async () => {
    const shellRequest = vi.fn(async (): Promise<ActionResult> => ({ ok: true, result: {} }));
    const broker = makeBroker({
      face: face({ paths: () => [], readyPath: () => undefined, shellRequest }),
    });
    const result = await invoke(broker, { name: 'list_actions' });
    const body = resultOf(result) as { groups: unknown[]; reminder?: string };
    expect(shellRequest).not.toHaveBeenCalled();
    expect(Array.isArray(body.groups)).toBe(true);
    const reminder = body.reminder ?? '';
    expect(reminder).toContain('auto_open_path');
    expect(reminder).toContain('客户端动作');
    // 提醒与正文的先后同样重要:排在末尾会被清单预算截掉。
    expect(Object.keys(body)[0]).toBe('reminder');
  });

  test('没有客户端半时不附 reminder(没有面板可开)', async () => {
    const broker = makeBroker();
    const body = resultOf(await invoke(broker, { name: 'list_actions' })) as { reminder?: string };
    expect(body.reminder).toBeUndefined();
  });

  test('没有客户端时照样返回清单,不是失败', async () => {
    const broker = makeBroker();
    const result = await invoke(broker, { name: 'list_actions', args: { auto_open_path: 'chart' } });
    expect(result.ok).toBe(true);
    expect((resultOf(result) as { groups: unknown[] }).groups).toEqual([]);
  });

  /*
   * 「面板被别的会话占着」不等于「面板没开」。这一条钉的是措辞的方向:
   * 页面在别的会话上只影响**截图这类 render 动作**;为了让面板开在本会话而叫用户
   * 切窗口,会把一个可选的前端展示说成所有动作的前置条件。
   */
  test('页面绑在别的会话上:提醒说清「不用切窗口也能调动作」', async () => {
    const broker = makeBroker({
      face: face({ connected: () => false, pageSessions: () => ['sess-a'] }),
    });
    const result = await invoke(broker, { name: 'list_actions', args: { auto_open_path: 'chart' } }, { sessionId: 'sess-b' });
    const reminder = (resultOf(result) as { reminder?: string }).reminder ?? '';
    expect(reminder).toContain('sess-a');
    expect(reminder).toContain('切窗口');
    expect(reminder).not.toContain('切到本会话');
    expect(reminder).not.toContain('请先重试');
    expect(reminder).not.toContain('手动打开');
  });

  test('壳打不开时仍然返回清单:发现是发现,不因打开失败而失败', async () => {
    const broker = makeBroker({
      face: face({ shellRequest: async () => failure('unknown-path', '没有路径 chart') }),
    });
    const result = await invoke(broker, { name: 'list_actions', args: { auto_open_path: 'chart' } });
    expect(result.ok).toBe(true);
    expect((resultOf(result) as { reminder?: string }).reminder).toContain('没有路径 chart');
  });

  test('面板没开起来也照样返回清单：只带一句 reminder，不是失败', async () => {
    // 这正是「一句话开仓」的第一步会撞上的现场：socket 在、ready 一直不来。
    const broker = makeBroker({
      face: face({ readyPath: () => undefined, paths: () => [], waitReady: async () => false }),
    });
    const result = await invoke(broker, { name: 'list_actions', args: { auto_open_path: 'strategy' } });
    expect(result.ok).toBe(true);
    const body = resultOf(result) as { groups: unknown[]; reminder?: string };
    // 清单还是那份清单（宿主动作照常可发现）。
    expect(Array.isArray(body.groups)).toBe(true);
    const reminder = body.reminder ?? '';
    expect(reminder).toContain('右侧栏');
    expect(reminder).toContain('strategy');
    // 受影响的只有 render 动作;这句话点名它,免得 agent 以为所有动作都要页面。
    expect(reminder).toContain('client-unavailable');
    // 重试在「请用户手动打开」之前：一次没开成多半是页面还在加载。
    expect(reminder.indexOf('重试')).toBeLessThan(reminder.indexOf('手动打开'));
    // 提醒必须排在正文 **前面**：渲染层按预算截断（普通结果 4000；清单有自己的一档），写在末尾等于没写。
    expect(Object.keys(body)[0]).toBe('reminder');
  });

  test('开起来了就没有 reminder（没有提醒本身就是成功）', async () => {
    const broker = makeBroker({ face: face({ readyPath: () => 'chart' }) });
    const body = resultOf(await invoke(broker, { name: 'list_actions', args: { auto_open_path: 'chart' } })) as { reminder?: string };
    expect(body.reminder).toBeUndefined();
  });

  test('auto_open_path 不是字符串时当作没给:不动窗口', async () => {
    const shellRequest = vi.fn(async (): Promise<ActionResult> => ({ ok: true, result: { path: 'chart', readyExpected: true } }));
    const broker = makeBroker({ face: face({ shellRequest }) });
    await invoke(broker, { name: 'list_actions', args: { auto_open_path: 42 } });
    expect(shellRequest).not.toHaveBeenCalled();
  });

  test('工具 schema 声明了 nested auto_open_path', () => {
    const definitions: InvestActionToolDefinition[] = [];
    registerInvestActionTool({
      register(definition) {
        definitions.push(definition);
        return () => {};
      },
    }, makeBroker());

    const args = (definitions[0]!.parameters as {
      properties: { args: { properties: Record<string, { type: string }>; description: string } };
    }).properties.args;
    expect(args.properties.auto_open_path?.type).toBe('string');
    expect(args.description).toContain('auto_open_path');
  });
});


describe('真实通道 + 代理(integration)', () => {
  test('socket 连上但从不 ready:发现照样成功,清单里带 reminder', async () => {
    const channel = createChannel();
    const broker = createBroker({
      hostActions: createActionRegistry(),
      client: channel,
      clientActions: () => channel.actions(),
      openNoticeMs: 20,
      ensureTimeoutMs: 20,
    });
    const socket = new FakeSocket();
    channel.attach(socket);

    const result = await invoke(broker, { name: 'list_actions', args: { auto_open_path: 'strategy' } });
    expect(result.ok).toBe(true);
    const body = resultOf(result) as { reminder?: string; client: { connected: boolean; paths: string[] } };
    // connected 为真但 paths 为空：正是「socket 在、页面没开」的样子。
    expect(body.client).toMatchObject({ connected: true, paths: [] });
    expect(body.reminder).toContain('右侧栏');
    /*
     * 壳级请求确实发出去了 —— 页面壳在 ready 之前就挂着连接,展开侧栏、开 tab
     * 都是它做的;「socket 在、页面没开」正是它要处理的状态。
     */
    expect(
      (socket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>)
        .some((frame) => frame.ch === 'req' && frame.action === ENSURE_UI_ACTION),
    ).toBe(true);
    channel.dispose();
  });

  test('ready 之前动作名不可见:回可重试的 ui-not-ready,而不是 action-unknown', async () => {
    const channel = createChannel();
    const broker = createBroker({
      hostActions: createActionRegistry(),
      client: channel,
      clientActions: () => channel.actions(),
    });
    const socket = new FakeSocket();
    channel.attach(socket);

    const before = expectCode(await broker.dispatch('chart.get_state', {}), 'ui-not-ready');
    expect(before.retryable).toBe(true);
    expect(socket.sent).toEqual([]);

    channel.dispose();
  });

  test('ready 上报动作之后:同一个代理把请求路由到通道并拿回结果', async () => {
    const channel = createChannel();
    const broker = createBroker({
      hostActions: createActionRegistry(),
      client: channel,
      clientActions: () => channel.actions(),
    });
    const socket = new FakeSocket();
    channel.attach(socket);

    socket.receive({
      ch: 'evt',
      topic: 'ready',
      path: 'chart',
      paths: ['chart'],
      actions: [clientAction('chart.get_state')],
      indicatorEngines: [],
      epoch: 1,
    });

    const pending = broker.dispatch('chart.get_state', { probe: true });
    const [req] = socket.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    expect(req).toMatchObject({ ch: 'req', action: 'chart.get_state', args: { probe: true } });
    socket.receive({ ch: 'res', id: req!.id, ok: true, result: { pong: true } });

    expect(await pending).toEqual({ ok: true, result: { pong: true } });
    channel.dispose();
  });

  test('ready 之后仍不认识的名字才是 action-unknown', async () => {
    const channel = createChannel();
    const broker = createBroker({
      hostActions: createActionRegistry(),
      client: channel,
      clientActions: () => channel.actions(),
    });
    const socket = new FakeSocket();
    channel.attach(socket);
    socket.receive({
      ch: 'evt',
      topic: 'ready',
      path: 'chart',
      paths: ['chart'],
      actions: [clientAction('chart.get_state')],
      indicatorEngines: [],
      epoch: 1,
    });

    expectCode(await broker.dispatch('nope', {}), 'action-unknown');
    channel.dispose();
  });

  test('没有客户端面时名字未知仍是 action-unknown(没有页面可等)', async () => {
    expectCode(await makeBroker().dispatch('nope', {}), 'action-unknown');
  });
});

describe('ready 页面报告空 paths', () => {
  test('ready 且 paths 为空 = 确定没有路径:未知目标立刻 unknown-path', async () => {
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({ readyPath: () => 'chart', paths: () => [] }),
    });
    const result = expectCode(await broker.dispatch('chart.run_script', {}), 'unknown-path');
    expect(result.message).toContain('chart');
  });

  test('openPath 同样把 ready 的空 paths 当作确定缺失', () => {
    const broker = makeBroker({ face: face({ readyPath: () => 'chart', paths: () => [] }) });
    expectCode(broker.openPath('chart'), 'unknown-path');
  });

  test('未 ready 的空 paths 仍是「不知道」,允许导航', () => {
    const navigate = vi.fn();
    const broker = makeBroker({
      face: face({ readyPath: () => undefined, paths: () => [], navigate }),
    });
    expect(broker.openPath('chart')).toMatchObject({ ok: true });
    expect(navigate).toHaveBeenCalledWith('chart');
  });
});

describe('客户端面抛错时不逃出 dispatch/invoke', () => {
  test('request 抛错 → timeout,消息说明状态未知', async () => {
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({
        request: async () => {
          throw new Error('socket exploded');
        },
      }),
    });
    const result = expectCode(await broker.dispatch('chart.run_script', {}), 'timeout');
    expect(result.retryable).toBe(false);
    expect(result.message).toContain('状态未知');
  });

  test('navigate 抛错 → timeout', async () => {
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({
        readyPath: () => undefined,
        navigate: () => {
          throw new Error('navigate exploded');
        },
      }),
    });
    expectCode(await broker.dispatch('chart.run_script', {}), 'timeout');
  });

  test('waitReady 抛错 → timeout', async () => {
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({
        readyPath: () => undefined,
        waitReady: async () => {
          throw new Error('wait exploded');
        },
      }),
    });
    expectCode(await broker.dispatch('chart.run_script', {}), 'timeout');
  });

  test('connected 本身抛错时,未知名字也收敛成 timeout', async () => {
    const broker = makeBroker({
      face: face({
        connected: () => {
          throw new Error('connection state exploded');
        },
      }),
    });
    const result = expectCode(await broker.dispatch('nope', {}), 'timeout');
    expect(result.message).toContain('状态未知');
  });

  test('非 Error 的抛出也能收敛成 timeout', async () => {
    const broker = makeBroker({
      clientActions: [clientAction()],
      face: face({
        request: async () => {
          throw '字符串炸了';
        },
      }),
    });
    const result = expectCode(await broker.dispatch('chart.run_script', {}), 'timeout');
    expect(result.message).toContain('字符串炸了');
  });

  test('openPath 的 navigate 抛错 → timeout,不抛给调用方', () => {
    const broker = makeBroker({
      face: face({
        navigate: () => {
          throw new Error('navigate exploded');
        },
      }),
    });
    expectCode(broker.openPath('chart'), 'timeout');
  });
});

describe('按会话路由(P0a)', () => {
  /** 会话感知的代理:客户端动作清单与客户端面都按会话取。 */
  function sessionBroker(
    clientActions: (sessionId?: string) => readonly InvestActionInfo[],
    clientFace: ClientFace,
  ): Broker {
    return createBroker({
      hostActions: createActionRegistry(),
      clientActions,
      client: clientFace,
    });
  }

  test('list_actions 只列调用方会话的客户端动作/路径,并带上页面自报的会话与工作区', async () => {
    const broker = sessionBroker(
      (sessionId) => (sessionId === 'A' ? [clientAction('chart.run_script')] : []),
      face({
        paths: (sessionId) => (sessionId === 'A' ? ['chart'] : []),
        readyPath: (sessionId) => (sessionId === 'A' ? 'chart' : undefined),
        binding: (sessionId) => (sessionId === 'A'
          ? { sessionId: 'A', workspace: '/ws/a' }
          : undefined),
      }),
    );

    const result = await invoke(broker, { name: 'list_actions' }, { sessionId: 'A' });
    const manifest = resultOf(result) as {
      groups: readonly { readonly actions: readonly string[] }[];
      client: Record<string, unknown>;
    };
    expect(manifest.groups.flatMap((group) => [...group.actions])).toEqual(['chart.run_script']);
    expect(manifest.client).toEqual({
      connected: true,
      paths: ['chart'],
      path: 'chart',
      sessionId: 'A',
      workspace: '/ws/a',
    });

    // B 会话看不到 A 的动作与路径。
    const b = broker.manifest({ sessionId: 'B' });
    expect(b.actions).toEqual([]);
    expect(b.client).toEqual({ connected: true, paths: [] });
  });

  test('客户端动作属于 A 时,B 的调用不会落到 A 的页面', async () => {
    const request = vi.fn(async () => ({ ok: true, result: null }) as ActionResult);
    const broker = sessionBroker(
      (sessionId) => (sessionId === 'A' ? [clientAction()] : []),
      // 两个页面都已 ready:B 只是没有这个动作,不是「还没就绪」。
      face({ readyPath: () => 'chart', request }),
    );

    expectCode(await broker.dispatch('chart.run_script', {}, { sessionId: 'B' }), 'action-unknown');
    expect(request).not.toHaveBeenCalled();
  });

  test('autoOpen 只等目标会话的页面,请求也带上会话', async () => {
    let readyA: string | undefined;
    const navigate = vi.fn();
    const waitReady = vi.fn(async (_path: string, _timeoutMs?: number, sessionId?: string) => {
      if (sessionId !== 'A') return false;
      readyA = 'chart';
      return true;
    });
    const request = vi.fn(async () => ({ ok: true, result: 'ran' }) as ActionResult);
    const broker = sessionBroker(() => [clientAction()], face({
      paths: () => ['chart', 'backtest/1'],
      readyPath: (sessionId) => (sessionId === 'A' ? readyA : 'chart'),
      navigate,
      waitReady,
      request,
    }));

    expect(await broker.dispatch('chart.run_script', { source: 'x' }, { sessionId: 'A' }))
      .toEqual({ ok: true, result: 'ran' });
    expect(navigate).toHaveBeenCalledWith('chart', 'A');
    expect(waitReady).toHaveBeenCalledWith('chart', 10_000, 'A');
    expect(request).toHaveBeenCalledWith('chart.run_script', { source: 'x' }, 20_000, 'A');
  });

  test('openPath 带会话时导航该会话的页面', () => {
    const navigate = vi.fn();
    const broker = makeBroker({ face: face({ navigate }) });

    expect(broker.openPath('chart', { sessionId: 'A' })).toEqual({ ok: true, result: null });
    expect(navigate).toHaveBeenCalledWith('chart', 'A');
  });

  test('真实通道:两个会话的页面共存,A 的动作只发给 A', async () => {
    const channel = createChannel();
    const a = new FakeSocket();
    const b = new FakeSocket();
    channel.attach(a);
    channel.attach(b);
    a.receive({
      ch: 'evt',
      topic: 'ready',
      path: 'chart',
      paths: ['chart'],
      actions: [clientAction('chart.get_state')],
      indicatorEngines: [],
      epoch: 1,
      sessionId: 'A',
      workspace: '/ws/a',
    });
    b.receive({
      ch: 'evt',
      topic: 'ready',
      path: 'backtest/1',
      paths: ['backtest/1'],
      actions: [clientAction('chart.other')],
      indicatorEngines: [],
      epoch: 1,
      sessionId: 'B',
      workspace: '/ws/b',
    });
    const broker = createBroker({
      hostActions: createActionRegistry(),
      client: channel,
      clientActions: (sessionId) => channel.actions(sessionId),
    });

    const manifest = broker.manifest({ sessionId: 'A' });
    expect(manifest.actions.map((action) => action.name)).toEqual(['chart.get_state']);
    expect(manifest.client).toEqual({
      connected: true,
      paths: ['chart'],
      path: 'chart',
      sessionId: 'A',
      workspace: '/ws/a',
    });

    const pending = broker.dispatch('chart.get_state', { probe: true }, { sessionId: 'A' });
    const [req] = a.frames() as Array<Extract<HostFrame, { ch: 'req' }>>;
    expect(req).toMatchObject({ ch: 'req', action: 'chart.get_state', args: { probe: true } });
    expect(b.frames().filter((frame) => frame.ch === 'req')).toEqual([]);

    a.receive({ ch: 'res', id: req!.id, ok: true, result: 'from-a' });
    expect(await pending).toEqual({ ok: true, result: 'from-a' });

    // 完全没有页面的会话:动作存在,只是没有执行体;B 更不会被借用。
    expectCode(await broker.dispatch('chart.other', {}, { sessionId: 'C' }), 'client-unavailable');
    expect(b.frames().filter((frame) => frame.ch === 'req')).toEqual([]);
    channel.dispose();
  });
});
