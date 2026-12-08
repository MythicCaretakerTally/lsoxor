// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 写锁：同一湖根只允许一个写者。
 *
 * 锁文件内容是 `{pid, at}`；`EEXIST` 时检查 pid 是否还活着（`kill(pid, 0)` 抛
 * `ESRCH` 即陈旧），陈旧锁删掉重试一次。抢不到返回 `undefined`，调用方进入只读模式。
 *
 * @module dsh-invest/host/lake/lock
 */

import { readFileSync } from 'node:fs';
import { open, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

/** 一把已持有的写锁。 */
export interface WriterLock {
  readonly pid: number;
  release(): Promise<void>;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** 本进程当前持有的锁路径：同 pid 但不在这个集合里的锁，是上一个进程的遗留。 */
const held = new Set<string>();

function lockPath(root: string): string {
  return join(root, '.writer.lock');
}

/**
 * 只读地看写锁是谁的,供 `/health` 回答 `writerPid`。
 *
 * 与 {@link acquireWriterLock} 不同,这里**不碰湖、也不清理陈旧锁**:它是给
 * 健康检查用的只读视图,建目录/开 sqlite/删锁都不该由一次 `GET /health` 触发。
 * 因此每一次读取都是 best-effort:文件不在、半截 JSON、pid 已死、或持有者就是
 * 本进程时都返回 `undefined` —— 「说不出是谁」比「报一个错的人」好。
 * @param root - 湖根。
 * @param self - 本进程 pid;锁文件属于自己时不算「别的写者」。
 * @returns 另一个活着的写者 pid;没有就 undefined。
 */
export function readWriterPid(root: string, self: number = process.pid): number | undefined {
  let raw: string;
  try {
    raw = readFileSync(lockPath(root), 'utf8');
  } catch {
    return undefined;
  }
  let pid: unknown;
  try {
    pid = (JSON.parse(raw) as { pid?: unknown }).pid;
  } catch {
    return undefined;
  }
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return undefined;
  if (pid === self) return undefined;
  return pidAlive(pid) ? pid : undefined;
}

/**
 * 抢写锁。
 * @returns 抢到返回句柄；已有活着的写者返回 `undefined`。
 */
export async function acquireWriterLock(root: string, now: () => number = Date.now): Promise<WriterLock | undefined> {
  const path = lockPath(root);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(path, 'wx');
      const pid = process.pid;
      held.add(path);
      await handle.writeFile(JSON.stringify({ pid, at: now() }), 'utf8');
      await handle.close();
      return {
        pid,
        async release(): Promise<void> {
          const raw = await readFile(path, 'utf8').catch(() => undefined);
          if (raw === undefined) return;
          try {
            if ((JSON.parse(raw) as { pid?: number }).pid !== pid) return;
          } catch {
            return;
          }
          await unlink(path).catch(() => undefined);
          held.delete(path);
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const raw = await readFile(path, 'utf8').catch(() => undefined);
      let holder: number | undefined;
      if (raw !== undefined) {
        try {
          holder = (JSON.parse(raw) as { pid?: number }).pid;
        } catch {
          holder = undefined;
        }
      }
      const sameProcessButNotHeld = holder === process.pid && !held.has(path);
      if (holder === undefined || !pidAlive(holder) || sameProcessButNotHeld) {
        await unlink(path).catch(() => undefined);
        continue;
      }
      return undefined;
    }
  }
  return undefined;
}
