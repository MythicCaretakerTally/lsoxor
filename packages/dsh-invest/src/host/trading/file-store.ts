// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易文件的唯一落盘面：append 在 resolve 前 fsync，replace 走 tmp → fsync → rename。
 *
 * 这一层只认相对路径，并把所有路径钉在 `root` 内。Executor Session 目录、journal 与快照都从
 * 这里过；没有第二套 `node:fs` 访问，也没有跨进程文件锁（日志的单写者由「一个
 * 工作区一个运行时」保证）。
 *
 * @module dsh-invest/host/trading/file-store
 */

import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** 交易文件端口。 */
export interface FileStore {
  /** 追加字节；resolve 前已 fsync。 */
  append(rel: string, data: string | Uint8Array): Promise<void>;
  /** 原子替换；tmp → fsync → rename。 */
  replace(rel: string, data: string | Uint8Array): Promise<void>;
  /** 读原始字节。 */
  read(rel: string): Promise<Uint8Array>;
  /** 按 UTF-8 读文本。 */
  readText(rel: string): Promise<string>;
  /**
   * 文件元信息：字节数与 mtime（epoch 毫秒）。
   *
   * 单列出来而不是让 `list` 顺手返回：目录里的文件可能在两次调用之间被删掉，
   * 调用方要能只丢掉那一个文件，而不是把整张清单判成失败。
   */
  stat(rel: string): Promise<{ size: number; mtimeMs: number }>;
  /** 列一层目录里的文件名。 */
  list(rel: string): Promise<string[]>;
  /** 列一层目录里的子目录名。 */
  dirs(rel: string): Promise<string[]>;
  /** 删除一个文件。 */
  remove(rel: string): Promise<void>;
  /** 递归删除一个目录（不存在也算成功）；只用于回滚半途失败的 Executor Session 目录。 */
  removeTree(rel: string): Promise<void>;
}

/** 构造参数。 */
export interface FileStoreOptions {
  /** 所有相对路径的根目录。 */
  readonly root: string;
}

/**
 * 把相对路径钉在根目录内。
 * @param root - 根目录（绝对路径）。
 * @param rel - 相对路径。
 * @returns 绝对路径。
 */
function resolveInside(root: string, rel: string): string {
  if (rel.trim() === '' || isAbsolute(rel)) {
    throw new Error('path escapes file store root');
  }
  const target = resolve(root, rel);
  const delta = relative(root, target);
  if (delta.startsWith('..') || isAbsolute(delta)) {
    throw new Error('path escapes file store root');
  }
  return target;
}

/** 同目录唯一临时文件；rename 必须同文件系统。 */
function tempFor(target: string): string {
  return join(dirname(target), `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`);
}

/** 写临时文件并 fsync。 */
async function writeTemp(path: string, data: string | Uint8Array): Promise<void> {
  const handle = await open(path, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * 造一个文件存储。
 * @param options - 根目录。
 * @returns 存储。
 */
export function createFileStore(options: FileStoreOptions): FileStore {
  const root = resolve(options.root);
  return {
    async append(rel, data) {
      const target = resolveInside(root, rel);
      await mkdir(dirname(target), { recursive: true });
      const handle = await open(target, 'a');
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
    },

    async replace(rel, data) {
      const target = resolveInside(root, rel);
      await mkdir(dirname(target), { recursive: true });
      const temp = tempFor(target);
      try {
        await writeTemp(temp, data);
        await rename(temp, target);
      } catch (error) {
        await rm(temp, { force: true });
        throw error;
      }
    },

    async read(rel) {
      return new Uint8Array(await readFile(resolveInside(root, rel)));
    },

    async readText(rel) {
      return readFile(resolveInside(root, rel), 'utf8');
    },

    async stat(rel) {
      const info = await stat(resolveInside(root, rel));
      return { size: info.size, mtimeMs: info.mtimeMs };
    },

    async list(rel) {
      const entries = await readdir(resolveInside(root, rel), { withFileTypes: true });
      return entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
    },

    async dirs(rel) {
      const entries = await readdir(resolveInside(root, rel), { withFileTypes: true });
      return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    },

    async remove(rel) {
      await rm(resolveInside(root, rel));
    },

    async removeTree(rel) {
      await rm(resolveInside(root, rel), { recursive: true, force: true });
    },
  };
}

/**
 * 列子目录;目录不存在时返回空,其它错误照抛。
 *
 * 「没有这个目录」和「磁盘读不了」是两件事:前者是一个正常的空集合(新策略还没有
 * sessions/),后者必须让调用方看到。三处启动期扫描都要这条判据,所以只写一次。
 * @param store - 文件存储。
 * @param rel - 相对目录。
 * @returns 子目录名;目录不存在时为空数组。
 */
export async function listDirsOrEmpty(store: FileStore, rel: string): Promise<string[]> {
  try {
    return await store.dirs(rel);
  } catch (error) {
    if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT') return [];
    throw error;
  }
}
