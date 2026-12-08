// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `watchlist.json` 的本地存储:原子写、原子备份、revision CAS、损坏不覆盖。
 *
 * ## 四条与 `chart.json` 共享的纪律(以及一条更严的)
 *
 * 1. 写入是 `tmp → fsync → rename`;直接写目标文件会在中途失败时留下半份 JSON。
 * 2. 备份也是 `tmp → fsync → rename`;原地 `copyFile` 会在写到一半时连上一份好
 *    备份也毁掉。
 * 3. 提交前重读目标文件(revision CAS),否则「另一个窗口/进程刚写过」会被静默覆盖。
 * 4. 坏文件永不覆盖。
 *
 * 更严的一条:**一旦主文件损坏/不可读,本 store 在本次进程里拒绝任何提交**,
 * 哪怕 `.bak` 还能读。`chart.json` 允许在坏文件上继续提交(先把坏字节备份进
 * `.bak`);自选不行 —— 用户的自选是可以从 `.bak` 恢复的**唯一**副本,而一次
 * 「反正是从备份读出来的」提交会把这个恢复机会用掉。恢复入口是用户修好/删掉文件,
 * 然后再点重试。
 *
 * @module dsh-invest/host/watchlist/store
 */

import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { WatchlistDocument } from '../../shared/watchlist.ts';
import { WATCHLIST_LIMITS, WATCHLIST_SCHEMA_VERSION } from '../../shared/watchlist.ts';
import {
  createEmptyWatchlist,
  parseWatchlist,
  type WatchlistParseResult,
} from './shape.ts';

/** 读盘结论。 */
export type WatchlistLoad =
  | {
      readonly status: 'ok';
      readonly doc: WatchlistDocument;
      readonly source: 'file' | 'backup' | 'default';
    }
  | {
      readonly status: 'invalid' | 'unreadable' | 'not-implemented' | 'too-large';
      readonly message: string;
    };

/** 提交结论。 */
export type StoreCommit =
  | { readonly ok: true; readonly doc: WatchlistDocument }
    | {
        readonly ok: false;
        readonly code: 'stale-revision' | 'invalid' | 'too-large' | 'io-error' | 'unavailable';
        readonly message: string;
        readonly revision?: number;
      };

/** 存储面。 */
export interface WatchlistStore {
  /** 读文档;首次读会建一份空文档并落盘。 */
  load(): Promise<WatchlistLoad>;
  /**
   * 在 revision 锁下改文档。
   * @param mutator - 纯函数:拿到当前文档,返回下一份内容(不应自己改 revision)。
   * @param baseRevision - 调用方读到的 revision。
   */
  commit(
    mutator: (doc: WatchlistDocument) => WatchlistDocument,
    baseRevision: number,
  ): Promise<StoreCommit>;
}

/** 构造参数。 */
export interface WatchlistStoreOptions {
  /** `watchlist.json` 的完整路径;备份默认是同目录的 `${file}.bak`。 */
  readonly file: string;
  /** 覆盖备份路径(测试用)。 */
  readonly backup?: string;
  /** 时钟(测试注入)。 */
  readonly now?: () => number;
  /** 文件字节上限(默认 8 MB)。 */
  readonly limitBytes?: number;
}

/** 读文件:把「不存在」与「读不出来」分开。 */
type ReadAttempt =
  | { readonly status: 'ok'; readonly bytes: Uint8Array }
  | { readonly status: 'missing' }
  | { readonly status: 'unreadable' };

/** 一个候选文件(主文件/备份)的结论。 */
type Candidate =
  | { readonly status: 'doc'; readonly doc: WatchlistDocument }
  | { readonly status: 'not-implemented'; readonly message: string }
  | { readonly status: 'absent' };

/** 提交前的磁盘复核。 */
type DiskCheck =
  | { readonly status: 'ok' }
  | { readonly status: 'unavailable'; readonly message: string }
  | { readonly status: 'stale'; readonly revision: number };

/** 同进程内临时文件序号(跨进程由 pid + UUID 分开)。 */
let tempSequence = 0;

/** 取 `errno` 码。 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** 读文件。 */
async function readAttempt(path: string): Promise<ReadAttempt> {
  try {
    return { status: 'ok', bytes: await readFile(path) };
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? { status: 'missing' } : { status: 'unreadable' };
  }
}

/** 解析 JSON;语法失败返回 undefined 的哨兵。 */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** 把解析结论折成候选文件结论。 */
function candidateOf(parse: WatchlistParseResult): Candidate {
  if (parse.ok) return { status: 'doc', doc: parse.doc };
  if (parse.code === 'not-implemented') return { status: 'not-implemented', message: parse.message };
  return { status: 'absent' };
}

/** 同目录临时名(rename 必须同文件系统)。 */
function tempPathFor(target: string): string {
  tempSequence += 1;
  return join(
    dirname(target),
    `.${basename(target)}.${process.pid}.${tempSequence}.${randomUUID()}.tmp`,
  );
}

