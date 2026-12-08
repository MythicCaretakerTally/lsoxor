// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ActivityEventView, ExecutorHistoryPage } from 'dsh-invest-executor-api';
import { createJournalWindow } from '../src/conversation-core/journal-window.ts';

const event = (seq: number): ActivityEventView => ({ seq, time: seq, type: 'scheduler/tick', data: {} });
const page = (from: number, to: number, hasMore = true): ExecutorHistoryPage => ({
  activity: Array.from({ length: to - from + 1 }, (_, i) => event(from + i)),
  firstSeq: from, hasMore, totalEvents: 200, loadedEvents: to - from + 1, asOfSeq: to,
});

describe('executor journal window', () => {
  it('appends contiguous entries and repairs a live gap before draining the queue', async () => {
    const calls: number[] = [];
    const window = createJournalWindow({
      initial: { entries: Array.from({ length: 51 }, (_, i) => event(i + 70)), hasMore: true },
      fetchPage: async ({ throughSeq }) => {
        calls.push(throughSeq ?? 0);
        return page(121, 124);
      },
    });
    window.append(event(123));
    window.append(event(124));
    await window.settled();
    expect(window.snapshot().entries.map((entry) => entry.seq)).toEqual(Array.from({ length: 55 }, (_, i) => i + 70));
    expect(calls).toEqual([123]);
  });

  it('deduplicates an overlapping opened page after a reconnect', async () => {
    const window = createJournalWindow({ initial: { entries: [event(1), event(2)], hasMore: false }, fetchPage: async () => page(1, 0, false) });
    window.open({ entries: [event(2), event(3), event(4)], hasMore: false });
    expect(window.snapshot().entries.map((entry) => entry.seq)).toEqual([1, 2, 3, 4]);
    window.append(event(4));
    expect(window.snapshot().entries).toHaveLength(4);
  });

  it('loads older pages with an exact continuous tail', async () => {
    const window = createJournalWindow({
      initial: { entries: [event(70), event(71), event(72)], hasMore: true },
      fetchPage: async ({ beforeSeq }) => {
        expect(beforeSeq).toBe(70);
        return page(20, 69, true);
      },
    });
    await window.loadOlder();
    expect(window.snapshot().firstSeq).toBe(20);
    expect(window.snapshot().lastSeq).toBe(72);
    expect(window.snapshot().hasMore).toBe(true);
  });

  it('rejects discontinuous older pages and exposes retryable error', async () => {
    const window = createJournalWindow({
      initial: { entries: [event(70), event(71)], hasMore: true },
      fetchPage: async () => page(60, 68),
    });
    await window.loadOlder();
    expect(window.snapshot().status).toBe('error');
    expect(window.snapshot().entries).toHaveLength(2);
  });
});
