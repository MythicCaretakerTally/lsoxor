/**
 * `ctx.invest.data`:浏览器侧 dataset 数据面。
 *
 * 这一支只钉两件事,都是**结构约束**而不是取数行为(那在 dataset-store 的用例里):
 *  1. 数据面**没有 `read`** —— 一旦有,卡片就会在「等推送」与「自己拉一次」之间分叉,
 *     前端轮询会以第二种形态长回来;
 *  2. 方法与 store 的转交,包括 R7 的缺省参数归一(`undefined`/`null` → `{}`)。
 *     归一必须在入口做:store 自己也会归一,但订阅帧与 key 只认入口这一份;
 *  3. 场景走 `data.scene`,与 dataset 分成两个入口 —— 宿主要靠入口区分两种 id。
 *
 * @module tests/client/data-api
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInvestDataApi, installDatasetStore } from '../../src/client/data-api.ts';
import type { DatasetStore } from '../../src/client/dataset-store.ts';
import type {
  DatasetDataHandler,
  DatasetErrorHandler,
  StreamStatus,
} from '../../src/client/stream-types.ts';
import type { DatasetEvent } from '../../src/shared/invest/dataset.ts';

/** 一份 dataset 帧(载荷形状不重要,数据面原样转发)。 */
function eventOf(asOf: number): DatasetEvent {
  return { data: { rows: [] }, asOf };
}

/**
 * 账本替身:四个面都记调用账,`peek` / `status` 的返回值可改。
 *
 * 类型写成 `DatasetStore` 的完整形状(多出来的 `dispose` 也实现),这样「数据面
 * 只暴露四个方法」的断言才不是拿一个残缺对象凑出来的。
 */
function fakeStore() {
  const unsubscribe = vi.fn();
  const store = {
    subscribe: vi.fn((
      _dataset: string,
      _params: unknown,
      _onData: DatasetDataHandler,
      _onError?: DatasetErrorHandler,
      _onStatus?: (status: StreamStatus) => void,
    ): (() => void) => unsubscribe),
    refresh: vi.fn((_dataset: string, _params: unknown): void => { /* 替身不打上游 */ }),
    peek: vi.fn((_dataset: string, _params: unknown): DatasetEvent | undefined => undefined),
    subscribeScene: vi.fn((
      _scene: string,
      _params: unknown,
      _onData: DatasetDataHandler,
      _onError?: DatasetErrorHandler,
      _onStatus?: (status: StreamStatus) => void,
    ): (() => void) => unsubscribe),
    refreshScene: vi.fn((_scene: string, _params: unknown): void => { /* 替身不打上游 */ }),
    peekScene: vi.fn((_scene: string, _params: unknown): DatasetEvent | undefined => undefined),
    status: vi.fn((): StreamStatus => 'retrying'),
    ready: vi.fn(async (): Promise<void> => {}),
    reconnect: vi.fn(),
    dispose: vi.fn(),
  } satisfies DatasetStore;
  return { store, unsubscribe };
}

