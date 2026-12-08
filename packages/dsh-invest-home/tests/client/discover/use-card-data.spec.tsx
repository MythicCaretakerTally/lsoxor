// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 卡片数据 hook:300ms 挂载防抖、一屏 IntersectionObserver 预取、文档可见性、
 * store 五态、10s 无帧超时与 retry 走 `data.refresh`、卸载/换 dataset/停用释放。
 *
 * 这些全部是**行为**:返回的 `HomeCardData`、订阅参数、`off` 是否被调用。不检查
 * 内部状态对象,也不依赖任何日志文案。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useRef, type ReactElement } from 'react';
import type { DatasetEvent, InvestDataApi } from 'dsh-invest/client/service';
import type { HomeCardData, HomeCardDatasetRef, HomeCardResolved } from '../../../src/shared/cards.ts';
import {
  canonicalDatasetKey,
  staleAfterMs,
  useCardData,
} from '../../../src/client/discover/use-card-data.ts';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

interface FakeSubscription {
  readonly dataset: string;
  readonly params: unknown;
  readonly onData: (event: { readonly data: unknown; readonly asOf: number; readonly stale?: true; readonly source?: string; readonly degraded?: true }) => void;
  readonly onError?: (error: unknown) => void;
  readonly onStatus?: (status: string) => void;
  readonly off: ReturnType<typeof vi.fn>;
}

interface FakeData {
  readonly api: InvestDataApi;
  readonly subscribe: ReturnType<typeof vi.fn>;
  readonly refresh: ReturnType<typeof vi.fn>;
  readonly subscribeScene: ReturnType<typeof vi.fn>;
  readonly refreshScene: ReturnType<typeof vi.fn>;
  readonly subs: FakeSubscription[];
  emit(dataset: string, event: { readonly data: unknown; readonly asOf: number; readonly stale?: true; readonly source?: string; readonly degraded?: true }): void;
  emitError(dataset: string, error: unknown): void;
  emitStatus(dataset: string, status: string): void;
}

/** 一份只有推送的数据面替身:记录订阅,允许手动推帧/报错/报状态。 */
function makeData(options: {
  readonly peek?: (dataset: string, params: unknown) => DatasetEvent | undefined;
  readonly peekScene?: (scene: string, params: unknown) => DatasetEvent | undefined;
  readonly ready?: Promise<void>;
} = {}): FakeData {
  const subs: FakeSubscription[] = [];
  /** 记一条订阅；dataset 与场景各用一个 mock，测试才能断言走了哪个入口。 */
  const recorder = () => vi.fn((
    dataset: string,
    params: unknown,
    onData: FakeSubscription['onData'],
    onError?: (error: unknown) => void,
    onStatus?: (status: string) => void,
  ) => {
    const off = vi.fn();
    subs.push({
      dataset,
      params,
      onData,
      ...(onError === undefined ? {} : { onError }),
      ...(onStatus === undefined ? {} : { onStatus }),
      off,
    });
    // 真实 store 建立订阅时立刻回调一次当前状态。
    onStatus?.('live');
    return off;
  });
  const subscribe = recorder();
  const subscribeScene = recorder();
  const refresh = vi.fn();
  const refreshScene = vi.fn();
  return {
    api: {
      subscribe: subscribe as unknown as InvestDataApi['subscribe'],
      refresh: refresh as unknown as InvestDataApi['refresh'],
      peek: vi.fn(options.peek ?? (() => undefined)),
      ...(options.ready === undefined
        ? { ready: async (): Promise<void> => {} }
        : { ready: () => options.ready! }),
      scene: {
        subscribe: subscribeScene as unknown as InvestDataApi['subscribe'],
        refresh: refreshScene as unknown as InvestDataApi['refresh'],
        peek: vi.fn(options.peekScene ?? (() => undefined)),
      },
      status: () => 'live' as const,
    },
    subscribe,
    refresh,
    subscribeScene,
    refreshScene,
    subs,
    emit(dataset, event) {
      for (const sub of subs.filter((one) => one.dataset === dataset)) sub.onData(event);
    },
    emitError(dataset, error) {
      for (const sub of subs.filter((one) => one.dataset === dataset)) sub.onError?.(error);
    },
    emitStatus(dataset, status) {
      for (const sub of subs.filter((one) => one.dataset === dataset)) sub.onStatus?.(status);
    },
  };
}

