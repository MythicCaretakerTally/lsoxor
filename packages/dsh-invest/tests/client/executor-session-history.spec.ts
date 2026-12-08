// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ActivityEventView, ExecutorHistoryPage } from 'dsh-invest-executor-api';
import { createExecutorHistoryStore } from '../../src/client/executor-session-history.ts';

function activity(from: number, to: number): ActivityEventView[] {
  return Array.from({ length: to - from + 1 }, (_, i) => ({
    seq: from + i, time: from + i, type: 'clock/tick', data: {},
  }));
}

function snapshotOf(items: ActivityEventView[], history: { firstSeq: number; hasMore: boolean; totalEvents: number; loadedEvents: number }) {
  return { activity: items, status: 'idle' as const, ...history };
}

describe('executor history store', () => {
  it('loads one older page and preserves the loaded window across a live merge', async () => {
    const page: ExecutorHistoryPage = {
      activity: activity(50, 69), firstSeq: 50, hasMore: true, totalEvents: 120, loadedEvents: 20, asOfSeq: 120,
    };
    const store = createExecutorHistoryStore({
      fetchPage: async () => page,
      initial: snapshotOf(activity(70, 120), { firstSeq: 70, hasMore: true, totalEvents: 120, loadedEvents: 51 }),
    });
    await store.loadOlder({ deferConsumption: true });
    expect(store.snapshot().status).toBe('pendingConsumption');
    expect(store.consumeOlder()).toBe(true);
    expect(store.snapshot().activity[0]?.seq).toBe(50);
    store.mergeView({
      activity: activity(121, 121),
      history: { firstSeq: 50, hasMore: true, totalEvents: 121, loadedEvents: 71 },
      asOfSeq: 121,
    });
    expect(store.snapshot().activity.at(-1)?.seq).toBe(121);
    expect(store.snapshot().firstSeq).toBe(50);
    expect(store.snapshot().loadedEvents).toBe(72);
  });

  it('repairs a reconnect tail by fetching the missing page', async () => {
    const store = createExecutorHistoryStore({
      fetchPage: async () => ({ activity: activity(121, 160), firstSeq: 121, hasMore: true, totalEvents: 160, loadedEvents: 40, asOfSeq: 160 }),
      initial: snapshotOf(activity(70, 120), { firstSeq: 70, hasMore: true, totalEvents: 120, loadedEvents: 51 }),
    });
    store.mergeView({
      activity: activity(140, 160),
      history: { firstSeq: 140, hasMore: true, totalEvents: 160, loadedEvents: 21 },
      asOfSeq: 160,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.snapshot().firstSeq).toBe(70);
    expect(store.snapshot().activity.map((event) => event.seq)).toEqual(
      Array.from({ length: 91 }, (_, i) => i + 70),
    );
  });

  it('repairs a hole inside a merged tail instead of showing the hole', async () => {
    const store = createExecutorHistoryStore({
      fetchPage: async () => ({ activity: activity(121, 122), firstSeq: 121, hasMore: true, totalEvents: 122, loadedEvents: 2, asOfSeq: 122 }),
      initial: snapshotOf(activity(70, 120), { firstSeq: 70, hasMore: true, totalEvents: 120, loadedEvents: 51 }),
    });
    store.mergeView({
      activity: [...activity(70, 120), { seq: 122, time: 122, type: 'clock/tick', data: {} }],
      history: { firstSeq: 70, hasMore: false, totalEvents: 122, loadedEvents: 52 },
      asOfSeq: 122,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.snapshot().activity.at(-1)?.seq).toBe(122);
    expect(store.snapshot().activity[0]?.seq).toBe(70);
    expect(store.snapshot().activity.map((event) => event.seq)).toEqual(
      Array.from({ length: 53 }, (_, i) => i + 70),
    );
  });

  it('loads several older pages until the target seq is covered', async () => {
    const store = createExecutorHistoryStore({
      fetchPage: async ({ beforeSeq }) => {
        const end = beforeSeq - 1;
        const start = Math.max(1, end - 19);
        return { activity: activity(start, end), firstSeq: start, hasMore: start > 1, totalEvents: 120, loadedEvents: end - start + 1, asOfSeq: end };
      },
      initial: snapshotOf(activity(70, 120), { firstSeq: 70, hasMore: true, totalEvents: 120, loadedEvents: 51 }),
    });
    await store.loadThrough(20);
    expect(store.snapshot().firstSeq).toBe(10);
    expect(store.snapshot().activity[0]?.seq).toBe(10);
    expect(store.snapshot().status).toBe('idle');
  });

  it('treats a no-progress page as an error, not exhaustion', async () => {
    const store = createExecutorHistoryStore({
      fetchPage: async () => ({
        activity: [], firstSeq: 70, hasMore: true, totalEvents: 120, loadedEvents: 0, asOfSeq: 120,
      }),
      initial: snapshotOf(activity(70, 120), { firstSeq: 70, hasMore: true, totalEvents: 120, loadedEvents: 51 }),
    });
    await store.loadOlder();
    expect(store.snapshot().status).toBe('error');
    expect(store.snapshot().hasMore).toBe(true);
  });
});
