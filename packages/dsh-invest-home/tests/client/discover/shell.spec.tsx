// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 发现面外壳:席位选择/逃生口/错误边界、布局控制面订阅(无 HTTP 读)、一次 PUT 与
 * 默认面收到的 config/components。
 *
 * 布局**只走控制 dataset**(`dsh-invest-home:layout`):页面不 GET、不轮询;写只有
 * 一次 `PUT /dsh-invest-home/layout`。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import {
  DiscoverShell,
  type DiscoverShellProps,
  type DiscoverSurfaceProps,
} from '../../../src/client/discover/shell.tsx';
import {
  createLayoutHub,
  useHomeLayout,
  type HomeLayoutController,
} from '../../../src/client/discover/use-layout.ts';
import { HOME_CARDS_SLOT, HOME_DISCOVER_SLOT } from '../../../src/client/constants.ts';
import type { HomeLayoutSnapshot } from '../../../src/host/registry.ts';
import type { SlotsLike } from '../../../src/client/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 一条席位记录(与宿主 `entries(name)` 的投影同形)。 */
interface Seed {
  readonly options: Record<string, unknown>;
  readonly component: unknown;
}

/** 一个按席位名返回账本的替身。 */
function makeSlots(byName: Record<string, readonly Seed[]> = {}): SlotsLike {
  return {
    inject(_name, fn) {
      const off = fn();
      return () => { if (typeof off === 'function') off(); };
    },
    register() { return () => undefined; },
    entries: (name: string) => byName[name] ?? [],
    subscribe: (_name: string, _listener: () => void) => () => undefined,
  };
}

/** 一份合法的布局快照。 */
function snapshotOf(revision: number, overrides: Partial<HomeLayoutSnapshot> = {}): HomeLayoutSnapshot {
  return { revision, persisted: true, status: 'ready', cards: [], catalog: [], ...overrides };
}

/** 布局控制 dataset 的替身:记录订阅参数,允许手动推帧/报错。 */
function fakeDataApi(): {
  readonly api: InvestDataApi;
  readonly subscribe: ReturnType<typeof vi.fn>;
  emit(payload: unknown): void;
  emitError(error: unknown): void;
} {
  interface Handlers {
    onData: (event: { readonly data: unknown; readonly asOf: number }) => void;
    onError?: (error: unknown) => void;
  }
  let handlers: Handlers | undefined;
  const subscribe = vi.fn((
    _dataset: string,
    _params: unknown,
    onData: Handlers['onData'],
    onError?: Handlers['onError'],
  ) => {
    handlers = { onData, ...(onError === undefined ? {} : { onError }) };
    return () => { handlers = undefined; };
  });
  return {
    api: {
      subscribe: subscribe as unknown as InvestDataApi['subscribe'],
      refresh: vi.fn(),
      peek: vi.fn(),
      scene: {
        subscribe: subscribe as unknown as InvestDataApi['subscribe'],
        refresh: vi.fn(),
        peek: vi.fn(),
      },
      status: () => 'live' as const,
    },
    subscribe,
    emit(payload: unknown) {
      handlers?.onData({ data: payload, asOf: 1 });
    },
    emitError(error: unknown) {
      handlers?.onError?.(error);
    },
  };
}

/** 发现面外壳的基础 props。 */
function baseProps(data: InvestDataApi, slots?: SlotsLike): DiscoverShellProps {
  return {
    active: true,
    ...(slots === undefined ? {} : { slots }),
    data,
    openInstrument: () => false,
    openPage: () => false,
  };
}