/** 五种状态各自的可断言文本(与卡片的字典 key 对齐)。 */
function stateBody(data: HomeCardData): ReactElement {
  switch (data.status) {
    case 'static':
      return createElement('span', null, 'static');
    case 'loading':
      return createElement('span', null, DICT_ZH['card.loading']);
    case 'empty':
      return createElement('span', null, DICT_ZH['card.empty']);
    case 'ready':
      return createElement('span', null,
        `ready:${JSON.stringify(data.value)}:${data.asOf}`
        + `${data.stale === true ? ':stale' : ''}${data.cached === true ? ':cached' : ''}`
        + `${data.source === undefined ? '' : `:source=${data.source}`}${data.degraded === true ? ':degraded' : ''}`);
    case 'error':
      return createElement('div', null,
        createElement('span', null, data.message),
        createElement('button', { type: 'button', onClick: data.retry }, DICT_ZH['card.retry']));
  }
}

interface ProbeProps {
  readonly data: InvestDataApi;
  readonly dataset?: HomeCardDatasetRef;
  readonly resolved?: HomeCardResolved;
  readonly active: boolean;
  readonly minIntervalMs?: number;
}

/** 直接用 hook 的探针。 */
function Probe(props: ProbeProps): ReactElement {
  const card = useCardData({
    data: props.data,
    ...(props.dataset === undefined ? {} : { dataset: props.dataset }),
    ...(props.resolved === undefined ? {} : { resolved: props.resolved }),
    ...(props.minIntervalMs === undefined ? {} : { minIntervalMs: props.minIntervalMs }),
    active: props.active,
  });
  return createElement('div', { 'data-status': card.status }, stateBody(card));
}

/** 带观察目标的探针(IntersectionObserver 用例)。 */
function ObservedProbe(props: ProbeProps): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  const card = useCardData({
    data: props.data,
    ...(props.dataset === undefined ? {} : { dataset: props.dataset }),
    ...(props.resolved === undefined ? {} : { resolved: props.resolved }),
    active: props.active,
    targetRef: ref,
  });
  return createElement('div', { ref, 'data-status': card.status }, stateBody(card));
}

