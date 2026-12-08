// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { createExecutorDatasets } from '../../../src/host/trading/executor-datasets.ts';
import { createDatasetRegistry } from '../../../src/host/invest/datasets/registry.ts';
import {
  SESSION_EXECUTION_EVENTS_DATASET_ID,
  SESSION_JOURNAL_DATASET_ID,
  SESSION_LIST_DATASET_ID,
  SESSION_SIGNALS_DATASET_ID,
  SESSION_VIEW_DATASET_ID,
} from '../../../src/shared/invest/session.ts';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import { hintOf, mergeHints } from '../../../src/host/trading/execution-events.ts';
import type { DatasetReadContext } from '../../../src/shared/invest/dataset.ts';
import type { ExecutorSessionApi, ExecutorSessionSummaryView } from 'dsh-invest-executor-api';

function context(params: Record<string, unknown>, workspace?: string): DatasetReadContext {
  return {
    params,
    port: { fetchJson: vi.fn() } as unknown as DatasetReadContext['port'],
    signal: new AbortController().signal,
    ...(workspace === undefined ? {} : { workspace }),
  };
}

function api(patch: Partial<ExecutorSessionApi> = {}): ExecutorSessionApi {
  return {
    snapshot: vi.fn(async () => ({ executorSessionId: 'es1' })),
    eventStream: vi.fn(async function* () { yield { seq: 1, type: 'view/replace' }; }),
    journal: vi.fn(async function* () { yield { seq: 1, type: 'event' }; }),
    ...patch,
  } as unknown as ExecutorSessionApi;
}

describe('executor datasets', () => {
  test('注册 session-view/journal/execution-events/signals 与会话列表', () => {
    const datasets = createExecutorDatasets({ sessionsFor: async () => api() });
    expect(datasets.map((one) => one.id)).toEqual([
      SESSION_VIEW_DATASET_ID, SESSION_JOURNAL_DATASET_ID, SESSION_EXECUTION_EVENTS_DATASET_ID,
      SESSION_SIGNALS_DATASET_ID, SESSION_LIST_DATASET_ID,
    ]);
    expect(datasets.map((one) => one.delivery)).toEqual(['journal', 'journal', 'journal', 'journal', 'latest']);
  });

  test('会话列表的归属优先用 params.workspace（连线 hello 可能是上一个会话）', async () => {
    const seen: string[] = [];
    const datasets = createExecutorDatasets({
      sessionsFor: async (hints) => {
        seen.push(hints.workspace);
        return api({ list: async () => [] });
      },
    });
    const provider = datasets.find((one) => one.id === SESSION_LIST_DATASET_ID)!;
    await provider.read(context({ workspace: '/hint' }, '/ws'));
    expect(seen).toEqual(['/hint']);
  });

  test('会话列表：read 读 list；watch 信号去抖后重读并再发一帧', async () => {
    vi.useFakeTimers();
    const first: ExecutorSessionSummaryView = { executorSessionId: 'es1', createdAt: 1, lastSeq: 2, status: 'running' };
    const second: ExecutorSessionSummaryView = { executorSessionId: 'es2', createdAt: 2, lastSeq: 1, status: 'stopped' };
    const list = vi.fn(async (): Promise<readonly ExecutorSessionSummaryView[]> => [first]);
    let changed: ((event: ExecutorEvent) => void) | undefined;
    let unwatched = false;
    const datasets = createExecutorDatasets({
      sessionsFor: async () => api({ list }),
      watchSessions: (_workspace, listener) => {
        changed = listener;
        return () => { unwatched = true; };
      },
    });
    const provider = datasets.find((one) => one.id === SESSION_LIST_DATASET_ID)!;

    await expect(provider.read(context({}, '/ws'))).resolves.toEqual([first]);

    const emitted: unknown[] = [];
    const subscription = provider.subscribe!(context({}, '/ws') as never, (data) => emitted.push(data));
    await vi.advanceTimersByTimeAsync(0);
    expect(emitted).toEqual([[first]]);

    list.mockResolvedValueOnce([first, second]);
    changed!(event(3, 'session/started', {}));
    await vi.advanceTimersByTimeAsync(150);
    expect(emitted).toEqual([[first], [first, second]]);

    // 成交/调度这类 append 不改列表行：不重折日志，也不再发帧。
    changed!(event(4, 'scheduler/tick', {}));
    await vi.advanceTimersByTimeAsync(150);
    expect(emitted).toHaveLength(2);

    subscription.stop();
    expect(unwatched).toBe(true);
    list.mockResolvedValueOnce([second]);
    changed!(event(5, 'session/stopped', {}));
    await vi.advanceTimersByTimeAsync(150);
    expect(emitted).toHaveLength(2);
    vi.useRealTimers();
  });

  test('session-view 的 read 调 snapshot；journal 不支持一元读', async () => {
    const session = api();
    const [view, journal] = createExecutorDatasets({ sessionsFor: async () => session });
    const snapshot = await view!.read(context({ sessionId: 'es1' }, '/ws'));
    expect(session.snapshot).toHaveBeenCalledWith('es1');
    expect(snapshot).toMatchObject({ executorSessionId: 'es1' });
    await expect(journal!.read(context({ sessionId: 'es1' }, '/ws')))
      .rejects.toMatchObject({ code: 'not-implemented' });
  });

  test('sessionId / workspace 缺失在订阅入口就被拒', () => {
    const datasets = createExecutorDatasets({ sessionsFor: async () => api() });
    const view = datasets[0]!;
    expect(() => view.subscribe!(context({}, '/ws') as never, () => {}))
      .toThrow('sessionId');
    expect(() => view.subscribe!(context({ sessionId: 'es1' }) as never, () => {}))
      .toThrow('workspace');
  });
});


