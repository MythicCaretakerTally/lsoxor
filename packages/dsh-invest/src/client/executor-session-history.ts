// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Page-level window over the executor session's activity log.
 *
 * The log is authoritative on the host; this store only owns what the page
 * has loaded. It survives ChatView unmounts, keeps one prepared older page,
 * and merges live tail windows without dropping already-loaded older events.
 */
import type {
  ActivityEventView, ExecutorHistoryPage, ExecutorHistoryRequest, ExecutorSessionView,
} from 'dsh-invest-executor-api';

export type ExecutorHistoryStatus = 'idle' | 'loading' | 'pendingConsumption' | 'error';

export interface ExecutorHistorySnapshot {
  readonly activity: readonly ActivityEventView[];
  readonly firstSeq: number;
  readonly hasMore: boolean;
  readonly totalEvents: number;
  readonly loadedEvents: number;
  /** At least one incomplete window has been exposed; keep the start control visible. */
  readonly historyWasPartial?: boolean;
  readonly status: ExecutorHistoryStatus;
  readonly error?: string;
}

export interface ExecutorHistoryStore {
  snapshot(): ExecutorHistorySnapshot;
  subscribe(listener: () => void): () => void;
  resetFromView(view: ExecutorSessionView): void;
  mergeView(view: Pick<ExecutorSessionView, 'activity' | 'history' | 'asOfSeq'>): void;
  loadOlder(options?: { deferConsumption?: boolean }): Promise<void>;
  loadThrough(targetSeq: number): Promise<void>;
  consumeOlder(): boolean;
  retry(): Promise<void>;
}

export interface ExecutorHistoryStoreOptions {
  readonly fetchPage: (request: ExecutorHistoryRequest) => Promise<ExecutorHistoryPage>;
  readonly initial: Omit<ExecutorHistorySnapshot, 'status' | 'error'>;
}

const DEFAULT_WINDOW = { firstSeq: 0, hasMore: false, totalEvents: 0, loadedEvents: 0 } as const;

