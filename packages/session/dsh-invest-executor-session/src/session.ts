import {
  assertExecutorEvent,
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import {
  PersistenceError,
  type ExecutorSessionPersistence,
  type ExecutorSessionWriter,
} from 'dsh-invest-executor-session-persistence';
import { SessionLifecycleError } from './errors.ts';
import { advanceExecutorSessionState, type ExecutorSessionState } from './state.ts';

export interface ExecutorSessionHandle {
  readonly id: string;
  readonly header: ExecutorSessionHeader;
  readonly lastSeq: number;
  readonly state: ExecutorSessionState;
  append(events: readonly ExecutorEvent[]): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
  events(options?: { fromSeq?: number; toSeq?: number; limit?: number }): AsyncIterable<ExecutorEvent>;
}

interface HandleState {
  readonly writer: ExecutorSessionWriter;
  readonly persistence: ExecutorSessionPersistence;
  lastSeq: number;
  state: ExecutorSessionState;
  closed: boolean;
}

function sequence(events: readonly ExecutorEvent[], lastSeq: number): void {
  if (events.length === 0) return;
  const first = events[0]!.seq;
  if (first !== lastSeq + 1) {
    throw new SessionLifecycleError('sequence', `expected seq ${String(lastSeq + 1)}, got ${String(first)}`);
  }
  for (let index = 1; index < events.length; index += 1) {
    const previous = events[index - 1]!;
    const current = events[index]!;
    if (current.seq !== previous.seq + 1) {
      throw new SessionLifecycleError('sequence', `expected seq ${String(previous.seq + 1)}, got ${String(current.seq)}`);
    }
  }
}

function isPlain(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function foreign(id: string): SessionLifecycleError {
  return new SessionLifecycleError('foreign-target', id);
}

/** 目标校验在信封之后：guard 已保证 target 形状，这里只判归属。 */
function validateTargets(header: ExecutorSessionHeader, event: ExecutorEvent): void {
  if (!isPlain(event.data)) return;
  const data = event.data;
  const target = data['target'];
  if (isPlain(target) && target['kind'] === 'executor') {
    const executorId = target['executorId'];
    const accountId = target['accountId'];
    if (typeof executorId !== 'string' || typeof accountId !== 'string') {
      throw new SessionLifecycleError(
        'invalid-target',
        `seq ${String(event.seq)} executor target needs executorId and accountId`,
      );
    }
    const matched = header.accounts.some((entry) =>
      entry.executorId === executorId && entry.accountId === accountId);
    if (!matched) throw foreign(`${executorId}/${accountId}`);
  }
  if (typeof data['executorId'] === 'string') {
    const entry = header.accounts.find((candidate) => candidate.executorId === data['executorId']);
    if (entry === undefined) throw foreign(data['executorId']);
    if (typeof data['accountId'] === 'string' && entry.accountId !== data['accountId']) {
      throw foreign(`${data['executorId']}/${data['accountId']}`);
    }
  } else if (typeof data['accountId'] === 'string') {
    const matches = header.accounts.filter((candidate) => candidate.accountId === data['accountId']);
    if (matches.length !== 1) throw foreign(data['accountId']);
  }
}

function makeHandle(state: HandleState): ExecutorSessionHandle {
  let queue: Promise<void> = Promise.resolve();
  let closing: Promise<void> | undefined;
  return {
    id: state.writer.sessionId,
    header: state.writer.header,
    get lastSeq() { return state.lastSeq; },
    get state() { return state.state; },
    async append(events) {
      if (state.closed) throw new SessionLifecycleError('closed', state.writer.sessionId);
      if (events.length === 0) return;
      const run = async (): Promise<void> => {
        if (state.closed) throw new SessionLifecycleError('closed', state.writer.sessionId);
        sequence(events, state.lastSeq);
        // 信封/payload 失败原样冒泡（SessionFormatError）；本包只把目标、状态与持久化错误翻成生命周期错误。
        for (const event of events) assertExecutorEvent(event);
        for (const event of events) validateTargets(state.writer.header, event);
        const nextState = advanceExecutorSessionState(state.state, events);
        try {
          await state.writer.append(events);
        } catch (error) {
          if (error instanceof PersistenceError && error.code === 'duplicate') {
            throw new SessionLifecycleError('sequence', error.message, { cause: error });
          }
          if (error instanceof PersistenceError && error.code === 'closed') {
            throw new SessionLifecycleError('closed', state.writer.sessionId, { cause: error });
          }
          throw error;
        }
        const last = events.at(-1);
        if (last !== undefined) state.lastSeq = last.seq;
        state.state = nextState;
      };
      const next = queue.then(run, run);
      queue = next.then(() => undefined, () => undefined);
      return next;
    },
    async flush() {
      if (state.closed) throw new SessionLifecycleError('closed', state.writer.sessionId);
      await state.writer.flush();
    },
    async close() {
      if (closing !== undefined) return closing;
      state.closed = true;
      closing = state.writer.close();
      await closing;
    },
    async *events(options = {}) {
      const all = await state.persistence.read(state.writer.sessionId, options);
      for (const event of all) yield structuredClone(event);
    },
  };
}

/** 创建并返回一个已绑定 writer 的 session handle。 */
export async function createExecutorSession(options: {
  header: ExecutorSessionHeader;
  persistence: ExecutorSessionPersistence;
}): Promise<ExecutorSessionHandle> {
  let header: ExecutorSessionHeader;
  try {
    header = parseExecutorSessionHeader(options.header);
  } catch (error) {
    throw new SessionLifecycleError('invalid-header', error instanceof Error ? error.message : String(error), { cause: error });
  }
  const writer = await options.persistence.create(header);
  return makeHandle({ writer, persistence: options.persistence, lastSeq: 0, state: 'created', closed: false });
}

/** 重新打开一个 session，并从日志恢复状态与 lastSeq。 */
export async function openExecutorSession(options: {
  sessionId: string;
  persistence: ExecutorSessionPersistence;
}): Promise<ExecutorSessionHandle> {
  const writer = await options.persistence.open(options.sessionId);
  try {
    const header = parseExecutorSessionHeader(writer.header);
    const stat = await options.persistence.stat(options.sessionId);
    return makeHandle({
      writer: { ...writer, header },
      persistence: options.persistence,
      lastSeq: stat.lastSeq,
      state: stat.state,
      closed: false,
    });
  } catch (error) {
    await writer.close().catch(() => undefined);
    if (error instanceof SessionLifecycleError) throw error;
    throw new SessionLifecycleError('invalid-header', error instanceof Error ? error.message : String(error), { cause: error });
  }
}