/** 可控的 IntersectionObserver。 */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];

  readonly options: IntersectionObserverInit | undefined;
  readonly observed: Element[] = [];
  disconnected = false;
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback;
    this.options = options;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(node: Element): void {
    this.observed.push(node);
  }

  unobserve(): void {
    /* 用例不关心单项取消 */
  }

  disconnect(): void {
    this.disconnected = true;
  }

  intersect(isIntersecting = true): void {
    this.callback(
      [{ isIntersecting } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (document as unknown as Record<string, unknown>)['visibilityState'];
});

/** 在 act 里推进假时钟。 */
async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** 按名字找一个按钮。 */
function buttonNamed(view: Mounted, name: string): HTMLButtonElement | undefined {
  return view.queryAll('button').find((one) => one.textContent === name) as HTMLButtonElement | undefined;
}

/** 覆盖 `document.visibilityState` 并派发一次变化。 */
function setVisibility(value: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
}

describe('useCardData', () => {
  it('is static when the card declares no dataset and never touches the store', () => {
    const data = makeData();
    mounted = mount(createElement(Probe, { data: data.api, active: true }));

    expect(mounted.text()).toBe('static');
    expect(data.subscribe).not.toHaveBeenCalled();
    expect(data.refresh).not.toHaveBeenCalled();
  });

  it('debounces the subscription by 300ms and maps a frame to ready', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y', params: { limit: 20 } },
      active: true,
    }));

    expect(mounted.text()).toContain(DICT_ZH['card.loading']);
    await advance(299);
    expect(data.subscribe).not.toHaveBeenCalled();
    await advance(1);
    expect(data.subscribe).toHaveBeenCalledTimes(1);

    const call = data.subscribe.mock.calls[0] as [string, unknown, unknown, unknown, unknown];
    expect(call[0]).toBe('x:y');
    expect(call[1]).toEqual({ limit: 20 });
    expect(typeof call[2]).toBe('function');
    expect(typeof call[3]).toBe('function');
    expect(typeof call[4]).toBe('function');

    await flush(() => { data.emit('x:y', { data: { n: 1 }, asOf: 7 }); });
    expect(mounted.text()).toBe('ready:{"n":1}:7');
  });

  it('maps a null frame to empty and keeps stale explicit', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));
    await advance(300);
    await flush(() => { data.emit('x:y', { data: null, asOf: 1 }); });
    expect(mounted.text()).toContain(DICT_ZH['card.empty']);

    await flush(() => { data.emit('x:y', { data: { n: 2 }, asOf: 3, stale: true }); });
    expect(mounted.text()).toBe('ready:{"n":2}:3:stale');
  });

  it('maps a store error to a retryable error and retries through data.refresh', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y', params: { limit: 20 } },
      active: true,
    }));
    await advance(300);
    await flush(() => {
      data.emitError('x:y', { code: 'rate-limited', message: '限速', retryable: true });
    });

    expect(mounted.query('[data-status="error"]')).not.toBeNull();
    expect(mounted.text()).toContain('限速');
    const retry = buttonNamed(mounted, DICT_ZH['card.retry']);
    expect(retry).toBeDefined();

    await flush(() => { retry?.click(); });
    expect(data.refresh).toHaveBeenCalledWith('x:y', { limit: 20 });
    expect(mounted.text()).toContain(DICT_ZH['card.loading']);

    await flush(() => { data.emit('x:y', { data: { n: 3 }, asOf: 9 }); });
    expect(mounted.text()).toBe('ready:{"n":3}:9');
  });

  it('turns a 10s no-frame subscription into a retryable error without releasing it', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));

    await advance(10_000);
    expect(mounted.query('[data-status="error"]')).not.toBeNull();
    expect(mounted.text()).toContain('数据在 10 秒内没有到达');
    expect(buttonNamed(mounted, DICT_ZH['card.retry'])).toBeDefined();
    // 订阅继续:超时只标错误,不是一次退订。
    expect(data.subs[0]?.off).not.toHaveBeenCalled();

    await flush(() => { data.emit('x:y', { data: { ok: true }, asOf: 11 }); });
    expect(mounted.text()).toBe('ready:{"ok":true}:11');
  });

  it('marks the card unavailable when the subscription reports down before any frame', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));
    await advance(300);
    await flush(() => { data.emitStatus('x:y', 'down'); });
    expect(mounted.query('[data-status="error"]')).not.toBeNull();
    expect(mounted.text()).toContain('数据源不可用');
  });

  it('keeps the last value but marks it stale when the connection drops, and clears it on a new frame', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));
    await advance(300);
    const asOf = Date.now();
    await flush(() => { data.emit('x:y', { data: { n: 1 }, asOf }); });
    expect(mounted.text()).toBe(`ready:{"n":1}:${asOf}`);

    // 断线:值还在,但不能再冒充「刚取到」。
    await flush(() => { data.emitStatus('x:y', 'retrying'); });
    expect(mounted.text()).toBe(`ready:{"n":1}:${asOf}:stale`);
    expect(mounted.query('[data-status="ready"]')).not.toBeNull();

    // 重连后的新帧把标记清掉。
    await flush(() => { data.emit('x:y', { data: { n: 2 }, asOf: Date.now() }); });
    expect(mounted.text()).not.toContain(':stale');
  });

  it('marks a ready value stale once asOf is older than 15s, without waiting for a status frame', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));
    await advance(300);
    const asOf = Date.now();
    await flush(() => { data.emit('x:y', { data: { n: 1 }, asOf }); });
    expect(mounted.text()).not.toContain(':stale');

    // 阈值是 3× 数据地板(spec §9.1):14.999s 仍算新,15s 起算旧。
    await advance(14_999);
    expect(mounted.text()).not.toContain(':stale');
    await advance(1);
    expect(mounted.text()).toBe(`ready:{"n":1}:${asOf}:stale`);
    expect(mounted.query('[data-status="ready"]')).not.toBeNull();
  });

  it('derives the threshold as 3× the dataset interval, never below 15s', () => {
    expect(staleAfterMs(undefined)).toBe(15_000);
    expect(staleAfterMs(5_000)).toBe(15_000);
    expect(staleAfterMs(10_000)).toBe(30_000);
    expect(staleAfterMs(60_000)).toBe(180_000);
    expect(staleAfterMs(Number.NaN)).toBe(15_000);
    expect(staleAfterMs(0)).toBe(15_000);
  });

  it('does not mark a 60s dataset stale before 180s', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
      minIntervalMs: 60_000,
    }));
    await advance(300);
    const asOf = Date.now();
    await flush(() => { data.emit('x:y', { data: { n: 1 }, asOf }); });
    expect(mounted.text()).not.toContain(':stale');

    // 3×60s = 180s:宿主 60s 才推下一帧,中间 120s 是正常的,不是旧数据。
    await advance(179_999);
    expect(mounted.text()).not.toContain(':stale');
    await advance(1);
    expect(mounted.text()).toBe(`ready:{"n":1}:${asOf}:stale`);
  });

  it('gives the 10s Sina snapshot a 30s threshold, not the 15s floor', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'sina:global' },
      active: true,
      minIntervalMs: 10_000,
    }));
    await advance(300);
    const asOf = Date.now();
    await flush(() => { data.emit('sina:global', { data: { n: 1 }, asOf }); });
    expect(mounted.text()).not.toContain(':stale');

    await advance(29_999);
    expect(mounted.text()).not.toContain(':stale');
    await advance(1);
    expect(mounted.text()).toBe(`ready:{"n":1}:${asOf}:stale`);
  });

  it('releases the subscription on unmount', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));
    await advance(300);
    const off = data.subs[0]?.off;
    mounted.unmount();
    mounted = undefined;
    expect(off).toHaveBeenCalledTimes(1);
  });

  it('does not subscribe while inactive and releases when it turns inactive', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: false,
    }));
    await advance(5_000);
    expect(data.subscribe).not.toHaveBeenCalled();

    mounted.rerender(createElement(Probe, { data: data.api, dataset: { id: 'x:y' }, active: true }));
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(1);
    const off = data.subs[0]?.off;

    mounted.rerender(createElement(Probe, { data: data.api, dataset: { id: 'x:y' }, active: false }));
    expect(off).toHaveBeenCalledTimes(1);
    await advance(5_000);
    expect(data.subscribe).toHaveBeenCalledTimes(1);
  });

  it('uses a canonical dataset key: reordered params do not resubscribe', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y', params: { a: 1, b: 2 } },
      active: true,
    }));
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(1);

    mounted.rerender(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y', params: { b: 2, a: 1 } },
      active: true,
    }));
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(1);

    mounted.rerender(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y', params: { a: 1, b: 3 } },
      active: true,
    }));
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(2);
    expect(data.subs[0]?.off).toHaveBeenCalledTimes(1);
    expect(data.subs[1]?.params).toEqual({ a: 1, b: 3 });
  });

  it('canonicalDatasetKey ignores key order and distinguishes values', () => {
    expect(canonicalDatasetKey({ id: 'x:y', params: { b: 2, a: 1 } }))
      .toBe(canonicalDatasetKey({ id: 'x:y', params: { a: 1, b: 2 } }));
    expect(canonicalDatasetKey({ id: 'x:y' })).toBe(canonicalDatasetKey({ id: 'x:y', params: {} }));
    expect(canonicalDatasetKey({ id: 'x:y', params: { a: 1 } }))
      .not.toBe(canonicalDatasetKey({ id: 'x:y', params: { a: 2 } }));
    expect(canonicalDatasetKey({ id: 'x:y' })).not.toBe(canonicalDatasetKey({ id: 'x:z' }));
  });

  it('subscribes only once the card is visible', async () => {
    vi.useFakeTimers();
    FakeIntersectionObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const data = makeData();
    mounted = mount(createElement(ObservedProbe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));

    expect(FakeIntersectionObserver.instances).toHaveLength(1);
    const observer = FakeIntersectionObserver.instances[0];
    expect(observer?.options).toMatchObject({ root: null, threshold: 0 });
    // 不预取:不可见的卡不该订阅。
    expect(observer?.options?.rootMargin).toBeUndefined();
    expect(observer?.observed).toHaveLength(1);

    await advance(300);
    expect(data.subscribe).not.toHaveBeenCalled();

    await flush(() => { observer?.intersect(); });
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(1);
    // 观察器留着:离开范围时还要靠它退订。
    expect(observer?.disconnected).toBe(false);
  });

  it('never subscribes a card that stays invisible', async () => {
    vi.useFakeTimers();
    FakeIntersectionObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const data = makeData();
    mounted = mount(createElement(ObservedProbe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));
    const observer = FakeIntersectionObserver.instances[0];

    await flush(() => { observer?.intersect(false); });
    await advance(5_000);
    expect(data.subscribe).not.toHaveBeenCalled();
  });

  it('releases while the card is invisible, keeping the view, and resubscribes on return', async () => {
    vi.useFakeTimers();
    FakeIntersectionObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const data = makeData();
    mounted = mount(createElement(ObservedProbe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));
    const observer = FakeIntersectionObserver.instances[0];

    await flush(() => { observer?.intersect(); });
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(1);
    await flush(() => { data.emit('x:y', { data: { n: 1 }, asOf: 7 }); });
    expect(mounted.text()).toBe('ready:{"n":1}:7');
    const off = data.subs[0]?.off;

    // 滚出视口:订阅还回去,画面保留。
    await flush(() => { observer?.intersect(false); });
    expect(off).toHaveBeenCalledTimes(1);
    expect(mounted.text()).toBe('ready:{"n":1}:7');

    // 滚回来:重新订阅(store 的 1s 宽限决定要不要真退)。
    await flush(() => { observer?.intersect(); });
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(2);
  });

  it('waits for a visible document and releases the subscription when hidden', async () => {
    vi.useFakeTimers();
    setVisibility('hidden');
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));
    await advance(300);
    expect(data.subscribe).not.toHaveBeenCalled();

    await flush(() => {
      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(1);
    const off = data.subs[0]?.off;

    await flush(() => {
      setVisibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(off).toHaveBeenCalledTimes(1);
  });
});