function mergeActivity(left: readonly ActivityEventView[], right: readonly ActivityEventView[]): ActivityEventView[] {
  const bySeq = new Map<number, ActivityEventView>();
  for (const event of [...left, ...right]) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

function contiguousTail(activity: readonly ActivityEventView[]): readonly ActivityEventView[] {
  let start = activity.length - 1;
  while (start > 0 && (activity[start]?.seq ?? 0) === (activity[start - 1]?.seq ?? 0) + 1) start -= 1;
  return activity.slice(Math.max(0, start));
}

function windowOf(view: Pick<ExecutorSessionView, 'activity' | 'history'>): Omit<ExecutorHistorySnapshot, 'status' | 'error'> {
  const history = view.history ?? DEFAULT_WINDOW;
  const activity = view.activity;
  return {
    activity,
    firstSeq: history.firstSeq || activity[0]?.seq || 0,
    hasMore: history.hasMore || (history.firstSeq || activity[0]?.seq || 0) > 1,
    totalEvents: Math.max(history.totalEvents, activity.at(-1)?.seq ?? 0),
    loadedEvents: activity.length,
    historyWasPartial: history.hasMore || (history.firstSeq || activity[0]?.seq || 0) > 1,
  };
}

/**
 * Create one session's history store.
 * @param options - page fetcher and the first snapshot.
 * @returns a subscribable store; mutations never run after reset/generation changes.
 */
export function createExecutorHistoryStore(options: ExecutorHistoryStoreOptions): ExecutorHistoryStore {
  let current: ExecutorHistorySnapshot = { ...options.initial, status: 'idle' };
  let pending: ExecutorHistoryPage | undefined;
  let generation = 0;
  let repairing = false;
  let queuedView: Pick<ExecutorSessionView, 'activity' | 'history' | 'asOfSeq'> | undefined;
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const publish = (next: ExecutorHistorySnapshot): void => {
    current = next;
    notify();
  };
  const fail = (error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    publish({ ...current, status: 'error', error: message });
  };
  const load = async (deferConsumption: boolean): Promise<void> => {
    if (current.status === 'loading' || current.status === 'pendingConsumption' || current.status === 'error' || !current.hasMore) return;
    const requestGeneration = generation;
    publish({ ...current, status: 'loading', error: undefined });
    try {
      const page = await options.fetchPage({
        beforeSeq: current.firstSeq,
        throughSeq: Math.max(0, current.firstSeq - 1),
        minEvents: 50,
        minTurns: 2,
        maxEvents: 500,
      });
      if (requestGeneration !== generation) return;
      const first = page.activity[0]?.seq;
      const tail = page.activity.at(-1)?.seq;
      if (first === undefined || first >= current.firstSeq || tail !== current.firstSeq - 1) {
        fail(new Error('history page is discontinuous'));
        return;
      }
      pending = page;
      publish({ ...current, status: 'pendingConsumption', error: undefined });
      if (!deferConsumption) consume();
    } catch (error) {
      if (requestGeneration === generation) fail(error);
    }
  };
  const consume = (): boolean => {
    if (current.status !== 'pendingConsumption' || pending === undefined) return false;
    const older = pending.activity.filter((event) => event.seq < current.firstSeq);
    if (older.length === 0) {
      pending = undefined;
      fail(new Error('history page made no progress'));
      return false;
    }
    const activity = [...older, ...current.activity];
    const firstSeq = activity[0]?.seq ?? current.firstSeq;
    const next: ExecutorHistorySnapshot = {
      ...current,
      activity,
      firstSeq,
      hasMore: pending.hasMore,
      totalEvents: Math.max(current.totalEvents, pending.totalEvents, activity.at(-1)?.seq ?? 0),
      loadedEvents: activity.length,
      historyWasPartial: current.historyWasPartial === true || pending.hasMore,
      status: 'idle',
      error: undefined,
    };
    pending = undefined;
    publish(next);
    return true;
  };

  const repairTail = async (view: Pick<ExecutorSessionView, 'activity' | 'history' | 'asOfSeq'>): Promise<void> => {
    const requestGeneration = generation;
    const currentLast = current.activity.at(-1)?.seq ?? 0;
    let through = view.activity.at(-1)?.seq ?? currentLast;
    let before = through + 1;
    const pages: ActivityEventView[] = [];
    try {
      for (let attempt = 0; attempt < 32; attempt += 1) {
        const page = await options.fetchPage({
          beforeSeq: before,
          throughSeq: through,
          minEvents: 50,
          minTurns: 2,
          maxEvents: 500,
        });
        if (requestGeneration !== generation) return;
        if (page.activity.length === 0) break;
        pages.push(...page.activity);
        const first = page.activity[0]?.seq ?? before;
        if (first <= currentLast + 1 || !page.hasMore) break;
        through = first - 1;
        before = first;
      }
      if (requestGeneration !== generation) return;
      const merged = mergeActivity(current.activity, [...pages, ...view.activity]);
      const gapped = merged.some((event, index) => index > 0 && event.seq > (merged[index - 1]?.seq ?? event.seq) + 1);
      if (gapped) {
        const tail = contiguousTail(merged);
        publish({
          activity: tail,
          firstSeq: tail[0]?.seq ?? 0,
          hasMore: true,
          totalEvents: Math.max(current.totalEvents, view.history?.totalEvents ?? 0, tail.at(-1)?.seq ?? 0),
          loadedEvents: tail.length,
          status: 'idle',
          historyWasPartial: true,
        });
        return;
      }
      const firstSeq = merged[0]?.seq ?? current.firstSeq;
      publish({
        activity: merged,
        firstSeq,
        hasMore: current.hasMore || view.history?.hasMore === true,
        totalEvents: Math.max(current.totalEvents, view.history?.totalEvents ?? 0, merged.at(-1)?.seq ?? 0),
        loadedEvents: merged.length,
        status: 'idle',
        historyWasPartial: true,
      });
    } catch (error) {
      if (requestGeneration === generation) {
        const merged = mergeActivity(current.activity, view.activity);
        const tail = contiguousTail(merged);
        publish({
          activity: tail,
          firstSeq: tail[0]?.seq ?? 0,
          hasMore: true,
          totalEvents: Math.max(current.totalEvents, view.history?.totalEvents ?? 0, tail.at(-1)?.seq ?? 0),
          loadedEvents: tail.length,
          status: 'idle',
          historyWasPartial: true,
        });
        if (!(error instanceof Error)) throw error;
      }
    } finally {
      if (requestGeneration === generation) {
        repairing = false;
        const queued = queuedView;
        queuedView = undefined;
        if (queued !== undefined) mergeViewInternal(queued);
      }
    }
  };
  const mergeViewInternal = (view: Pick<ExecutorSessionView, 'activity' | 'history' | 'asOfSeq'>): void => {
    const currentLast = current.activity.at(-1)?.seq ?? 0;
    const incomingFirst = view.activity[0]?.seq ?? 0;
    if (current.activity.length > 0 && incomingFirst > currentLast + 1) {
      if (repairing) { queuedView = view; return; }
      repairing = true;
      void repairTail(view);
      return;
    }
    const activity = mergeActivity(current.activity, view.activity);
    const gapped = activity.some((event, index) => index > 0 && event.seq > (activity[index - 1]?.seq ?? event.seq) + 1);
    if (gapped) {
      if (repairing) { queuedView = view; return; }
      repairing = true;
      void repairTail(view);
      return;
    }
    const firstSeq = current.firstSeq > 0
      ? Math.min(current.firstSeq, view.history?.firstSeq ?? current.firstSeq)
      : (view.history?.firstSeq ?? activity[0]?.seq ?? 0);
    const totalEvents = Math.max(current.totalEvents, view.history?.totalEvents ?? 0, activity.at(-1)?.seq ?? 0);
    publish({
      ...current,
      activity,
      firstSeq,
      hasMore: current.hasMore || view.history?.hasMore === true || firstSeq > 1,
      totalEvents,
      loadedEvents: activity.length,
      historyWasPartial: current.historyWasPartial === true || view.history?.hasMore === true,
    });
  };

  return {
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    resetFromView(view) {
      generation += 1;
      pending = undefined;
      repairing = false;
      queuedView = undefined;
      current = { ...windowOf(view), status: 'idle' };
      notify();
    },
    mergeView(view) { mergeViewInternal(view); },
    loadOlder: (options = {}) => load(options.deferConsumption === true),
    async loadThrough(targetSeq) {
      while (current.hasMore && current.firstSeq > targetSeq && current.status !== 'error') {
        if (current.status === 'loading') {
          await new Promise((resolve) => setTimeout(resolve, 16));
          continue;
        }
        const before = current.firstSeq;
        await load(false);
        if (current.firstSeq >= before) break;
      }
    },
    consumeOlder: consume,
    async retry() {
      if (current.status !== 'error') return;
      pending = undefined;
      publish({ ...current, status: 'idle', error: undefined });
      await load(false);
    },
  };
}
