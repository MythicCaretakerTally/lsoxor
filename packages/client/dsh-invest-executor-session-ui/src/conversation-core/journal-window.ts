/** Cursor-owning journal window independent of React and transport. */
import type { ActivityEventView, ExecutorChatBaseline, ExecutorHistoryPage, ExecutorHistoryRequest } from 'dsh-invest-executor-api';

export type JournalWindowStatus = 'idle' | 'loading' | 'error';

export interface JournalWindowSnapshot {
  readonly entries: readonly ActivityEventView[];
  readonly firstSeq: number;
  readonly lastSeq: number;
  readonly hasMore: boolean;
  readonly historyWasPartial: boolean;
  readonly baseline?: ExecutorChatBaseline;
  readonly status: JournalWindowStatus;
  readonly error?: string;
}

export interface JournalWindowInitial {
  readonly entries: readonly ActivityEventView[];
  readonly hasMore: boolean;
  readonly baseline?: ExecutorChatBaseline;
}

export interface JournalWindow {
  snapshot(): JournalWindowSnapshot;
  subscribe(listener: () => void): () => void;
  open(initial: JournalWindowInitial): void;
  append(entry: ActivityEventView): void;
  loadOlder(): Promise<void>;
  loadThrough(targetSeq: number): Promise<void>;
  retry(): Promise<void>;
  settled(): Promise<void>;
}

export interface JournalWindowOptions {
  readonly fetchPage: (request: ExecutorHistoryRequest) => Promise<ExecutorHistoryPage>;
  readonly initial?: JournalWindowInitial;
}

const PAGE_REQUEST = { minEvents: 50, minTurns: 2, maxEvents: 500 } as const;

