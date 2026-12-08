import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { useRankingFeed, type RankingFeed } from '../../../src/client/rankings/feed.ts';
import type { RankingEntry } from '../../../src/client/rankings/types.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;
let latest: RankingFeed | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  latest = undefined;
  vi.useRealTimers();
});

const ENTRY: RankingEntry = {
  id: 'demo:rows',
  label: { zh: '榜', en: 'Board' },
  category: 'a-share',
  dataset: { id: 'demo:rows', params: { limit: 100 } },
  itemsPath: 'items',
  row: { idPath: 'id', namePath: 'name' },
  columns: [{ key: 'c', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent' }],
};

interface Fake {
  readonly api: InvestDataApi;
  readonly subscribe: ReturnType<typeof vi.fn>;
  readonly off: ReturnType<typeof vi.fn>;
  emit(data: unknown): void;
  fail(error: unknown): void;
  status(value: 'live' | 'retrying' | 'down'): void;
}

function makeData(): Fake {
  let onData: ((event: { data: unknown; asOf: number }) => void) | undefined;
  let onError: ((error: unknown) => void) | undefined;
  let onStatus: ((value: 'live' | 'retrying' | 'down') => void) | undefined;
  const off = vi.fn();
  const subscribe = vi.fn((
    _dataset: string,
    _params: unknown,
    next: (event: { data: unknown; asOf: number }) => void,
    failure?: (error: unknown) => void,
    status?: (value: string) => void,
  ) => {
    onData = next;
    onError = failure;
    onStatus = status as typeof onStatus;
    status?.('live');
    return off;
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
    off,
    emit(data) { onData?.({ data, asOf: 1 }); },
    fail(error) { onError?.(error); },
    status(value) { onStatus?.(value); },
  };
}

function Probe(props: { data: InvestDataApi; entry?: RankingEntry; active: boolean }): ReactElement {
  const feed = useRankingFeed({
    data: props.data,
    entry: props.entry ?? ENTRY,
    active: props.active,
  });
  latest = feed;
  return createElement('span', { 'data-status': feed.state.status }, String(feed.rows.length));
}

describe('榜单数据 hook', () => {
  it('active 保持订阅；非 active 不订阅', async () => {
    const fake = makeData();
    mounted = mount(createElement(Probe, { data: fake.api, active: true }));
    await flush(() => { fake.emit({ items: [] }); });
    expect(fake.subscribe).toHaveBeenCalledTimes(1);
    expect(fake.off).not.toHaveBeenCalled();
    expect(latest?.state.status).toBe('empty');

    const next = makeData();
    mounted.rerender(createElement(Probe, { data: next.api, active: false }));
    expect(next.subscribe).not.toHaveBeenCalled();
  });

  it('载荷点名 unavailable 时给可重试的 unavailable，不是 empty', async () => {
    const fake = makeData();
    const entry: RankingEntry = {
      ...ENTRY,
      itemsPath: 'industry',
      unavailablePath: 'unavailable',
      section: 'industry',
    };
    mounted = mount(createElement(Probe, { data: fake.api, entry, active: true }));
    await flush(() => { fake.emit({ industry: [], unavailable: ['industry'] }); });
    expect(latest?.state.status).toBe('unavailable');
  });

  it('错误后 retry 重新订阅', async () => {
    const fake = makeData();
    mounted = mount(createElement(Probe, { data: fake.api, active: true }));
    await flush(() => { fake.fail(Object.assign(new Error('上游限速'), { code: 'rate-limited' })); });
    expect(latest?.state).toMatchObject({ status: 'error', code: 'rate-limited' });
    await flush(() => { latest?.retry(); });
    expect(fake.api.refresh).toHaveBeenCalledTimes(1);
    expect(fake.subscribe).toHaveBeenCalledTimes(1);
  });

  it('文档隐藏时不订阅，恢复可见后才订阅', async () => {
    let visibility: DocumentVisibilityState = 'hidden';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    const fake = makeData();
    mounted = mount(createElement(Probe, { data: fake.api, active: true }));
    await flush();
    expect(fake.subscribe).not.toHaveBeenCalled();
    visibility = 'visible';
    await flush(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(fake.subscribe).toHaveBeenCalledTimes(1);
  });

  it('store 里已有帧时 peek 直接种子，不等订阅', async () => {
    const fake = makeData();
    fake.api.peek = vi.fn(() => ({
      data: { items: [{ id: 'seed', name: 'Seed', changePct: 1 }] },
      asOf: 1,
    })) as unknown as InvestDataApi['peek'];
    mounted = mount(createElement(Probe, { data: fake.api, active: true }));
    await flush();
    expect(latest?.state.status).toBe('ready');
    expect(latest?.rows).toHaveLength(1);
  });

  it('retrying/down 保留已有行并标 stale', async () => {
    const fake = makeData();
    mounted = mount(createElement(Probe, { data: fake.api, active: true }));
    await flush(() => { fake.emit({ items: [{ id: 'a', name: 'A', changePct: 1 }] }); });
    await flush(() => { fake.status('retrying'); });
    expect(latest?.state).toMatchObject({ status: 'ready', stale: true });
    expect(latest?.rows).toHaveLength(1);
  });
});