/** 把内容写进临时文件并 fsync —— 数据真的落盘之后才允许 rename。 */
async function writeTemp(path: string, data: string | Uint8Array): Promise<void> {
  const handle = await open(path, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** 尽力同步目录项(有的平台拒绝同步目录,那种失败不改变已完成的 rename)。 */
async function syncDirectory(directory: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(directory, 'r');
    await handle.sync();
  } catch {
    /* 见文档 */
  } finally {
    await handle?.close();
  }
}

/**
 * 把当前主文件**原子地**拷成备份;主文件不存在不是错误。
 *
 * 读的时候不带编码:主文件可能是坏字节,按文本读再写回会做一次有损转码,
 * 于是「给现场做备份」变成「给现场做一次改写」。
 */
async function backupTarget(target: string, backup: string): Promise<void> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(target);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return;
    throw error;
  }
  const temp = `${backup}.tmp`;
  try {
    await writeTemp(temp, bytes);
    await rename(temp, backup);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** 原子替换:写临时文件 → fsync → 原子备份 → rename → 同步目录。 */
async function writeAtomic(
  target: string,
  backup: string,
  doc: WatchlistDocument,
): Promise<void> {
  const temp = tempPathFor(target);
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  try {
    await writeTemp(temp, text);
    await backupTarget(target, backup);
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  await syncDirectory(dirname(target));
}

/** 字节数(不依赖 Buffer 的类型声明)。 */
function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/**
 * 造一个自选文件存储。
 * @param options - 文件路径、备份路径、时钟与上限。
 * @returns 存储。
 */
export function createWatchlistStore(options: WatchlistStoreOptions): WatchlistStore {
  const { file } = options;
  const backup = options.backup ?? `${file}.bak`;
  const now = options.now ?? (() => Date.now());
  const limitBytes = options.limitBytes ?? WATCHLIST_LIMITS.bytes;

  let memory: WatchlistDocument | undefined;
  /** 主文件不可用(损坏/不可读/版本新/读自备份)时置上;只有 file/default 能解开。 */
  let degraded: { code: 'invalid' | 'unreadable' | 'not-implemented' | 'too-large'; message: string } | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  /** 收进内存,只在来源可信时清掉降级标记。 */
  const adopt = (doc: WatchlistDocument, source: 'file' | 'backup' | 'default'): void => {
    memory = doc;
    degraded = source === 'file' || source === 'default'
      ? undefined
      : { code: 'invalid', message: '主文件不可用,当前内容来自 .bak;修好或删除主文件后重试。' };
  };

  /** 读一个候选文件。 */
  const readCandidate = async (path: string): Promise<Candidate> => {
    const attempt = await readAttempt(path);
    if (attempt.status !== 'ok') return { status: 'absent' };
    if (attempt.bytes.byteLength > limitBytes) {
      return { status: 'absent' };
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(attempt.bytes);
      return candidateOf(parseWatchlist(parseJson(text)));
    } catch {
      return { status: 'absent' };
    }
  };

  /** 读盘并更新内存。只在队列内调用。 */
  const loadInternal = async (): Promise<WatchlistLoad> => {
    try {
      await mkdir(dirname(file), { recursive: true });
    } catch (error) {
      degraded = { code: 'unreadable', message: `建目录失败:${String(error)}` };
      return { status: 'unreadable', message: degraded.message };
    }
    const attempt = await readAttempt(file);
    if (attempt.status === 'unreadable') {
      degraded = { code: 'unreadable', message: `读不出 ${file}(权限或路径问题)` };
      return { status: 'unreadable', message: degraded.message };
    }
    if (attempt.status === 'ok') {
      if (attempt.bytes.byteLength > limitBytes) {
        degraded = { code: 'too-large', message: `文件超过 ${limitBytes} 字节上限` };
        return { status: 'too-large', message: degraded.message };
      }
      let text: string;
      try {
        // fatal:非法 UTF-8 是「读不出来」,不是「内容不认识」。
        text = new TextDecoder('utf-8', { fatal: true }).decode(attempt.bytes);
      } catch {
        degraded = { code: 'unreadable', message: '文件不是合法 UTF-8' };
        return { status: 'unreadable', message: degraded.message };
      }
      const parsed = parseWatchlist(parseJson(text));
      if (parsed.ok) {
        adopt(parsed.doc, 'file');
        return { status: 'ok', doc: parsed.doc, source: 'file' };
      }
      if (parsed.code === 'not-implemented') {
        degraded = { code: 'not-implemented', message: parsed.message };
        return { status: 'not-implemented', message: parsed.message };
      }
      // 损坏:先看备份;读得出就拿出来,但**保持 degraded**。
      const restored = await readCandidate(backup);
      if (restored.status === 'doc') {
        adopt(restored.doc, 'backup');
        return { status: 'ok', doc: restored.doc, source: 'backup' };
      }
      if (restored.status === 'not-implemented') {
        degraded = { code: 'not-implemented', message: restored.message };
        return { status: 'not-implemented', message: restored.message };
      }
      degraded = { code: 'invalid', message: `${parsed.message}(主文件没有被修改)` };
      return { status: 'invalid', message: degraded.message };
    }
    // 主文件不存在:备份是最后一份完整副本,先看它(否则下一次提交就把备份盖了)。
    const restored = await readCandidate(backup);
    if (restored.status === 'doc') {
      adopt(restored.doc, 'backup');
      return { status: 'ok', doc: restored.doc, source: 'backup' };
    }
    if (restored.status === 'not-implemented') {
      degraded = { code: 'not-implemented', message: restored.message };
      return { status: 'not-implemented', message: restored.message };
    }
    const fresh = createEmptyWatchlist(now());
    try {
      await writeAtomic(file, backup, fresh);
    } catch (error) {
      return { status: 'unreadable', message: `建 ${file} 失败:${String(error)}` };
    }
    adopt(fresh, 'default');
    return { status: 'ok', doc: fresh, source: 'default' };
  };

  /** 提交前核对磁盘上的 revision(外部进程可能改过)。 */
  const checkDisk = async (memoryRevision: number): Promise<DiskCheck> => {
    const attempt = await readAttempt(file);
    if (attempt.status === 'missing') return { status: 'ok' };
    if (attempt.status === 'unreadable') {
      return { status: 'unavailable', message: `读不出 ${file},不覆盖` };
    }
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(attempt.bytes);
    } catch {
      return { status: 'unavailable', message: '磁盘上的文件不是合法 UTF-8,不覆盖' };
    }
    const parsed = parseWatchlist(parseJson(text));
    if (!parsed.ok) {
      return { status: 'unavailable', message: `${parsed.message}(磁盘上的文件不合格,不覆盖)` };
    }
    if (parsed.doc.revision !== memoryRevision) {
      return { status: 'stale', revision: parsed.doc.revision };
    }
    return { status: 'ok' };
  };

  const current = async (): Promise<WatchlistLoad> => {
    if (memory !== undefined) {
      return { status: 'ok', doc: memory, source: degraded === undefined ? 'file' : 'backup' };
    }
    return loadInternal();
  };

  return {
    load() {
      return enqueue(loadInternal);
    },
    commit(mutator, baseRevision) {
      return enqueue(async () => {
        if (degraded !== undefined) {
          return { ok: false, code: 'unavailable', message: degraded.message } as const;
        }
        const loaded = await current();
        if (loaded.status !== 'ok') {
          return { ok: false, code: 'unavailable', message: loaded.message } as const;
        }
        const disk = await checkDisk(loaded.doc.revision);
        if (disk.status === 'unavailable') {
          degraded = { code: 'invalid', message: disk.message };
          return { ok: false, code: 'unavailable', message: disk.message } as const;
        }
        if (disk.status === 'stale') {
          return {
            ok: false,
            code: 'stale-revision',
            message: '自选已被其它窗口/进程修改,请重新读取后再试',
            revision: disk.revision,
          } as const;
        }
        if (baseRevision !== loaded.doc.revision) {
          return {
            ok: false,
            code: 'stale-revision',
            message: '自选已被其它窗口/进程修改,请重新读取后再试',
            revision: loaded.doc.revision,
          } as const;
        }
        let candidate: WatchlistDocument;
        try {
          candidate = mutator(loaded.doc);
        } catch (error) {
          return { ok: false, code: 'invalid', message: String(error) } as const;
        }
        const timestamp = now();
        const next: WatchlistDocument = {
          ...candidate,
          // 版本、revision、createdAt 只能由 store 决定。
          schemaVersion: WATCHLIST_SCHEMA_VERSION,
          revision: loaded.doc.revision + 1,
          createdAt: loaded.doc.createdAt,
          updatedAt: timestamp,
        };
        const parsed = parseWatchlist(next);
        if (!parsed.ok) {
          return { ok: false, code: 'invalid', message: parsed.message } as const;
        }
        const text = `${JSON.stringify(parsed.doc, null, 2)}\n`;
        if (byteLength(text) > limitBytes) {
          return {
            ok: false,
            code: 'too-large',
            message: `写入后超过 ${limitBytes} 字节上限(文件没有被修改)`,
          } as const;
        }
        try {
          await writeAtomic(file, backup, parsed.doc);
        } catch (error) {
          return { ok: false, code: 'io-error', message: `写入 ${file} 失败:${String(error)}` } as const;
        }
        adopt(parsed.doc, 'file');
        return { ok: true, doc: parsed.doc } as const;
      });
    },
  };
}
