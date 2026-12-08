// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import {
  executorSessionStateOf,
  type ExecutorEvent,
  type ExecutorSessionHeader,
  type ExecutorSessionState,
} from 'dsh-invest-executor-session-format';
import {
  type ExecutorSessionCheckpoint,
  type ExecutorSessionPersistence,
  type ExecutorSessionReadOptions,
  type ExecutorSessionStat,
  type ExecutorSessionSummary,
  type ExecutorSessionWriter,
} from './contract.ts';
import { PersistenceError } from './errors.ts';

interface StoredSession {
  header: ExecutorSessionHeader;
  events: ExecutorEvent[];
  state: ExecutorSessionState;
  agents: string[];
  title?: string;
  updatedAt?: number;
  writerOpen: boolean;
}

function applyMeta(
  stored: StoredSession,
  event: ExecutorEvent,
): void {
  stored.updatedAt = event.at;
  if (event.type === 'title/title') {
    const data = event.data;
    if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
      const title = (data as Record<string, unknown>)['title'];
      if (typeof title === 'string' && title !== '') stored.title = title;
    }
    return;
  }
  if (event.type !== 'link/agent-opened' && event.type !== 'link/agent-closed') return;
  const data = event.data;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return;
  const agent = (data as Record<string, unknown>)['agentSessionId'];
  if (typeof agent !== 'string' || agent === '') return;
  const index = stored.agents.indexOf(agent);
  if (event.type === 'link/agent-opened') {
    if (index < 0) stored.agents.push(agent);
  } else if (index >= 0) {
    stored.agents.splice(index, 1);
  }
}

function rangeOf(events: readonly ExecutorEvent[], options: ExecutorSessionReadOptions): ExecutorEvent[] {
  const from = options.fromSeq ?? 1;
  const to = options.toSeq ?? Number.POSITIVE_INFINITY;
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const selected: ExecutorEvent[] = [];
  for (const event of events) {
    if (event.seq < from || event.seq > to) continue;
    selected.push(structuredClone(event));
    if (selected.length >= limit) break;
  }
  return selected;
}

/** 纯内存 backend；用于契约测试与无 I/O 的宿主。 */
export function createMemoryExecutorSessionPersistence(): ExecutorSessionPersistence {
  const sessions = new Map<string, StoredSession>();
  const checkpoints = new Map<string, ExecutorSessionCheckpoint[]>();

  function get(id: string): StoredSession {
    const stored = sessions.get(id);
    if (stored === undefined) throw new PersistenceError('not-found', id);
    return stored;
  }

  function makeWriter(id: string, stored: StoredSession): ExecutorSessionWriter {
    let closed = false;
    return {
      sessionId: id,
      header: stored.header,
      async append(events) {
        if (closed) throw new PersistenceError('closed', id);
        if (events.length === 0) return;
        const last = stored.events.at(-1)?.seq ?? 0;
        for (let index = 0; index < events.length; index += 1) {
          const event = events[index];
          if (event === undefined) throw new PersistenceError('duplicate', `missing event at ${String(index)}`);
          if (event.seq !== last + index + 1) {
            throw new PersistenceError('duplicate', `expected seq ${String(last + index + 1)} at index ${String(index)}`);
          }
        }
        for (const event of events) {
          stored.events.push(structuredClone(event));
          stored.state = executorSessionStateOf(event.type) ?? stored.state;
          applyMeta(stored, event);
        }
      },
      async flush() {
        if (closed) throw new PersistenceError('closed', id);
      },
      async close() {
        if (closed) return;
        closed = true;
        stored.writerOpen = false;
      },
    };
  }

  return {
    async create(header) {
      if (sessions.has(header.sessionId)) {
        throw new PersistenceError('duplicate', header.sessionId);
      }
      const stored: StoredSession = {
        header: structuredClone(header),
        events: [],
        state: 'created',
        agents: [...header.agents],
        writerOpen: true,
      };
      sessions.set(header.sessionId, stored);
      return makeWriter(header.sessionId, stored);
    },
    async open(id) {
      const stored = get(id);
      if (stored.writerOpen) throw new PersistenceError('duplicate', id);
      stored.writerOpen = true;
      return makeWriter(id, stored);
    },
    async list() {
      return [...sessions.entries()]
        .map(([sessionId, stored]): ExecutorSessionSummary => ({
          sessionId,
          createdAt: stored.header.createdAt,
          lastSeq: stored.events.at(-1)?.seq ?? 0,
          state: stored.state,
          agents: [...stored.agents],
          ...(stored.updatedAt === undefined ? {} : { updatedAt: stored.updatedAt }),
          ...(stored.title === undefined ? {} : { title: stored.title }),
        }))
        .sort((left, right) => left.createdAt - right.createdAt || left.sessionId.localeCompare(right.sessionId));
    },
    async read(id, options = {}) {
      return rangeOf(get(id).events, options);
    },
    async readHeader(id) {
      return structuredClone(get(id).header);
    },
    async stat(id): Promise<ExecutorSessionStat> {
      const stored = get(id);
      return {
        lastSeq: stored.events.at(-1)?.seq ?? 0,
        state: stored.state,
        agents: [...stored.agents],
        ...(stored.updatedAt === undefined ? {} : { updatedAt: stored.updatedAt }),
        ...(stored.title === undefined ? {} : { title: stored.title }),
      };
    },
    async readCheckpoint(id) {
      const rows = checkpoints.get(id) ?? [];
      const latest = rows.at(-1);
      return latest === undefined ? undefined : structuredClone(latest);
    },
    async readCheckpointAt(id, asOfSeq) {
      const rows = checkpoints.get(id) ?? [];
      const hit = [...rows].reverse().find((row) => row.asOfSeq <= asOfSeq);
      return hit === undefined ? undefined : structuredClone(hit);
    },
    async writeCheckpoint(checkpoint) {
      const rows = (checkpoints.get(checkpoint.sessionId) ?? []).filter((row) => row.asOfSeq !== checkpoint.asOfSeq);
      rows.push(structuredClone(checkpoint));
      rows.sort((left, right) => left.asOfSeq - right.asOfSeq);
      checkpoints.set(checkpoint.sessionId, rows);
    },
  };
}
