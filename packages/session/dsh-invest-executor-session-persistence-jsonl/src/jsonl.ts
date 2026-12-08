// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { open, readFile, readdir, rename, stat, truncate, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  executorSessionStateOf,
  parseExecutorEvent,
  parseExecutorSessionHeader,
  type ExecutorEvent,
  type ExecutorSessionHeader,
  type ExecutorSessionState,
} from 'dsh-invest-executor-session-format';
import {
  PersistenceError,
  type ExecutorSessionCheckpoint,
  type ExecutorSessionPersistence,
  type ExecutorSessionReadOptions,
  type ExecutorSessionStat,
  type ExecutorSessionSummary,
  type ExecutorSessionWriter,
} from 'dsh-invest-executor-session-persistence';
import { acquireSessionLock, type SessionLock } from './lock.ts';
import { sessionDirectory, sessionFile, SessionPathError } from './paths.ts';
import type { ExecutorSessionWarning, WarningSink } from './types.ts';

export interface JsonlExecutorSessionPersistenceOptions {
  root: string;
  onWarning?: WarningSink;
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

function stateOf(events: readonly ExecutorEvent[]): ExecutorSessionState {
  let state: ExecutorSessionState = 'created';
  for (const event of events) state = executorSessionStateOf(event.type) ?? state;
  return state;
}

function metaOf(
  events: readonly ExecutorEvent[],
  initialAgents: readonly string[],
): { agents: string[]; updatedAt?: number; title?: string } {
  const agents = [...initialAgents];
  let title: string | undefined;
  let updatedAt: number | undefined;
  for (const event of events) {
    updatedAt = event.at;
    const data = event.data;
    if (event.type === 'title/title' && data !== null && typeof data === 'object' && !Array.isArray(data)) {
      const value = (data as Record<string, unknown>)['title'];
      if (typeof value === 'string' && value !== '') title = value;
      continue;
    }
    if (event.type !== 'link/agent-opened' && event.type !== 'link/agent-closed') continue;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
    const agent = (data as Record<string, unknown>)['agentSessionId'];
    if (typeof agent !== 'string' || agent === '') continue;
    const index = agents.indexOf(agent);
    if (event.type === 'link/agent-opened') {
      if (index < 0) agents.push(agent);
    } else if (index >= 0) {
      agents.splice(index, 1);
    }
  }
  return {
    agents,
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(title === undefined ? {} : { title }),
  };
}

function checkpointFile(directory: string): string {
  return join(directory, 'checkpoint.json');
}

interface LoadedSession {
  readonly header: ExecutorSessionHeader;
  readonly events: readonly ExecutorEvent[];
  readonly validBytes: number;
  /** 尾部被截断过；open 时补一条 log/repaired 把修复本身也记进日志。 */
  readonly torn: boolean;
}

function io(detail: string, cause?: unknown): PersistenceError {
  return new PersistenceError('io', detail, cause === undefined ? undefined : { cause });
}

function asIo(error: unknown): PersistenceError {
  if (error instanceof SessionPathError) return io(error.message, error);
  if (error instanceof PersistenceError) return error;
  return io(error instanceof Error ? error.message : String(error), error);
}

function queueRunner(): <T>(work: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work);
    tail = next.then(() => undefined, () => undefined);
    return next;
  };
}

/**
 * 读一份 JSONL：header 必须是第一行，之后每行一条事件。
 *
 * 只容忍**最后一行**没有换行（进程在写一行的中途被杀）；中间坏行、空行、seq 断裂
 * 都拒绝打开。裁剪发生在 `open` 里抢到写锁之后，读路径只报告字节位置。
 */
async function readSession(
  file: string,
  options: { onWarning?: WarningSink } = {},
): Promise<LoadedSession> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new PersistenceError('not-found', file);
    throw io(`cannot read ${file}`, error);
  }
  if (text === '') throw io(`session file ${file} is empty`);
  const endsWithNewline = text.endsWith('\n');
  const rawLines = endsWithNewline ? text.slice(0, -1).split('\n') : text.split('\n');
  const headerLine = rawLines[0];
  if (headerLine === undefined || headerLine === '') throw io(`session file ${file} has no header`);

  let lines = rawLines.slice(1);
  let validBytes = Buffer.byteLength(text);
  if (!endsWithNewline) {
    if (rawLines.length === 1) throw io(`session file ${file} has a torn header`);
    lines = rawLines.slice(1, -1);
    validBytes = Buffer.byteLength(text.slice(0, text.lastIndexOf('\n') + 1));
    options.onWarning?.({ code: 'torn-tail', file });
  }

  let header: ExecutorSessionHeader;
  try {
    header = parseExecutorSessionHeader(JSON.parse(headerLine) as unknown);
  } catch (error) {
    throw io(`invalid header at ${file}`, error);
  }
  const events: ExecutorEvent[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === undefined || line === '') throw io(`empty event line at ${file}:${String(index + 2)}`);
    try {
      events.push(parseExecutorEvent(JSON.parse(line) as unknown));
    } catch (error) {
      throw io(`invalid event at ${file}:${String(index + 2)}`, error);
    }
  }
  for (let index = 0; index < events.length; index += 1) {
    if (events[index]!.seq !== index + 1) throw io(`invalid event sequence in ${file}`);
  }
  return { header, events, validBytes, torn: !endsWithNewline };
}