describe('场景解析', () => {
  it('subscribes the resolved scene id and params instead of the fallback dataset', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'sina:global' },
      resolved: { id: 'market:global', params: { market: 'global' }, via: 'scene' },
      active: true,
    }));
    await advance(300);
    expect(data.subscribeScene).toHaveBeenCalledTimes(1);
    expect(data.subscribe.mock.calls.length).toBe(0);
    expect(data.subscribeScene.mock.calls[0]?.[0]).toBe('market:global');
    expect(data.subscribeScene.mock.calls[0]?.[1]).toEqual({ market: 'global' });

    await flush(() => { data.emit('market:global', { data: { ok: true }, asOf: 5 }); });
    expect(mounted.text()).toBe('ready:{"ok":true}:5');
  });

  it('passes source and degraded through the ready state', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      resolved: { id: 'market:global', via: 'scene' },
      active: true,
    }));
    await advance(300);
    await flush(() => {
      data.emit('market:global', { data: { n: 1 }, asOf: 7, source: 'sina:global', degraded: true });
    });
    expect(mounted.text()).toBe('ready:{"n":1}:7:source=sina:global:degraded');
  });

  it('seeds from the fallback dataset frame when the scene has none', async () => {
    vi.useFakeTimers();
    const data = makeData({
      peek: (dataset) => (dataset === 'sina:global'
        ? { data: { n: 0 }, asOf: 1, stale: true }
        : undefined),
    });
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'sina:global' },
      resolved: { id: 'market:global', via: 'scene' },
      active: true,
    }));

    await flush();
    expect(mounted.text()).toBe('ready:{"n":0}:1:stale:cached');

    await advance(300);
    await flush(() => { data.emit('market:global', { data: { n: 1 }, asOf: 5 }); });
    expect(mounted.text()).toBe('ready:{"n":1}:5');
  });

  it('retries through the resolved identity', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'sina:global' },
      resolved: { id: 'market:global', via: 'scene' },
      active: true,
    }));
    await advance(300);
    await flush(() => { data.emitError('market:global', { code: 'upstream-error', message: '上游挂了' }); });
    const retry = buttonNamed(mounted, DICT_ZH['card.retry']);
    await flush(() => { retry?.click(); });
    expect(data.refreshScene).toHaveBeenCalledWith('market:global', {});
    expect(data.refresh).not.toHaveBeenCalled();
  });
});

