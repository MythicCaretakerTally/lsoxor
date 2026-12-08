// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import {
  createNeedBus,
  installNeedBus,
  type NeedTransport,
  type WireNeed,
} from '../../../src/client/mux/needs.ts';
import { useDataJournal, useDataNeed, usePrice, useQuoteBatch } from '../../../src/client/use-data-need.ts';
import type { WatchlistQuote } from '../../../src/shared/watchlist.ts';
import { instrumentRefKey } from '../../../src/shared/invest/identity.ts';
import type { MuxStreamStatus } from '../../../src/client/mux/client.ts';

interface Call {
  readonly need: WireNeed;
  readonly handlers: Parameters<NeedTransport['subscribe']>[1];
  stopped: boolean;
}

function fakeTransport(): { transport: NeedTransport; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    transport: {
      subscribe(need, handlers) {
        const call: Call = { need, handlers, stopped: false };
        calls.push(call);
        return {
          stop() { call.stopped = true; },
          refresh() { /* no-op */ },
          get status(): MuxStreamStatus { return 'live'; },
        };
      },
    },
  };
}

interface Target { readonly venue: string; readonly ticker: string }

function target(venue: string, ticker: string): Target {
  return { venue, ticker };
}

function quote(venue: string, ticker: string, price: number): WatchlistQuote {
  return {
    key: instrumentRefKey({ venue, ticker }),
    venue,
    ticker,
    price,
    prevClose: price,
    pct: 0,
    chg: 0,
    providerId: 'test',
    asOf: 1,
    fetchedAt: 1,
  } as unknown as WatchlistQuote;
}

function Price({ target }: { readonly target: Target }): ReturnType<typeof createElement> {
  const state = usePrice(target);
  return createElement('span', { 'data-testid': instrumentRefKey(target) }, state.status === 'ready' ? String(state.value.price) : state.status);
}

function Journal({ sessionId }: { readonly sessionId: string }): ReturnType<typeof createElement> {
  const events = useRef<string[]>([]);
  const state = useDataJournal<{ seq: number }>(
    { kind: 'session-view', sessionId },
    (event) => { events.current.push(String(event.seq)); },
  );
  return createElement('span', null, `${state.status}:${events.current.join(',')}`);
}

function Quotes({ targets }: { readonly targets: readonly Target[] }): ReturnType<typeof createElement> {
  const state = useQuoteBatch(targets);
  const first = targets[0] === undefined ? undefined : state.byId.get(instrumentRefKey(targets[0]));
  return createElement('span', { 'data-testid': targets.map((one) => instrumentRefKey(one)).join(',') }, `${state.status}:${first?.price ?? '-'}`);
}

describe('useDataNeed', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
    installNeedBus(undefined);
    vi.useRealTimers();
  });

  test('两个组件要同一只股票的 price，只订阅一次', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport, graceMs: 0, debounceMs: 0 });
    installNeedBus(bus);
    act(() => {
      root.render(createElement('div', null,
        createElement(Price, { target: target('eastmoney', '600519') }),
        createElement(Price, { target: target('eastmoney', '600519') }),
      ));
    });
    act(() => { vi.advanceTimersByTime(5); });

    expect(calls).toHaveLength(1);
    act(() => {
      calls[0]!.handlers.onFrame({ quotes: [quote('eastmoney', '600519', 88.5)] });
    });
    expect(container.textContent).toBe('88.588.5');
    bus.dispose();
  });

  test('两个 useQuoteBatch 的不同 id 取并集，各自只看到自己的 slice', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport, graceMs: 0, debounceMs: 0 });
    installNeedBus(bus);
    act(() => {
      root.render(createElement('div', null,
        createElement(Quotes, { targets: [target('a', '1')] }),
        createElement(Quotes, { targets: [target('a', '2')] }),
      ));
    });
    act(() => { vi.advanceTimersByTime(5); });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.need).toMatchObject({
      kind: 'quotes',
      key: { rows: [{ venue: 'a', ticker: '1' }, { venue: 'a', ticker: '2' }] },
    });
    act(() => {
      calls[0]!.handlers.onFrame({ quotes: [quote('a', '1', 1), quote('a', '2', 2)] });
    });
    expect(container.textContent).toBe('ready:1ready:2');
    bus.dispose();
  });

  test('两张卡有重叠 id 时只发一条 quotes，并集去重', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport, debounceMs: 0 });
    installNeedBus(bus);
    act(() => {
      root.render(createElement('div', null,
        createElement(Quotes, { targets: [target('a', '1'), target('a', '2')] }),
        createElement(Quotes, { targets: [target('a', '2'), target('a', '3')] }),
      ));
    });
    act(() => { vi.advanceTimersByTime(5); });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.need).toMatchObject({
      kind: 'quotes',
      key: { rows: [{ venue: 'a', ticker: '1' }, { venue: 'a', ticker: '2' }, { venue: 'a', ticker: '3' }] },
    });
    bus.dispose();
  });

  test('卸载一个组件不停止组；全部卸载后才走宽限', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport, graceMs: 10, debounceMs: 0 });
    installNeedBus(bus);
    act(() => {
      root.render(createElement('div', null,
        createElement(Price, { target: target('a', '1') }),
        createElement(Price, { target: target('a', '1') }),
      ));
    });
    act(() => { vi.advanceTimersByTime(5); });

    act(() => {
      root.render(createElement('div', null, createElement(Price, { target: target('a', '1') })));
    });
    act(() => { vi.advanceTimersByTime(20); });
    expect(calls[0]!.stopped).toBe(false);

    act(() => { root.render(createElement('div', null)); });
    act(() => { vi.advanceTimersByTime(20); });
    expect(calls[0]!.stopped).toBe(true);
    bus.dispose();
  });

  test('useDataJournal 逐帧交付 session-view 的 patch', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport, graceMs: 0, debounceMs: 0 });
    installNeedBus(bus);
    act(() => { root.render(createElement(Journal, { sessionId: 'es1' })); });
    act(() => { vi.advanceTimersByTime(5); });
    expect(calls[0]!.need.kind).toBe('dataset');
    act(() => {
      calls[0]!.handlers.onFrame({ seq: 1, type: 'view/replace' });
      calls[0]!.handlers.onFrame({ seq: 2, type: 'view/patch' });
    });
    expect(container.textContent).toBe('ready:1,2');
    bus.dispose();
  });

  test('need 为 undefined 时不订阅', () => {
    const { transport, calls } = fakeTransport();
    const bus = createNeedBus({ transport: () => transport });
    installNeedBus(bus);
    function Nothing(): ReturnType<typeof createElement> {
      const state = useDataNeed(undefined);
      return createElement('span', null, state.status);
    }
    act(() => { root.render(createElement(Nothing)); });
    act(() => { vi.advanceTimersByTime(10); });
    expect(calls).toHaveLength(0);
    bus.dispose();
  });
});
