// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Executor Session 目录的文件清单。
 *
 * 大小与 mtime 都走 `FileStore.stat()`：文件表同时要 Name / Size / Updated，
 * 而逐文件 `read()` 既拿不到 mtime，也会把大 journal 整个读进内存。stat 的
 * mtime 是真实值；宿主没有可报的 mtime 时才是 0（界面画 `—`），绝不拿
 * `Date.now()` 冒充「刚更新」。
 *
 * 列目录之后、stat 之前被删掉的文件直接丢掉:清单不能声称一个已经不存在的文件。
 * 其余 IO 错误照抛 —— 读不到不是「这个文件不存在」,把它藏起来会让界面撒谎。
 *
 * @module dsh-invest/host/trading/session-files
 */

import type { FileStore } from './file-store.ts';

/** Executor Session 目录里的一个文件。 */
export interface ExecutorSessionFile {
  readonly name: string;
  readonly size: number;
  /** 文件系统 mtime（epoch 毫秒）；0 表示「宿主读不到」。 */
  readonly updatedAt: number;
}

/** 读取入参。 */
export interface ExecutorSessionFilesInput {
  readonly store: FileStore;
  /** 相对 store 根目录的 Executor Session 目录。 */
  readonly dir: string;
}

/** Node 错误码;只有 IO 层会带 `code`。 */
function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * 读一个文件的元信息。
 * @param store - 文件端口。
 * @param rel - 相对 store 根目录的路径。
 * @returns 字节数与 mtime;文件在两次系统调用之间被删掉时 undefined。
 */
async function infoOf(store: FileStore, rel: string): Promise<{ size: number; mtimeMs: number } | undefined> {
  try {
    return await store.stat(rel);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * 列一个 Executor Session 目录。
 *
 * 名字按字典序排序(文件系统的目录顺序不保证稳定),这样同一份目录每次画出来
 * 的行序一致。
 * @param input - store 与 Executor Session 目录。
 * @returns 文件清单;目录为空时是空数组。
 */
export async function listExecutorSessionFiles(input: ExecutorSessionFilesInput): Promise<readonly ExecutorSessionFile[]> {
  const names = (await input.store.list(input.dir)).sort();
  const files: ExecutorSessionFile[] = [];
  for (const name of names) {
    const info = await infoOf(input.store, `${input.dir}/${name}`);
    if (info === undefined) continue;
    // 非有限/负数 mtime 没有可显示的时刻;0 让界面画 —,不画 1970。
    files.push({ name, size: info.size, updatedAt: Number.isFinite(info.mtimeMs) && info.mtimeMs > 0 ? info.mtimeMs : 0 });
  }
  return files;
}
