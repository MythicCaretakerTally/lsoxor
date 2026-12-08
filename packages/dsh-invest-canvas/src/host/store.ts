// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布存储:一张画布一个目录,一份 `layout.json`,写入走「临时文件 + rename」。
 *
 * 这里是画布的**唯一权威**。HTTP 路由与 `canvas.*` 动作都只经过它,不在各自那里
 * 再读一遍文件 —— 两份读法迟早对同一份文件给出两个答案(尤其是 revision)。
 *
 * ## 三条故障语义
 *
 * 1. **读不造东西。** 目录/文件不存在 → `not-found`;读路径不 `mkdir`。
 * 2. **坏文件只报不可读。** JSON 坏了、版本不认、线指向不存在的卡 → `corrupt`,
 *    原文件一个字节都不动。用户还能去 `.trash` 或手改。
 * 3. **写是 CAS + 原子替换。** `baseRevision` 与磁盘上的值不等 → `stale-revision`
 *    (带当前 revision);写入先落同目录临时文件再 rename,崩溃不会留下半份 JSON。
 *
 * 删除**不** `rm -rf`:目录移进 `.trash/<slug>-<ts>`,误删还能找回来。
 *
 * @module dsh-invest-canvas/host/store
 */

import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  CANVAS_DOC_VERSION,
  CANVAS_MAX_DOC_BYTES,
  CanvasShapeError,
  canvasNameOf,
  emptyCanvasDocument,
  normalizeDocument,
  renameCanvas,
  summaryOf,
  slugifyCanvas,
  uniqueCanvasSlug,
  type CanvasDocument,
  type CanvasSummary,
} from '../shared/canvas.ts';
import { CANVAS_FILE, canvasDir, canvasRoot, canvasTrashDir } from './paths.ts';

/** 存储层的失败码;路由折 HTTP,动作折动作码。 */
export type CanvasStoreCode = 'bad-args' | 'not-found' | 'stale-revision' | 'corrupt' | 'too-large' | 'io-error';

/** 存储层的错误。 */
export class CanvasStoreError extends Error {
  readonly code: CanvasStoreCode;
  /** `stale-revision` 时磁盘上的当前值。 */
  readonly revision?: number;

  constructor(code: CanvasStoreCode, message: string, revision?: number) {
    super(message);
    this.name = 'CanvasStoreError';
    this.code = code;
    if (revision !== undefined) this.revision = revision;
  }
}

/** 列表里的一项。`summary` 缺席表示这个目录读不出来(坏文件/权限)。 */
export interface CanvasListEntry {
  readonly slug: string;
  readonly summary?: CanvasSummary;
  readonly detail?: string;
}

/** 造一份新画布的参数。 */
export interface CreateCanvasInput {
  /** 显示名;缺省 `Canvas`。 */
  readonly name?: string;
  /** 导入的整份文档;给了就按它写,只强制 name/version/revision。 */
  readonly document?: CanvasDocument;
}