function event(seq: number, type: string, data: Record<string, unknown>): ExecutorEvent {
  return { v: 2, seq, at: 1_000 + seq, type, data } as unknown as ExecutorEvent;
}

test('强平提示压过合成成交', () => {
  const fill = hintOf(event(1, 'fill/fill', {
    fillId: 'f1', orderId: 'liq-1', clientOrderId: 'liq-1',
    side: 'buy', qty: 1, price: 50_000, fee: 0.5, source: 'external',
  }));
  // 提示自己带方向与量价费：agent 不用再查一次快照才知道成交了什么。
  expect(fill).toMatchObject({ side: 'buy', qty: 1, price: 50_000, notional: 50_000, fee: 0.5 });
  const liquidation = hintOf(event(2, 'risk/liquidation', {
    executorId: 'paper:binance:linear-usdt', accountId: 'acc-1', instrument: { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' },
    currency: 'USDT', side: 'sell', qty: 1, price: 50_000,
    reason: 'maintenance-margin', clientOrderId: 'liq-1',
  }));
  expect(liquidation).toMatchObject({
    eventType: 'risk/liquidation', status: 'liquidated', clientOrderId: 'liq-1',
  });
  expect(mergeHints(fill!, liquidation!).eventType).toBe('risk/liquidation');
});

describe('session-execution-events', () => {
  test('只推选中的 order/fill；同单 100ms 合并成 fill；账户过滤', () => {
    vi.useFakeTimers();
    const emitted: unknown[] = [];
    const datasets = createExecutorDatasets({
      sessionsFor: async () => api(),
      watchAppend: (_workspace, _sessionId, next) => {
        captured = next;
        return () => undefined;
      },
    });
    let captured: ((event: ExecutorEvent) => void) | undefined;
    const provider = datasets.find((one) => one.id === SESSION_EXECUTION_EVENTS_DATASET_ID)!;
    const subscription = provider.subscribe!(
      context({ sessionId: 'es1', accountId: 'a1' }, '/ws') as never,
      (data) => emitted.push(data),
    );

    captured!(event(1, 'order/ack', { clientOrderId: 'co1', status: 'ack', executorId: 'e', accountId: 'a1' }));
    captured!(event(2, 'order/partial', { clientOrderId: 'co1', status: 'partial', executorId: 'e', accountId: 'a1' }));
    captured!(event(3, 'order/filled', { clientOrderId: 'co1', status: 'filled', executorId: 'e', accountId: 'a1' }));
    captured!(event(4, 'fill/fill', {
      clientOrderId: 'co1', fillId: 'f1', orderId: 'v1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      executorId: 'e', accountId: 'a1',
    }));
    captured!(event(5, 'order/ack', { clientOrderId: 'co2', status: 'ack', accountId: 'a2' }));
    vi.advanceTimersByTime(100);

    expect(emitted).toEqual([{
      seq: 4, eventType: 'fill/fill', at: 1_004,
      executorId: 'e', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      clientOrderId: 'co1', orderId: 'v1', fillId: 'f1',
    }]);
    subscription.stop();
    vi.useRealTimers();
  });

  test('无归属事件只进会话级订阅；账户收窄的订阅跳过', () => {
    vi.useFakeTimers();
    const emitted: unknown[] = [];
    let captured: ((event: ExecutorEvent) => void) | undefined;
    const datasets = createExecutorDatasets({
      sessionsFor: async () => api(),
      watchAppend: (_workspace, _sessionId, next) => { captured = next; return () => undefined; },
    });
    const provider = datasets.find((one) => one.id === SESSION_EXECUTION_EVENTS_DATASET_ID)!;
    const subscription = provider.subscribe!(
      context({ sessionId: 'es1' }, '/ws') as never,
      (data) => emitted.push(data),
    );
    captured!(event(1, 'order/adopted', { clientOrderId: 'ext_1', status: 'adopted', source: 'external' }));
    vi.advanceTimersByTime(100);
    expect(emitted).toEqual([{
      seq: 1, eventType: 'order/adopted', at: 1_001,
      clientOrderId: 'ext_1', status: 'adopted', source: 'external',
    }]);
    subscription.stop();
    vi.useRealTimers();
  });

  test('stop 丢弃未发出的提示；read 不支持；v1 schema 已声明', async () => {
    vi.useFakeTimers();
    const emitted: unknown[] = [];
    let captured: ((event: ExecutorEvent) => void) | undefined;
    const datasets = createExecutorDatasets({
      sessionsFor: async () => api(),
      watchAppend: (_workspace, _sessionId, next) => { captured = next; return () => undefined; },
    });
    const provider = datasets.find((one) => one.id === SESSION_EXECUTION_EVENTS_DATASET_ID)!;
    const subscription = provider.subscribe!(
      context({ sessionId: 'es1' }, '/ws') as never,
      (data) => emitted.push(data),
    );
    captured!(event(1, 'order/partial', { clientOrderId: 'co1', status: 'partial' }));
    subscription.stop();
    vi.advanceTimersByTime(100);
    expect(emitted).toEqual([]);
    await expect(provider.read(context({ sessionId: 'es1' }, '/ws')))
      .rejects.toMatchObject({ code: 'not-implemented' });
    expect(provider.current).toBe(1);
    expect(provider.versions?.[1]?.schema).toBeDefined();
    vi.useRealTimers();
  });

  test('注册表目录里带 current=1 与 v1 schema', () => {
    const registry = createDatasetRegistry();
    registry.provideMany(createExecutorDatasets({
      sessionsFor: async () => api(),
      watchAppend: () => () => undefined,
    }));
    const info = registry.info().find((one) => one.id === SESSION_EXECUTION_EVENTS_DATASET_ID);
    expect(info).toMatchObject({ current: 1, versions: [1] });
    expect(info?.schemas).toEqual({ 1: expect.any(Object) });
    registry.dispose();
  });

  test('坏参数与缺失监听在订阅入口拒绝', () => {
    const missing = createExecutorDatasets({ sessionsFor: async () => api() })
      .find((one) => one.id === SESSION_EXECUTION_EVENTS_DATASET_ID)!;
    expect(() => missing.subscribe!(context({ sessionId: 'es1' }, '/ws') as never, () => {}))
      .toThrow('没有接执行事件监听');

    const provider = createExecutorDatasets({
      sessionsFor: async () => api(),
      watchAppend: () => () => undefined,
    }).find((one) => one.id === SESSION_EXECUTION_EVENTS_DATASET_ID)!;
    expect(() => provider.subscribe!(context({ sessionId: 'es1', unknown: 1 }, '/ws') as never, () => {}))
      .toThrow('未知参数');
    expect(() => provider.subscribe!(context({ sessionId: '' }, '/ws') as never, () => {}))
      .toThrow('sessionId');
    expect(() => provider.subscribe!(context({ sessionId: 'es1' }) as never, () => {}))
      .toThrow('workspace');
  });
});

test('会话视图：not-found 停止重试，而不是每秒刷日志', async () => {
  vi.useFakeTimers();
  const warn = vi.fn();
  const datasets = createExecutorDatasets({
    sessionsFor: async () => api({
      eventStream: vi.fn(async function* () {
        throw Object.assign(new Error('not-found: es1'), { code: 'not-found' });
      }),
    }),
    warn,
  });
  const provider = datasets.find((one) => one.id === SESSION_VIEW_DATASET_ID)!;
  const subscription = provider.subscribe!({ ...context({ sessionId: 'es1' }, '/ws'), minIntervalMs: 5_000 }, () => undefined);
  await vi.advanceTimersByTimeAsync(0);
  expect(warn).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(warn).toHaveBeenCalledTimes(1);
  subscription.stop();
  vi.useRealTimers();
});