describe('缓存', () => {
  it('先渲染持久层的旧数据(带 stale),推送到达后覆盖', async () => {
    vi.useFakeTimers();
    const data = makeData({
      peek: (dataset) => (dataset === 'x:y'
        ? { data: { n: 0 }, asOf: 1, stale: true }
        : undefined),
    });
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y', params: { limit: 20 } },
      active: true,
    }));

    await flush();
    expect(mounted.text()).toBe('ready:{"n":0}:1:stale:cached');
    expect(data.subscribe).not.toHaveBeenCalled();

    await advance(300);
    await flush(() => { data.emit('x:y', { data: { n: 1 }, asOf: 5 }); });
    expect(mounted.text()).toBe('ready:{"n":1}:5');
  });

  it('订阅报错不抹掉已经画出来的旧数据,只把它标旧', async () => {
    vi.useFakeTimers();
    const data = makeData({
      peek: () => ({ data: { n: 0 }, asOf: 1, stale: true }),
    });
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));
    await flush();
    expect(mounted.query('[data-status="ready"]')).not.toBeNull();

    await advance(300);
    await flush(() => { data.emitError('x:y', { code: 'rate-limited', message: '限速' }); });
    expect(mounted.query('[data-status="ready"]')).not.toBeNull();
    expect(mounted.text()).toBe('ready:{"n":0}:1:stale:cached');
  });

  it('实时帧先到时，迟到的旧数据不覆盖它', async () => {
    vi.useFakeTimers();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const data = makeData({
      peek: () => ({ data: { n: 0 }, asOf: 1, stale: true }),
      ready: gate,
    });
    mounted = mount(createElement(Probe, {
      data: data.api,
      dataset: { id: 'x:y' },
      active: true,
    }));

    await advance(300);
    await flush(() => { data.emit('x:y', { data: { n: 9 }, asOf: 9 }); });
    release();
    await flush();
    expect(mounted.text()).toBe('ready:{"n":9}:9');
  });
});