/** 只读扫描 root；未实体化的目录跳过，坏会话只报诊断。 */
async function listSummaries(
  directory: string,
  options: { onWarning?: WarningSink } = {},
): Promise<readonly ExecutorSessionSummary[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw io(`cannot read ${directory}`, error);
  }
  const summaries: ExecutorSessionSummary[] = [];
  const collect = async (session: string): Promise<void> => {
    try {
      const file = sessionFile(session);
      if (!(await stat(file).then(() => true, () => false))) return;
      const loaded = await readSession(file, options);
      summaries.push({
        sessionId: loaded.header.sessionId,
        createdAt: loaded.header.createdAt,
        lastSeq: loaded.events.at(-1)?.seq ?? 0,
        state: stateOf(loaded.events),
        ...metaOf(loaded.events, loaded.header.agents),
      });
    } catch (error) {
      options.onWarning?.({
        code: 'unreadable-session',
        file: session,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  };
  /*
   * 根目录自己也可能是一个会话目录：全局实盘会话是 `<root>/session.jsonl`，
   * 不走 `<root>/<id>/` 那一层。
   */
  await collect(directory);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    await collect(join(directory, entry.name));
  }
  return summaries.sort((left, right) => left.createdAt - right.createdAt || left.sessionId.localeCompare(right.sessionId));
}

/** JSONL backend：header 第一行，之后每行一条事件；单写者由目录锁保证。 */
export function createJsonlExecutorSessionPersistence(
  options: JsonlExecutorSessionPersistenceOptions,
): ExecutorSessionPersistence {
  const { root } = options;
  function directoryOf(sessionId: string): string {
    return sessionDirectory(root, sessionId);
  }

  async function readCheckpoints(sessionId: string): Promise<ExecutorSessionCheckpoint[]> {
    const directory = directoryOf(sessionId);
    let raw: string;
    try {
      raw = await readFile(checkpointFile(directory), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw asIo(error);
    }
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed as ExecutorSessionCheckpoint[];
    return [parsed as ExecutorSessionCheckpoint];
  }

  async function loadSession(sessionId: string): Promise<LoadedSession> {
    const directory = directoryOf(sessionId);
    return readSession(sessionFile(directory), options);
  }

  function makeWriter(
    header: ExecutorSessionHeader,
    directory: string,
    lastSeq: number,
    materialized: boolean,
    lock: SessionLock,
  ): ExecutorSessionWriter {
    let closed = false;
    let isMaterialized = materialized;
    let tail = lastSeq;
    const enqueue = queueRunner();
    const file = sessionFile(directory);

    async function writeHeaderOnly(): Promise<void> {
      const handle = await open(file, 'a');
      try {
        await handle.writeFile(`${JSON.stringify(header)}\n`);
        await handle.sync();
      } finally {
        await handle.close();
      }
    }

    return {
      sessionId: header.sessionId,
      header,
      async append(events) {
        if (closed) throw new PersistenceError('closed', header.sessionId);
        if (events.length === 0) return;
        return enqueue(async () => {
          if (closed) throw new PersistenceError('closed', header.sessionId);
          let expected = tail + 1;
          const parsed: ExecutorEvent[] = [];
          for (const event of events) {
            if (event.seq !== expected) {
              throw new PersistenceError('duplicate', `expected seq ${String(expected)}`);
            }
            expected += 1;
            parsed.push(parseExecutorEvent(event));
          }
          let sizeBefore = 0;
          try {
            sizeBefore = (await stat(file)).size;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw asIo(error);
          }
          let handle;
          try {
            handle = await open(file, 'a');
            if (sizeBefore === 0) await handle.writeFile(`${JSON.stringify(header)}\n`);
            for (const event of parsed) await handle.writeFile(`${JSON.stringify(event)}\n`);
            await handle.sync();
          } catch (error) {
            if (handle !== undefined) await handle.close().catch(() => undefined);
            if (sizeBefore === 0) await unlink(file).catch(() => undefined);
            else await truncate(file, sizeBefore).catch(() => undefined);
            throw asIo(error);
          }
          await handle.close();
          isMaterialized = true;
          tail = parsed.at(-1)!.seq;
        });
      },
      async flush() {
        if (closed) throw new PersistenceError('closed', header.sessionId);
        return enqueue(async () => {
          if (closed) throw new PersistenceError('closed', header.sessionId);
          try {
            if (isMaterialized) {
              const handle = await open(file, 'a');
              try {
                await handle.sync();
              } finally {
                await handle.close();
              }
              return;
            }
            await writeHeaderOnly();
            isMaterialized = true;
          } catch (error) {
            throw asIo(error);
          }
        });
      },
      async close() {
        if (closed) return;
        closed = true;
        try {
          await enqueue(async () => undefined);
        } finally {
          await lock.release().catch((error: unknown) => {
            throw io('cannot release session lock', error);
          });
        }
      },
    };
  }

  return {
    async create(header) {
      const parsed = parseExecutorSessionHeader(header);
      let directory: string;
      try {
        directory = directoryOf(parsed.sessionId);
      } catch (error) {
        throw asIo(error);
      }
      const exists = await stat(sessionFile(directory)).then(() => true, () => false);
      if (exists) throw new PersistenceError('duplicate', parsed.sessionId);
      let lock: SessionLock;
      try {
        lock = await acquireSessionLock(directory);
      } catch (error) {
        throw asIo(error);
      }
      return makeWriter(parsed, directory, 0, false, lock);
    },
    async open(sessionId) {
      let directory: string;
      let file: string;
      let loaded: LoadedSession;
      try {
        directory = directoryOf(sessionId);
        file = sessionFile(directory);
        loaded = await readSession(file, options);
      } catch (error) {
        throw asIo(error);
      }
      if (loaded.header.sessionId !== sessionId) {
        throw new PersistenceError('io', `session header does not match ${sessionId}`);
      }
      let lock: SessionLock;
      try {
        lock = await acquireSessionLock(directory);
      } catch (error) {
        throw asIo(error);
      }
      try {
        const size = (await stat(file)).size;
        if (loaded.validBytes < size) await truncate(file, loaded.validBytes);
      } catch (error) {
        await lock.release().catch(() => undefined);
        throw asIo(error);
      }
      const lastSeq = loaded.events.at(-1)?.seq ?? 0;
      const writer = makeWriter(loaded.header, directory, lastSeq, true, lock);
      if (loaded.torn && lastSeq > 0) {
        // 修复本身也是事实：不写的话，读侧只看到日志莫名少了一行。
        const repaired: ExecutorEvent = {
          v: 2, seq: lastSeq + 1, at: Date.now(), type: 'log/repaired',
          data: { truncatedToSeq: lastSeq },
        };
        try {
          await writer.append([repaired]);
        } catch (error) {
          await writer.close().catch(() => undefined);
          throw asIo(error);
        }
      }
      return writer;
    },
    async list() {
      try {
        return await listSummaries(root, {
          ...(options.onWarning === undefined ? {} : { onWarning: options.onWarning }),
        });
      } catch (error) {
        throw asIo(error);
      }
    },
    async read(sessionId, readOptions = {}) {
      try {
        return rangeOf((await loadSession(sessionId)).events, readOptions);
      } catch (error) {
        throw asIo(error);
      }
    },
    async stat(sessionId): Promise<ExecutorSessionStat> {
      try {
        const loaded = await loadSession(sessionId);
        return {
          lastSeq: loaded.events.at(-1)?.seq ?? 0,
          state: stateOf(loaded.events),
          ...metaOf(loaded.events, loaded.header.agents),
        };
      } catch (error) {
        throw asIo(error);
      }
    },
    async readCheckpoint(sessionId) {
      const rows = await readCheckpoints(sessionId);
      return rows.at(-1);
    },
    async readCheckpointAt(sessionId, asOfSeq) {
      const rows = await readCheckpoints(sessionId);
      for (let index = rows.length - 1; index >= 0; index -= 1) {
        const row = rows[index]!;
        if (row.asOfSeq <= asOfSeq) return row;
      }
      return undefined;
    },
    async writeCheckpoint(checkpoint) {
      let directory: string;
      try {
        directory = directoryOf(checkpoint.sessionId);
      } catch (error) {
        throw asIo(error);
      }
      const rows = (await readCheckpoints(checkpoint.sessionId))
        .filter((row) => row.asOfSeq !== checkpoint.asOfSeq);
      rows.push(checkpoint);
      rows.sort((left, right) => left.asOfSeq - right.asOfSeq);
      const file = checkpointFile(directory);
      try {
        await writeFile(`${file}.tmp`, JSON.stringify(rows), 'utf8');
        await rename(`${file}.tmp`, file);
      } catch (error) {
        await unlink(`${file}.tmp`).catch(() => undefined);
        throw asIo(error);
      }
    },
    async readHeader(sessionId) {
      try {
        return structuredClone((await loadSession(sessionId)).header);
      } catch (error) {
        // 契约里 readHeader 用 undefined 表示「没有这条」，read 才抛 not-found。
        if (error instanceof PersistenceError && error.code === 'not-found') return undefined;
        throw asIo(error);
      }
    },
  };
}
