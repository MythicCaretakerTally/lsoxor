import { expect, test } from 'vitest';
import type { PendingExecutorEvent } from 'dsh-invest-executor';
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import type { FeedBar } from '../../../src/host/feed/index.ts';
import type { LiveBarEvent, LiveBars, LiveSubscription } from '../../../src/host/feed/live.ts';
import {
  createPineSignalWatch,
  type PineRunResult,
  type PineSignalWatchDeps,
} from '../../../src/host/trading/executor-session-pine.ts';
import { flush } from './helpers/executor-session.ts';

const SCRIPT: ExecutorEvent = {
  v: 2, seq: 0, at: 0, type: 'script/written',
  data: {
    scriptId: 'btc', revision: 1, title: '突破', body: 'plot(close > 100 ? 1 : -1)',
    timeframe: '1m', plot: 'signal', digest: 'd1', chars: 30, origin: 'agent',
  },
};

function event(seq: number, type: string, data: unknown): ExecutorEvent {
  return { v: 2, seq, at: seq * 1_000, type, data } as ExecutorEvent;
}

function defined(seq = 1, triggerId = 'trg_1', scriptId = 'btc'): ExecutorEvent {
  return event(seq, 'trigger/defined', {
    triggerId,
    definition: {
      kind: 'market.pine',
      params: { scriptId, venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt', timeframe: '1m', plot: 'signal' },
    },
  });
}

function armed(seq = 2, triggerId = 'trg_1'): ExecutorEvent {
  return event(seq, 'trigger/armed', { triggerId });
}

function bar(time: number, close: number): FeedBar {
  return { time, open: close, high: close + 1, low: close - 1, close, volume: 1 };
}

interface Rig {
  readonly watch: ReturnType<typeof createPineSignalWatch>;
  readonly fires: Parameters<PineSignalWatchDeps['fire']>[1][];
  readonly journals: PendingExecutorEvent[];
  readonly subscriptions: {
    readonly query: unknown;
    readonly onBar: (event: LiveBarEvent) => void;
    stopped: boolean;
  }[];
  emit(event: ExecutorEvent): void;
  push(event: { bar: FeedBar; closed: boolean }): void;
}

function handleOf(events: ExecutorEvent[]): ExecutorSessionHandle {
  return {
    id: 'es_pine',
    header: {} as ExecutorSessionHandle['header'],
    lastSeq: events.length,
    state: 'running',
    async append() {},
    async flush() {},
    async close() {},
    async *events() {
      for (const entry of events) yield entry;
    },
  };
}

function rig(options: {
  events?: ExecutorEvent[];
  seed?: readonly FeedBar[];
  run?: (script: unknown, plot: string, bars: readonly { close: number }[]) => PineRunResult;
} = {}): Rig {
  const events = [...(options.events ?? [SCRIPT, defined(), armed()])];
  const listeners = new Set<(event: ExecutorEvent) => void>();
  const fires: Parameters<PineSignalWatchDeps['fire']>[1][] = [];
  const journals: PendingExecutorEvent[] = [];
  const subscriptions: Rig['subscriptions'] = [];
  const handle = handleOf(events);
  const watch = createPineSignalWatch({
    live: () => ({
      subscribe: (_query, onBar): LiveSubscription => {
        const record = { query: _query, onBar, stopped: false };
        subscriptions.push(record);
        return {
          query: _query,
          transport: () => 'polling',
          stop: () => { record.stopped = true; },
        };
      },
    }) as Pick<LiveBars, 'subscribe'>,
    readBars: async () => options.seed ?? [bar(60_000, 99), bar(120_000, 101)],
    runScript: async (script, plot, bars) => options.run === undefined
      ? { ok: true, values: bars.map((one) => one.close > 100 ? 1 : -1), plot }
      : options.run(script, plot, bars),
    fire: async (_id, input) => { fires.push(input); },
    journal: async (_id, entry) => { journals.push(entry); },
    watchAppend: (_id, listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    warn: () => {},
  });
  watch.attach(handle);
  return {
    watch,
    fires,
    journals,
    subscriptions,
    emit(entry) {
      events.push(entry);
      for (const listener of [...listeners]) listener(entry);
    },
    push(entry) {
      for (const subscription of subscriptions) subscription.onBar({ ...entry, transport: 'polling' });
    },
  };
}

async function waitFor(run: () => boolean): Promise<void> {
  for (let index = 0; index < 100; index += 1) {
    if (run()) return;
    await flush();
  }
  throw new Error('condition not reached');
}

test('seeds history, then fires only on a state transition', async () => {
  const h = rig({ seed: [bar(60_000, 99), bar(120_000, 101)] });
  await waitFor(() => h.subscriptions.length === 1);
  await flush();
  expect(h.subscriptions[0]?.query).toMatchObject({ timeframe: '1' });
  expect(h.fires).toHaveLength(0);

  // 120s 已经是多头；121s 仍是多头，不 fire。
  h.push({ bar: bar(180_000, 102), closed: true });
  await flush();
  expect(h.fires).toHaveLength(0);

  // 转为空头：fire 一次，证据带脚本与 bar。
  h.push({ bar: bar(240_000, 98), closed: true });
  await waitFor(() => h.fires.length === 1);
  expect(h.fires[0]).toMatchObject({
    triggerId: 'trg_1',
    occurrenceKey: '240000',
    evidence: {
      scriptId: 'btc', scriptRevision: 1, plot: 'signal', state: 'short', value: -1,
      close: 98, barTime: 240_000, timeframe: '1m', venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt',
    },
  });
  expect(h.journals.filter((entry) => entry.type === 'market/watch-opened')).toHaveLength(1);
});

test('without history the first live batch only seeds; no historical signal fires', async () => {
  const h = rig({ seed: [] });
  await waitFor(() => h.subscriptions.length === 1);
  h.push({ bar: bar(60_000, 99), closed: true });
  h.push({ bar: bar(120_000, 101), closed: true });
  await flush();
  expect(h.fires).toHaveLength(0);

  h.push({ bar: bar(180_000, 98), closed: true });
  await waitFor(() => h.fires.length === 1);
  expect(h.fires[0]?.evidence).toMatchObject({ state: 'short', barTime: 180_000 });
});

test('two triggers share one feed; disarm stops it', async () => {
  const h = rig({
    events: [
      SCRIPT,
      defined(1, 'trg_1'),
      armed(2, 'trg_1'),
      event(3, 'trigger/defined', {
        triggerId: 'trg_2',
        definition: {
          kind: 'market.pine',
          params: { scriptId: 'btc', venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt', timeframe: '1m', plot: 'signal' },
        },
      }),
      armed(4, 'trg_2'),
    ],
    seed: [bar(60_000, 101)],
  });
  await waitFor(() => h.subscriptions.length === 1);
  await flush();
  h.push({ bar: bar(120_000, 98), closed: true });
  await waitFor(() => h.fires.length === 2);
  expect(h.fires.map((fire) => fire.triggerId).sort()).toEqual(['trg_1', 'trg_2']);

  h.emit(event(5, 'trigger/disarmed', { triggerId: 'trg_1' }));
  h.emit(event(6, 'trigger/disarmed', { triggerId: 'trg_2' }));
  await waitFor(() => h.subscriptions[0]!.stopped);
  expect(h.journals.filter((entry) => entry.type === 'market/watch-closed')).toHaveLength(1);
});

test('engine failure journals once and does not fire', async () => {
  const h = rig({ run: () => ({ ok: false, code: 'engine-missing' }) });
  await waitFor(() => h.subscriptions.length === 1);
  await flush();
  h.push({ bar: bar(240_000, 98), closed: true });
  await waitFor(() => h.journals.some((entry) => entry.type === 'market/watch-degraded'));
  expect(h.fires).toHaveLength(0);
  expect(h.journals.find((entry) => entry.type === 'market/watch-degraded')?.data)
    .toMatchObject({ watchId: 'pine:trg_1', mode: 'push', reason: 'engine-missing' });
});