describe('InvestDataApi', () => {
  // 账本是模块级槽位：每个用例结束都恢复成「没有装过」。
  afterEach(() => { installDatasetStore(undefined); });

  it('只有 subscribe / refresh / peek / status / ready / scene / setSnapshotTransform —— 没有 read', () => {
    const { store } = fakeStore();
    const api = createInvestDataApi({ store });

    expect('read' in api).toBe(false);
    expect(Object.keys(api).sort()).toEqual(['peek', 'ready', 'refresh', 'scene', 'setSnapshotTransform', 'status', 'subscribe']);
    for (const name of ['subscribe', 'refresh', 'peek', 'status', 'ready', 'setSnapshotTransform'] as const) {
      expect(api[name]).toBeTypeOf('function');
    }
    expect(Object.keys(api.scene).sort()).toEqual(['peek', 'refresh', 'subscribe']);
    // store 自己的生命周期方法不借数据面漏出去。
    expect('dispose' in api).toBe(false);
  });

  it('scene 面转交 subscribeScene / refreshScene / peekScene，与 dataset 分开', () => {
    const { store, unsubscribe } = fakeStore();
    const api = createInvestDataApi({ store });
    const onData = vi.fn();
    const onError = vi.fn();
    const onStatus = vi.fn();

    const off = api.scene.subscribe('home:ranking:eastmoney.a-share-gainers', { limit: 100 }, onData, onError, onStatus);
    expect(store.subscribeScene.mock.calls[0]).toEqual([
      'home:ranking:eastmoney.a-share-gainers',
      { limit: 100 },
      onData,
      onError,
      onStatus,
    ]);
    expect(store.subscribe).not.toHaveBeenCalled();
    expect(off).toBe(unsubscribe);

    api.scene.refresh('home:ranking:eastmoney.a-share-gainers');
    expect(store.refreshScene).toHaveBeenCalledWith('home:ranking:eastmoney.a-share-gainers', {});
    expect(store.refresh).not.toHaveBeenCalled();

    api.scene.peek('home:ranking:eastmoney.a-share-gainers');
    expect(store.peekScene).toHaveBeenCalledWith('home:ranking:eastmoney.a-share-gainers', {});
    expect(store.peek).not.toHaveBeenCalled();
  });

  it('没有账本时场景订阅也报一次可重试的失败', () => {
    const api = createInvestDataApi({ warn: () => {} });
    const onError = vi.fn();
    const onStatus = vi.fn();
    api.scene.subscribe('home:ranking:x', {}, () => {}, onError, onStatus);
    expect(onStatus).toHaveBeenCalledWith('down');
    expect(onError.mock.calls[0]![0].message).toContain('home:ranking:x');
  });

  it('subscribe 原样转发,并返回 store 的退订', () => {
    const { store, unsubscribe } = fakeStore();
    const api = createInvestDataApi({ store });
    const onData = vi.fn();
    const onError = vi.fn();
    const onStatus = vi.fn();

    const off = api.subscribe('eastmoney:hot-stocks', { limit: 10 }, onData, onError, onStatus);

    expect(store.subscribe).toHaveBeenCalledTimes(1);
    expect(store.subscribe.mock.calls[0]).toEqual([
      'eastmoney:hot-stocks',
      { limit: 10 },
      onData,
      onError,
      onStatus,
    ]);
    expect(off).toBe(unsubscribe);
    off();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('缺省 / null 参数归一成 {}（R7）:subscribe / refresh / peek 都是同一份身份', () => {
    const { store } = fakeStore();
    const api = createInvestDataApi({ store });
    const onData = (): void => { /* 替身不投帧 */ };

    api.subscribe('x:y', undefined, onData);
    api.subscribe('x:y', null, onData);
    expect(store.subscribe.mock.calls.map((call) => call[1])).toEqual([{}, {}]);

    api.refresh('x:y');
    api.refresh('x:y', undefined);
    expect(store.refresh.mock.calls).toEqual([['x:y', {}], ['x:y', {}]]);

    api.peek('x:y');
    api.peek('x:y', null);
    expect(store.peek.mock.calls).toEqual([['x:y', {}], ['x:y', {}]]);
  });

  it('refresh 用调用方给的参数,不做二次解释', () => {
    const { store } = fakeStore();
    const api = createInvestDataApi({ store });

    api.refresh('x:y', { limit: 3, sort: 'hot' });
    expect(store.refresh.mock.calls[0]).toEqual(['x:y', { limit: 3, sort: 'hot' }]);
  });

  it('peek 返回 store 的旧值,没有时是 undefined', () => {
    const { store } = fakeStore();
    const api = createInvestDataApi({ store });
    const event = eventOf(100);
    store.peek.mockReturnValueOnce(event);

    expect(api.peek('x:y', { limit: 1 })).toBe(event);
    expect(store.peek.mock.calls[0]).toEqual(['x:y', { limit: 1 }]);
    expect(api.peek('x:none')).toBeUndefined();
  });

  it('status 每次都读 store 当前值(不把构造时的状态冻进来)', () => {
    const { store } = fakeStore();
    const api = createInvestDataApi({ store });

    store.status.mockReturnValueOnce('live');
    expect(api.status()).toBe('live');
    store.status.mockReturnValueOnce('down');
    expect(api.status()).toBe('down');
    expect(store.status).toHaveBeenCalledTimes(2);
  });

  it('宿主重挂之后,旧面板握着的旧数据面接上新账本', () => {
    const { store: first } = fakeStore();
    const { store: second } = fakeStore();
    const api = createInvestDataApi({ store: first });
    const onData = (): void => { /* 替身不投帧 */ };

    api.subscribe('eastmoney:hot-stocks', { limit: 10 }, onData);
    expect(first.subscribe).toHaveBeenCalledTimes(1);

    const removeFirst = installDatasetStore(first);
    api.subscribe('eastmoney:hot-stocks', { limit: 10 }, onData);
    expect(first.subscribe).toHaveBeenCalledTimes(2);

    // 新一轮 apply 装上新账本,旧清理随后才跑:不能把新账本摘掉。
    const removeSecond = installDatasetStore(second);
    removeFirst();
    api.subscribe('eastmoney:hot-stocks', { limit: 10 }, onData);
    expect(first.subscribe).toHaveBeenCalledTimes(2);
    expect(second.subscribe).toHaveBeenCalledTimes(1);

    removeSecond();
    // 没有账本了:回到构造时的回退,而不是停在已卸下的那个上。
    api.subscribe('eastmoney:hot-stocks', { limit: 10 }, onData);
    expect(first.subscribe).toHaveBeenCalledTimes(3);
  });

  it('没有账本时报一次可重试的失败,而不是静默等到 12s 首帧超时', () => {
    const warn = vi.fn();
    const api = createInvestDataApi({ warn });
    const onError = vi.fn();
    const onStatus = vi.fn();

    const off = api.subscribe('ths:hot-list', { limit: 10 }, () => {}, onError, onStatus);

    expect(onStatus).toHaveBeenCalledWith('down');
    expect(onError).toHaveBeenCalledTimes(1);
    const error = onError.mock.calls[0]![0];
    expect(error.code).toBe('upstream-error');
    expect(error.retryable).toBe(true);
    expect(error.message).toContain('ths:hot-list');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(off).toBeTypeOf('function');
    expect(api.peek('ths:hot-list')).toBeUndefined();
    expect(api.status()).toBe('retrying');
  });
});