describe('DiscoverShell:发现面选择', () => {
  it('renders the winning surface and falls back to the default when it is gone', () => {
    const data = fakeDataApi();
    const custom = () => createElement('div', null, 'custom');
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [{ options: { id: 'p', priority: 0 }, component: custom }],
    }))));
    expect(mounted.text()).toContain('custom');

    mounted.rerender(createElement(DiscoverShell, baseProps(data.api, makeSlots())));
    expect(mounted.text()).toContain('默认卡片容器');
    expect(mounted.text()).not.toContain('custom');
  });

  it('forces the default surface with ?dsh-invest-home=default', () => {
    window.history.replaceState(null, '', '/?dsh-invest-home=default');
    const data = fakeDataApi();
    const custom = () => createElement('div', null, 'custom');
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [{ options: { id: 'p', priority: 0 }, component: custom }],
    }))));

    expect(mounted.text()).toContain('默认卡片容器');
    expect(mounted.text()).not.toContain('custom');
  });

  it('forces the registered id-less default surface over a lower-priority replacement', async () => {
    window.history.replaceState(null, '', '/?dsh-invest-home=default');
    const data = fakeDataApi();
    const defaultSurface = () => createElement('div', null, 'default body');
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [
        { options: { id: 'p', priority: 0 }, component: () => createElement('div', null, 'custom') },
        { options: { priority: 1000 }, component: defaultSurface },
      ],
    }))));

    await flush(() => { data.emit(snapshotOf(4)); });
    expect(mounted.text()).toContain('default body');
    expect(mounted.text()).not.toContain('custom');
  });

  it('does not mistake an id-less lower-priority surface for the default', async () => {
    const data = fakeDataApi();
    const defaultSurface = () => createElement('div', null, 'default body');
    const seen: DiscoverSurfaceProps[] = [];
    const replacement = (props: DiscoverSurfaceProps) => {
      seen.push(props);
      return createElement('div', null, 'replacement body');
    };
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [
        // 无 id 的替换面:single 席位允许没有 id,但它不是默认面。
        { options: { priority: 0 }, component: replacement },
        { options: { priority: 1000 }, component: defaultSurface },
      ],
    }))));

    expect(mounted.text()).toContain('replacement body');
    expect(mounted.text()).not.toContain('default body');
    // 默认面的 config/components 不该漏给替换面(即使它没有 id)。
    expect(seen.at(-1)?.config).toBeUndefined();
    expect(seen.at(-1)?.components).toBeUndefined();
  });

  it('?default finds the priority-1000 default even when a lower id-less surface is registered', async () => {
    window.history.replaceState(null, '', '/?dsh-invest-home=default');
    const data = fakeDataApi();
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [
        { options: { priority: 0 }, component: () => createElement('div', null, 'replacement body') },
        { options: { priority: 1000 }, component: () => createElement('div', null, 'default body') },
      ],
    }))));

    await flush(() => { data.emit(snapshotOf(6)); });
    expect(mounted.text()).toContain('default body');
    expect(mounted.text()).not.toContain('replacement body');
  });

  it('falls back to the placeholder when the default surface throws', async () => {
    // 默认面(Task 15 的容器)抛错时页面仍然可用:错误边界回退到占位。
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const data = fakeDataApi();
    const Boom = () => { throw new Error('default boom'); };
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [{ options: { priority: 1000 }, component: Boom }],
    }))));

    await flush(() => { data.emit(snapshotOf(2)); });
    expect(mounted.text()).toContain('发现面出错');
    expect(mounted.text()).toContain('默认卡片容器');
    // 默认面自己出错时不给「使用默认发现面」按钮(点了还是同一个面)。
    expect(mounted.queryAll('button').some((one) => one.textContent === '使用默认发现面')).toBe(false);
    errorSpy.mockRestore();
  });

  it('falls back to the default surface when a replacement throws', async () => {
    // React 的错误边界会往 console.error 打一份;这里只静音预期噪声,不断言它。
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const data = fakeDataApi();
    const Boom = () => { throw new Error('boom'); };
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [{ options: { id: 'boom', priority: 0 }, component: Boom }],
    }))));

    expect(mounted.text()).toContain('发现面出错');
    const fallback = mounted.queryAll('button').find((one) => one.textContent === '使用默认发现面');
    expect(fallback).toBeDefined();
    await flush(() => { (fallback as HTMLElement | undefined)?.click(); });
    expect(mounted.text()).toContain('默认卡片容器');
    errorSpy.mockRestore();
  });

  it('fails open to the seed default layout while the layout dataset has no snapshot', async () => {
    // 控制数据集还没到 / 被代理拦掉:不能只剩一个「默认卡片容器」死胡同。
    const data = fakeDataApi();
    const received: DiscoverSurfaceProps[] = [];
    const Card = () => null;
    function DefaultSurface(props: DiscoverSurfaceProps): ReactElement {
      received.push(props);
      return createElement('div', null, 'default body');
    }
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [{ options: { priority: 1000 }, component: DefaultSurface }],
      [HOME_CARDS_SLOT]: [{ options: { id: 'eastmoney:hot-stocks', priority: 0 }, component: Card }],
    }))));

    // 首帧之前:默认面照画,状态条说「先显示默认布局」。
    expect(mounted.text()).toContain('default body');
    expect(mounted.text()).toContain('先显示默认布局');
    expect(mounted.text()).not.toContain('默认卡片容器');
    const props = received.at(-1);
    expect(props?.config).toBeUndefined();
    expect(props?.components?.get('eastmoney:hot-stocks')).toBe(Card);
    // 只读:没有写入口,弹窗/拖拽都不会把默认布局写回宿主。
    expect(props?.onSaveLayout).toBeUndefined();
    expect(props?.onResetLayout).toBeUndefined();

    // 明确不可用(订阅失败):仍然是默认布局,但状态条换成「不可用」。
    await flush(() => { data.emitError({ code: 'upstream-error', message: '没了' }); });
    expect(mounted.text()).toContain('默认布局');
    expect(mounted.text()).toContain('布局同步不可用');
    expect(mounted.text()).not.toContain('默认卡片容器');
    expect(received.at(-1)?.config).toBeUndefined();
  });

  it('does not flash「布局不可用」before the page socket is live', () => {
    const data = fakeDataApi();
    // 冷启动:store 的连接状态还不是 live,但订阅没有报错。
    (data.api as unknown as { status: unknown }).status = () => 'retrying';
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [{ options: { priority: 1000 }, component: () => createElement('div', null, 'default body') }],
    }))));

    expect(mounted.text()).toContain('正在同步布局');
    expect(mounted.text()).not.toContain('布局同步不可用');
  });

  it('still shows the placeholder when the layout is unavailable and no default surface exists', async () => {
    const data = fakeDataApi();
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots())));

    await flush(() => { data.emitError({ code: 'upstream-error', message: '没了' }); });
    expect(mounted.text()).toContain('默认卡片容器');
    expect(mounted.text()).toContain('布局同步不可用');
  });

  it('hands the layout snapshot and the card component ledger to the default surface', async () => {
    const data = fakeDataApi();
    const received: DiscoverSurfaceProps[] = [];
    const Card = () => null;
    function DefaultSurface(props: DiscoverSurfaceProps): ReactElement {
      received.push(props);
      return createElement('div', null, `default ${props.config?.revision ?? 'none'}`);
    }
    mounted = mount(createElement(DiscoverShell, baseProps(data.api, makeSlots({
      [HOME_DISCOVER_SLOT]: [{ options: { priority: 1000 }, component: DefaultSurface }],
      [HOME_CARDS_SLOT]: [{ options: { id: 'eastmoney:hot-stocks', priority: 0 }, component: Card }],
    }))));

    await flush(() => { data.emit(snapshotOf(3)); });
    expect(mounted.text()).toContain('default 3');
    const props = received.at(-1);
    expect(props?.config?.revision).toBe(3);
    expect(props?.components?.get('eastmoney:hot-stocks')).toBe(Card);
    expect(props?.active).toBe(true);
  });

  it('does not re-forward its own renderSlot as an owner prop of the discover slot', async () => {
    const data = fakeDataApi();
    const calls: Array<{ name: string; props: Record<string, unknown> }> = [];
    const renderSlot = vi.fn((name: string, props: Record<string, unknown>) => {
      calls.push({ name, props });
      return createElement('div', null, `host:${name}`);
    }) as unknown as DiscoverShellProps['renderSlot'];
    mounted = mount(createElement(DiscoverShell, {
      ...baseProps(data.api, makeSlots({
        [HOME_DISCOVER_SLOT]: [{ options: { priority: 1000 }, component: () => null }],
      })),
      renderSlot,
    }));

    await flush(() => { data.emit(snapshotOf(1)); });
    const discover = calls.find((one) => one.name === HOME_DISCOVER_SLOT);
    expect(discover).toBeDefined();
    /*
     * 宿主把 owner props 排在 entry kit 之后。外壳这份 `renderSlot` 是**发现 tab**
     * 那一席的绑定(只声明了 discover);透传下去会顶掉发现面自己那一席的绑定
     * (声明了 cards),卡片一渲染就抛 `slot ... not declared`。
     */
    expect(discover?.props['renderSlot']).toBeUndefined();
  });

  it('forwards the environment and openers to a replacement surface', async () => {
    const data = fakeDataApi();
    let seen: DiscoverSurfaceProps | undefined;
    const Surface = (props: DiscoverSurfaceProps): ReactElement => {
      seen = props;
      return createElement('div', null, 'custom');
    };
    const openInstrument = vi.fn(() => true);
    const openPage = vi.fn(() => true);
    mounted = mount(createElement(DiscoverShell, {
      ...baseProps(data.api),
      locale: 'en',
      sessionId: 's1',
      workspace: '/w',
      slots: makeSlots({
        [HOME_DISCOVER_SLOT]: [{ options: { id: 'p', priority: 0 }, component: Surface }],
      }),
      openInstrument,
      openPage,
    }));

    expect(seen?.active).toBe(true);
    expect(seen?.locale).toBe('en');
    expect(seen?.sessionId).toBe('s1');
    expect(seen?.workspace).toBe('/w');
    expect(seen?.data).toBe(data.api);
    seen?.openInstrument({ venue: 'eastmoney.sh.stock', ticker: '600519' }, 'stock');
    expect(openInstrument).toHaveBeenCalledWith({ venue: 'eastmoney.sh.stock', ticker: '600519' }, 'stock');
    seen?.openPage('data-center');
    expect(openPage).toHaveBeenCalledWith('data-center');
    // 详情栈归外壳:没有详情组件、没有 target、也没有布局快照时返回 false。
    expect(seen?.openCardDetail('eastmoney:hot-stocks')).toBe(false);
  });
});

