// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, unlink } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { PersistenceError } from 'dsh-invest-executor-session-persistence';

export interface SessionLock {
  readonly path: string;
  release(): Promise<void>;
}

interface LockRecord {
  token?: unknown;
  pid?: unknown;
  host?: unknown;
}

function duplicate(detail: string): PersistenceError {
  return new PersistenceError('duplicate', detail);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ESRCH' || code === 'EINVAL') return false;
    return true;
  }
}

async function readRecord(path: string): Promise<LockRecord | undefined> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw duplicate('cannot read session lock');
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed as LockRecord;
  } catch {
    throw duplicate('session lock is not valid JSON');
  }
}

/** 当前锁的持有者。 */
export interface SessionLockOwner {
  /** 持有者进程 id。 */
  readonly pid: number;
  /** 持有者主机名；与本机比较才能判断「能不能去请它释放」。 */
  readonly host: string;
}

/**
 * 读当前锁的持有者。
 *
 * 没有锁、文件读不成或字段不合法都返回 undefined —— 这个读侧只用于「能不能
 * 请对方释放」这一种判断，坏记录不该把它变成一次失败。
 * @param directory - 会话目录（锁文件在它下面）。
 * @returns 持有者；没有可信记录时 undefined。
 */
export async function readSessionLockOwner(directory: string): Promise<SessionLockOwner | undefined> {
  let record: LockRecord | undefined;
  try {
    record = await readRecord(join(directory, 'session.lock'));
  } catch {
    return undefined;
  }
  if (record === undefined) return undefined;
  const { pid, host } = record;
  if (typeof host !== 'string' || host === '') return undefined;
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return undefined;
  return { pid, host };
}

/**
 * 这个失败是不是「另一个进程正持有 session.lock」。
 *
 * 消息格式由本模块独占（见 {@link acquireSessionLock}），所以判据放在这里，
 * 调用方不必去认英文。
 * @param error - 捕获到的失败。
 * @returns 锁被别的进程持有。
 */
export function isSessionLockedByOther(error: unknown): boolean {
  return error instanceof PersistenceError
    && error.code === 'duplicate'
    && error.message.includes('session is locked by ');
}

/** 一个 session 目录的独占 lock；stale pid 只在本机回收。 */
export async function acquireSessionLock(directory: string): Promise<SessionLock> {
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'session.lock');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = randomUUID();
    let handle;
    try {
      handle = await open(path, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw duplicate('cannot create session lock');
      }
      const record = await readRecord(path);
      if (record === undefined) continue;
      const pid = record.pid;
      const host = record.host;
      if (host === hostname() && typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 && !isAlive(pid)) {
        try {
          await unlink(path);
        } catch (unlinkError) {
          if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw duplicate('cannot reclaim session lock');
        }
        continue;
      }
      throw duplicate(`session is locked by ${String(host)}:${String(pid)}`);
    }

    try {
      await handle.writeFile(`${JSON.stringify({ token, pid: process.pid, host: hostname(), createdAt: Date.now() })}\n`);
    } catch (error) {
      await handle.close().catch(() => undefined);
      await unlink(path).catch(() => undefined);
      throw duplicate('cannot write session lock');
    }
    await handle.close();
    let released = false;
    return {
      path,
      async release() {
        if (released) return;
        released = true;
        const record = await readRecord(path);
        if (record === undefined || record.token !== token) return;
        try {
          await unlink(path);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw duplicate('cannot release session lock');
        }
      },
    };
  }
  throw duplicate('session lock changed while acquiring');
}
