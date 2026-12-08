// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * useDataset 的 history 适配器：缓存帧先画，历史库补回来后再替换。
 * @module tests/client/use-dataset-history
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { useDataset, type DatasetHistory } from '../../src/client/use-dataset.ts';
import { mount, settle, type Mounted } from './helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function fakeData(): InvestDataApi {
  return {
    subscribe: (() => () => {}) as unknown as InvestDataApi['subscribe'],
    refresh: vi.fn(),
    peek: (() => undefined) as unknown as InvestDataApi['peek'],
    status: () => 'live',
    scene: {
      subscribe: (() => () => {}) as unknown as InvestDataApi['subscribe'],
      refresh: vi.fn(),
      peek: (() => undefined) as unknown as InvestDataApi['peek'],
    },
  };
}

function Probe(props: { data: InvestDataApi; history: DatasetHistory }) {
  const state = useDataset<{ n: number }>(
    props.data,
    'demo:one',
    undefined,
    0,
    { history: props.history },
  );
  return createElement('span', { 'data-testid': 'value' }, state.status === 'ready' ? String(state.value.n) : state.status);
}

describe('useDataset history', () => {
  it('旧数据先画，hydrate 后替换', async () => {
    const history: DatasetHistory = {
      strip: (data) => data,
      hydrate: vi.fn(async () => ({ n: 2 })),
      write: vi.fn(),
    };
    const data = fakeData();
    (data as unknown as { peek: unknown }).peek = () => ({ data: { n: 1 }, asOf: 1, stale: true });
    mounted = mount(createElement(Probe, { data, history }));
    expect(mounted.text()).toBe('1');
    await settle();
    expect((history.hydrate as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
    expect(mounted.text()).toBe('2');
  });

  it('核心快照回放的 stale 帧也会补历史', async () => {
    const history: DatasetHistory = {
      strip: (data) => data,
      hydrate: vi.fn(async () => ({ n: 7 })),
      write: vi.fn(),
    };
    const data = fakeData();
    (data as unknown as { peek: unknown }).peek = () => ({ data: { n: 1 }, asOf: 1, stale: true });
    mounted = mount(createElement(Probe, { data, history }));
    expect(mounted.text()).toBe('1');
    await settle();
    expect(mounted.text()).toBe('7');
  });

  it('新帧到达时写历史库', async () => {
    const history: DatasetHistory = {
      strip: vi.fn((data) => ({ ...(data as { n: number }), stripped: true })),
      hydrate: vi.fn(async (data) => data),
      write: vi.fn(),
    };
    const data = fakeData();
    let emit: ((frame: { data: unknown; asOf: number }) => void) | undefined;
    (data as unknown as { subscribe: unknown }).subscribe = (
      _id: string,
      _params: unknown,
      onData: (frame: { data: unknown; asOf: number }) => void,
    ) => {
      emit = onData;
      return () => {};
    };
    mounted = mount(createElement(Probe, { data, history }));
    await settle();
    emit?.({ data: { n: 9 }, asOf: 2 });
    await settle();
    expect(history.write).toHaveBeenCalledWith({ n: 9 });
    expect(mounted.text()).toBe('9');
  });
});