/** 画布存储(无状态:工作区每次调用传入)。 */
export interface CanvasStore {
  /** 列一个工作区里的画布;按 updatedAt 倒序,坏目录排在最后。 */
  list(workspace: string): Promise<readonly CanvasListEntry[]>;
  /** 读一份文档;不存在/不可读分别抛 `not-found` / `corrupt`。 */
  load(workspace: string, slug: string): Promise<CanvasDocument>;
  /** 新建;同名会得到 `-2` 后缀的 slug。 */
  create(workspace: string, input?: CreateCanvasInput): Promise<{ slug: string; document: CanvasDocument }>;
  /** 整份替换;`baseRevision` 过期抛 `stale-revision`。 */
  save(workspace: string, slug: string, value: unknown, baseRevision?: number): Promise<CanvasDocument>;
  /** 只改显示名(目录不变)。 */
  rename(workspace: string, slug: string, name: string, baseRevision?: number): Promise<CanvasDocument>;
  /** 把目录移进 `.trash`;目录本来就不在时返回 false。 */
  remove(workspace: string, slug: string): Promise<boolean>;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

/** 一个工作区的画布存储。 */
export function createCanvasStore(): CanvasStore {
  function dirOf(workspace: string, slug: string): string {
    if (typeof workspace !== 'string' || workspace === '') {
      throw new CanvasStoreError('bad-args', '缺少工作区路径');
    }
    const root = canvasRoot(workspace);
    const dir = canvasDir(root, slug);
    if (dir === undefined) throw new CanvasStoreError('bad-args', `画布 slug 不合法:${String(slug)}`);
    return dir;
  }

  async function readFileDocument(dir: string, slug: string): Promise<CanvasDocument> {
    const file = join(dir, CANVAS_FILE);
    let raw: string;
    try {
      const info = await stat(file);
      if (info.size > CANVAS_MAX_DOC_BYTES) {
        throw new CanvasStoreError('too-large', `layout.json 超过 ${CANVAS_MAX_DOC_BYTES} 字节`);
      }
      raw = await readFile(file, 'utf8');
    } catch (error) {
      if (error instanceof CanvasStoreError) throw error;
      if (isMissing(error)) throw new CanvasStoreError('not-found', `没有这个画布:${slug}`);
      throw new CanvasStoreError('io-error', `读取画布失败:${describeError(error)}`);
    }
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch (error) {
      throw new CanvasStoreError('corrupt', `layout.json 不是合法 JSON:${describeError(error)}`);
    }
    try {
      return normalizeDocument(value, { now: Date.now() }).document;
    } catch (error) {
      if (error instanceof CanvasShapeError) {
        throw new CanvasStoreError(error.code === 'too-large' ? 'too-large' : 'corrupt', error.message);
      }
      throw error;
    }
  }

  async function writeDocument(dir: string, document: CanvasDocument): Promise<void> {
    await mkdir(dir, { recursive: true });
    const target = join(dir, CANVAS_FILE);
    const temp = join(dir, `.${CANVAS_FILE}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`);
    try {
      await writeFile(temp, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw new CanvasStoreError('io-error', `写入画布失败:${describeError(error)}`);
    }
  }

  /** 新写入的时间戳与 revision 永远由存储决定,不采信请求体。 */
  async function commit(
    dir: string,
    slug: string,
    next: CanvasDocument,
    baseRevision: number | undefined,
  ): Promise<CanvasDocument> {
    const current = await readFileDocument(dir, slug);
    if (baseRevision !== undefined && baseRevision !== current.revision) {
      throw new CanvasStoreError('stale-revision', `画布已在别处更新(当前 revision ${current.revision})`, current.revision);
    }
    const now = Date.now();
    const document: CanvasDocument = {
      ...next,
      version: CANVAS_DOC_VERSION,
      createdAt: current.createdAt,
      updatedAt: now,
      revision: current.revision + 1,
    };
    await writeDocument(dir, document);
    return document;
  }

  return {
    async list(workspace) {
      if (typeof workspace !== 'string' || workspace === '') {
        throw new CanvasStoreError('bad-args', '缺少工作区路径');
      }
      const root = canvasRoot(workspace);
      let entries;
      try {
        entries = await readdir(root, { withFileTypes: true });
      } catch (error) {
        if (isMissing(error)) return [];
        throw new CanvasStoreError('io-error', `读取画布目录失败:${describeError(error)}`);
      }
      const found: CanvasListEntry[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const dir = canvasDir(root, entry.name);
        if (dir === undefined) continue;
        try {
          const document = await readFileDocument(dir, entry.name);
          found.push({ slug: entry.name, summary: summaryOf(entry.name, document) });
        } catch (error) {
          found.push({
            slug: entry.name,
            detail: error instanceof CanvasStoreError ? error.message : describeError(error),
          });
        }
      }
      return found.sort((left, right) => {
        const a = left.summary?.updatedAt ?? -1;
        const b = right.summary?.updatedAt ?? -1;
        if (a !== b) return b - a;
        return left.slug.localeCompare(right.slug);
      });
    },

    async load(workspace, slug) {
      const dir = dirOf(workspace, slug);
      return readFileDocument(dir, slug);
    },

    async create(workspace, input = {}) {
      if (typeof workspace !== 'string' || workspace === '') {
        throw new CanvasStoreError('bad-args', '缺少工作区路径');
      }
      const root = canvasRoot(workspace);
      await mkdir(root, { recursive: true });
      let taken: string[] = [];
      try {
        taken = (await readdir(root, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
          .map((entry) => entry.name);
      } catch {
        taken = [];
      }
      const name = canvasNameOf(input.name ?? (input.document?.name ?? 'Canvas'));
      const slug = uniqueCanvasSlug(slugifyCanvas(name), taken);
      const dir = canvasDir(root, slug);
      if (dir === undefined) throw new CanvasStoreError('bad-args', `画布 slug 不合法:${slug}`);
      const now = Date.now();
      const document = input.document === undefined
        ? emptyCanvasDocument({ name, now, revision: 1 })
        : { ...normalizeDocument(input.document, { now }).document, name, createdAt: now, updatedAt: now, revision: 1 };
      await writeDocument(dir, document);
      return { slug, document };
    },

    async save(workspace, slug, value, baseRevision) {
      const dir = dirOf(workspace, slug);
      let next: CanvasDocument;
      try {
        next = normalizeDocument(value, { now: Date.now() }).document;
      } catch (error) {
        if (error instanceof CanvasShapeError) throw new CanvasStoreError(error.code, error.message);
        throw error;
      }
      return commit(dir, slug, next, baseRevision);
    },

    async rename(workspace, slug, name, baseRevision) {
      const dir = dirOf(workspace, slug);
      const current = await readFileDocument(dir, slug);
      return commit(dir, slug, renameCanvas(current, name), baseRevision);
    },

    async remove(workspace, slug) {
      const dir = dirOf(workspace, slug);
      if (!existsSync(dir)) return false;
      const root = canvasRoot(workspace);
      const trash = canvasTrashDir(root);
      await mkdir(trash, { recursive: true });
      const target = join(trash, `${slug}-${Date.now()}`);
      try {
        await rename(dir, target);
      } catch (error) {
        throw new CanvasStoreError('io-error', `删除画布失败:${describeError(error)}`);
      }
      return true;
    },
  };
}