describe('DiscoverShell:布局控制面', () => {
  it('subscribes to the layout control dataset; 首帧没到之前不读 HTTP', async () => {
    const data = fakeDataApi();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const intervalSpy = vi.spyOn(globalThis, 'setInterval');

    mounted = mount(createElement(DiscoverShell, baseProps(data.api)));
    expect(data.subscribe).toHaveBeenCalledWith(
      'dsh-invest-home:layout',
      { board: 'discover' },
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
    );
    // 第五参是 onStatus:宿主重载会换掉整个页内数据账本,必须靠它重新订阅。
    expect(data.subscribe.mock.calls[0]).toHaveLength(5);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(intervalSpy).not.toHaveBeenCalled();

    await flush(() => { data.emit(snapshotOf(1)); });
    expect(mounted.text()).toContain('revision 1');
    // 帧已经到过:兜底读不再触发。
    await new Promise((resolve) => setTimeout(resolve, 1_700));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('首帧一直没到:1.5 秒后用一次请求响应补上,订阅不拆', async () => {
    const data = fakeDataApi();
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ ok: true, data: snapshotOf(9) }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    mounted = mount(createElement(DiscoverShell, baseProps(data.api)));
    expect(mounted.text()).toContain('正在同步布局');
    await vi.waitFor(() => {
      expect(mounted?.text()).toContain('revision 9');
    }, { timeout: 4_000 });
    expect(fetchMock).toHaveBeenCalledWith('/dsh-invest-home/layout?board=discover');
    // 订阅只建了一次:兜底不拆推送。
    expect(data.subscribe).toHaveBeenCalledTimes(1);
  }, 10_000);

  it('says the layout is unavailable when the control subscription fails', async () => {
    const data = fakeDataApi();
    mounted = mount(createElement(DiscoverShell, baseProps(data.api)));
    await flush(() => { data.emitError({ code: 'upstream-error', message: '没了' }); });
    expect(mounted.text()).toContain('布局同步不可用');
  });

  it('fills the first frame from the store cache via peek', () => {
    const data = fakeDataApi();
    const peek = vi.fn(() => ({ data: snapshotOf(7), asOf: 1 }));
    (data.api as unknown as { peek: unknown }).peek = peek;
    mounted = mount(createElement(DiscoverShell, baseProps(data.api)));
    expect(peek).toHaveBeenCalledWith('dsh-invest-home:layout', { board: 'discover' });
    expect(mounted.text()).toContain('revision 7');
  });

  it('does not subscribe while the discover tab is inactive', () => {
    const data = fakeDataApi();
    mounted = mount(createElement(DiscoverShell, { ...baseProps(data.api), active: false }));
    expect(data.subscribe).not.toHaveBeenCalled();
  });

  it('starts and stops the layout subscription with the active flag', async () => {
    const data = fakeDataApi();
    mounted = mount(createElement(DiscoverShell, { ...baseProps(data.api), active: false }));
    mounted.rerender(createElement(DiscoverShell, { ...baseProps(data.api), active: true }));
    expect(data.subscribe).toHaveBeenCalledTimes(1);

    mounted.rerender(createElement(DiscoverShell, { ...baseProps(data.api), active: false }));
    await flush(() => { data.emit(snapshotOf(9)); });
    expect(mounted.text()).not.toContain('revision 9');
  });
});

describe('useHomeLayout:保存', () => {
  /** 把 hook 的控制面暴露给测试的探针。 */
  function LayoutProbe(props: { readonly data: InvestDataApi }): ReactElement {
    latest = useHomeLayout({ data: props.data, active: true });
    return createElement('div', null, latest.status);
  }
  let latest: HomeLayoutController | undefined;

  /** 一次 HTTP 响应的最小面。 */
  function responseOf(status: number, payload: unknown): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => payload } as unknown as Response;
  }

  it('save sends exactly one PUT with baseRevision/order/cards', async () => {
    const data = fakeDataApi();
    const fetchMock = vi.fn(async () => responseOf(200, { ok: true, data: snapshotOf(2) }));
    vi.stubGlobal('fetch', fetchMock);
    mounted = mount(createElement(LayoutProbe, { data: data.api }));
    await flush(() => { data.emit(snapshotOf(1)); });

    let saved: HomeLayoutSnapshot | undefined;
    await flush(async () => {
      saved = await latest!.save({
        baseRevision: 1,
        order: ['eastmoney:hot-stocks'],
        cards: { 'eastmoney:hot-stocks': { enabled: false } },
      });
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/dsh-invest-home/layout');
    expect(init.method).toBe('PUT');
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(String(init.body))).toEqual({
      board: 'discover',
      baseRevision: 1,
      order: ['eastmoney:hot-stocks'],
      cards: { 'eastmoney:hot-stocks': { enabled: false } },
    });
    expect(saved).toMatchObject({ revision: 2 });
    expect(mounted.text()).toContain('ready');
  });

  it('maps 409 / 400 / 503 to readable save errors', async () => {
    const data = fakeDataApi();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(responseOf(409, { ok: false, code: 'stale-revision', message: 'stale', revision: 7 }))
      .mockResolvedValueOnce(responseOf(400, { ok: false, code: 'bad-args', message: 'order 少了卡' }))
      .mockResolvedValueOnce(responseOf(503, { ok: false, code: 'storage-unavailable', message: '库不可用' }));
    vi.stubGlobal('fetch', fetchMock);
    mounted = mount(createElement(LayoutProbe, { data: data.api }));

    /** 保存一次并拿回错误。 */
    async function failureOf(): Promise<{ code: string; message: string }> {
      let error: unknown;
      await flush(async () => {
        error = await latest!.save({ baseRevision: 1 }).catch((caught: unknown) => caught);
      });
      return error as { code: string; message: string };
    }

    const stale = await failureOf();
    expect(stale).toMatchObject({ code: 'stale-revision', revision: 7 });
    expect(stale.message).toMatch(/别处修改/);
    const bad = await failureOf();
    expect(bad).toMatchObject({ code: 'bad-args' });
    expect(bad.message).toMatch(/不合法/);
    const down = await failureOf();
    expect(down).toMatchObject({ code: 'storage-unavailable' });
    expect(down.message).toMatch(/不可用/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('createLayoutHub:提供顺序', () => {
  it('buffers subscribers until the data face attaches, then delivers frames', async () => {
    const data = fakeDataApi();
    const hub = createLayoutHub();
    hub.attach(undefined);
    const listener = vi.fn();
    const off = hub.subscribe(listener);
    expect(data.subscribe).not.toHaveBeenCalled();

    hub.attach(data.api);
    expect(data.subscribe).toHaveBeenCalledWith(
      'dsh-invest-home:layout',
      { board: 'discover' },
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
    );
    await flush(() => { data.emit(snapshotOf(5)); });
    expect(listener).toHaveBeenCalledTimes(1);

    off();
    await flush(() => { data.emit(snapshotOf(6)); });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('accepts subscribers after attach and saves through the feed', async () => {
    const data = fakeDataApi();
    const fetchMock = vi.fn(async () => responseOf(200, { ok: true, data: snapshotOf(3) }));
    vi.stubGlobal('fetch', fetchMock);
    const hub = createLayoutHub();
    hub.attach(data.api);

    const listener = vi.fn();
    const off = hub.subscribe(listener);
    await flush(() => { data.emit(snapshotOf(4)); });
    expect(listener).toHaveBeenCalledTimes(1);
    off();

    let saved: HomeLayoutSnapshot | undefined;
    await flush(async () => { saved = await hub.save({ baseRevision: 2 }); });
    expect(saved).toMatchObject({ revision: 3 });
  });
});

/** 一次 HTTP 响应的最小面。 */
function responseOf(status: number, payload: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => payload } as unknown as Response;
}