function merge(left: readonly ActivityEventView[], right: readonly ActivityEventView[]): ActivityEventView[] {
  const bySeq = new Map<number, ActivityEventView>();
  for (const event of [...left, ...right]) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

function hasHole(entries: readonly ActivityEventView[]): boolean {
  return entries.some((entry, index) => index > 0 && entry.seq > (entries[index - 1]?.seq ?? entry.seq) + 1);
}

/**
 * Own one contiguous journal window. Opening/reconnect frames merge by cursor;
 * a hole starts a page repair while live entries wait in the queue.
 */
export function createJournalWindow(options: JournalWindowOptions): JournalWindow {
  const initial = options.initial ?? { entries: [], hasMore: false };
  let current: JournalWindowSnapshot = {
    entries: initial.entries,
    firstSeq: initial.entries[0]?.seq ?? 0,
    lastSeq: initial.entries.at(-1)?.seq ?? 0,
    hasMore: initial.hasMore,
    historyWasPartial: initial.hasMore || (initial.entries[0]?.seq ?? 0) > 1,
    ...(initial.baseline === undefined ? {} : { baseline: initial.baseline }),
    status: 'idle',
  };
  let queued: ActivityEventView[] = [];
  let repair: Promise<void> | null = null;
  let loading: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  const notify = (): void => { for (const listener of [...listeners]) listener(); };
  const publish = (next: JournalWindowSnapshot): void => { current = next; notify(); };
  const fail = (error: unknown): void => {
    publish({ ...current, status: 'error', error: error instanceof Error ? error.message : String(error) });
  };
  const install = (entries: readonly ActivityEventView[], hasMore: boolean, status: JournalWindowStatus = 'idle', baseline?: ExecutorChatBaseline): void => {
    publish({
      entries,
      firstSeq: entries[0]?.seq ?? 0,
      lastSeq: entries.at(-1)?.seq ?? 0,
      hasMore,
      historyWasPartial: current.historyWasPartial || hasMore || (entries[0]?.seq ?? 0) > 1,
      ...((baseline ?? current.baseline) === undefined ? {} : { baseline: baseline ?? current.baseline }),
      status,
    });
  };

  const drainQueue = (): void => {
    if (queued.length === 0) return;
    const merged = merge(current.entries, queued);
    queued = [];
    if (hasHole(merged)) {
      const last = merged.at(-1)?.seq ?? 0;
      void repairTo(last);
      return;
    }
    install(merged, current.hasMore);
  };

  const repairTo = (cursor: number): Promise<void> => {
    if (repair !== null) return repair;
    repair = (async () => {
      let target = cursor;
      try {
        for (let attempt = 0; attempt < 32; attempt += 1) {
          if (current.lastSeq >= target) break;
          const page = await options.fetchPage({
            beforeSeq: target + 1,
            throughSeq: target,
            ...PAGE_REQUEST,
          });
          if (page.activity.length === 0) throw new Error('journal repair made no progress');
          const merged = merge(current.entries, page.activity);
          if (hasHole(merged)) {
            const first = page.activity[0]?.seq ?? target + 1;
            if (first > current.lastSeq + 1) {
              target = first - 1;
              continue;
            }
            throw new Error('journal repair page is discontinuous');
          }
          publish({
            entries: merged,
            firstSeq: merged[0]?.seq ?? 0,
            lastSeq: merged.at(-1)?.seq ?? 0,
            hasMore: page.hasMore || current.hasMore,
            historyWasPartial: true,
            ...(current.baseline === undefined ? {} : { baseline: current.baseline }),
            status: 'idle',
          });
          break;
        }
        if (current.lastSeq < target) throw new Error('journal repair did not reach its cursor');
        drainQueue();
      } catch (error) {
        fail(error);
      } finally {
        repair = null;
      }
    })();
    return repair;
  };

  return {
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    open(frame) {
      if (current.entries.length === 0) {
        install(frame.entries, frame.hasMore, 'idle', frame.baseline);
        return;
      }
      const first = frame.entries[0]?.seq ?? 0;
      const last = frame.entries.at(-1)?.seq ?? 0;
      if (frame.entries.length === 0) {
        publish({ ...current, hasMore: frame.hasMore });
        return;
      }
      if (last <= current.lastSeq) {
        publish({ ...current, hasMore: frame.hasMore || current.hasMore });
        return;
      }
      if (first > current.lastSeq + 1) {
        void repairTo(last);
        return;
      }
      const merged = merge(current.entries, frame.entries);
      if (hasHole(merged)) {
        void repairTo(last);
        return;
      }
      install(merged, frame.hasMore || current.hasMore, 'idle', frame.baseline);
    },
    append(entry) {
      if (entry.seq <= current.lastSeq) return;
      if (entry.seq !== current.lastSeq + 1) {
        queued.push(entry);
        void repairTo(entry.seq);
        return;
      }
      install([...current.entries, entry], current.hasMore);
    },
    async loadOlder() {
      if (loading !== null) return loading;
      if (!current.hasMore) return;
      const before = current.firstSeq;
      if (before <= 1) return;
      loading = (async () => {
        publish({ ...current, status: 'loading' });
        try {
          const page = await options.fetchPage({ beforeSeq: before, throughSeq: before - 1, ...PAGE_REQUEST });
          const first = page.activity[0]?.seq;
          const last = page.activity.at(-1)?.seq;
          if (first === undefined || first >= before || last !== before - 1) {
            throw new Error('history page is discontinuous');
          }
          const merged = merge(current.entries, page.activity);
          install(merged, page.hasMore, 'idle', page.chatBaseline);
          drainQueue();
        } catch (error) {
          fail(error);
        } finally {
          loading = null;
        }
      })();
      return loading;
    },
    async loadThrough(targetSeq) {
      while (current.firstSeq > targetSeq && current.hasMore && current.status !== 'error') {
        const before = current.firstSeq;
        await this.loadOlder();
        if (current.firstSeq >= before) break;
      }
    },
    async retry() {
      if (current.status !== 'error') return;
      publish({ ...current, status: 'idle', error: undefined });
      await this.loadOlder();
    },
    async settled() {
      if (repair !== null) await repair;
      if (loading !== null) await loading;
      if (repair !== null || loading !== null) await this.settled();
    },
  };
}
