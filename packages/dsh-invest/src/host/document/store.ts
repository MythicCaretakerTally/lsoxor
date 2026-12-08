// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * chart.json 的存储:读的降级链 + 原子写 + 原子备份 + 提交前的文件复核。
 *
 * 四个决定,每一个都对应一条真实的数据丢失路径:
 *
 * 1. **坏文件永不覆盖**。读不出来时先试 `.bak`,再退回默认文档;主文件原样留着。
 *    覆盖它等于销毁唯一的现场,而用户下次可能只是想让我们读出来。
 * 2. **写入是临时文件 → fsync → rename**。直接写目标文件会在中途失败时留下半份
 *    JSON,而任何一次崩溃都正好落在那个窗口里。
 * 3. **备份也是临时文件 → fsync → rename**。原地 `copyFile(target, .bak)` 会在写到
 *    一半时**连上一份好备份也没了**,那正是最需要它的时候。
 * 4. **提交前重读目标文件**。内存里的 revision 只证明"本进程内没人动过";文件可能被
 *    另一个进程/编辑器改过。最坏的失败是:我们刚拒绝读的版本,被一次提交覆盖掉。
 *
 * 版本不认识(`not-implemented`)**不走**备份链,也不允许提交:那表示文件
 * 比我们新。把它当损坏会静默降级成默认文档,于是下次提交把用户的新版本覆盖掉。
 *
 * @module dsh-invest/host/document/store
 */

import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { DEFAULT_CHART_DOCUMENT, type ChartDocument } from '../../shared/document.ts';
import { parseDocument } from './shape.ts';

/** 内存里这份文档是从哪来的。它决定提交时怎么处理 `.bak`。 */
export type DocumentSource = 'file' | 'backup' | 'default';

/** 读取结果。`source` 让界面能说清"现在这份是从哪来的"。 */
export type LoadResult =
  | { ok: true; doc: ChartDocument; source: DocumentSource }
  | { ok: false; code: 'not-implemented'; message: string };

/** 提交结果。`stale-revision` 带上当前 revision,调用方据此重读而不是盲目重放。 */
export type CommitResult =
  | { ok: true; revision: number }
  | { ok: false; code: 'stale-revision'; revision: number }
  | { ok: false; code: 'bad-args' | 'not-implemented'; message: string };

/** 文档存储。 */
export interface DocumentStore {
  /** `chart.json` 的绝对路径;动作把它交给 agent,让 agent 自己读文件。 */
  readonly file: string;
  /** 读文档(必要时落到备份或默认文档)。与 `commit` 共享同一条串行队列。 */
  load(): Promise<LoadResult>;
  /**
   * 提交一次改动。
   *
   * 契约:**IO 失败以 reject 表达**(不是返回值),由 HTTP 路由折成 500 —— 失败码
   * 闭集合里没有 io-error,而"写不进去"与"参数错/版本新"不是同一类事。
   * @param patch - 浅合并的补丁;数组字段整块替换。
   * @param baseRevision - 调用方读到的 revision。
   */
  commit(patch: Partial<ChartDocument>, baseRevision: number): Promise<CommitResult>;
  /**
   * 用一份**整份文档**替换当前文件（不是浅合并）。
   *
   * 存在的唯一理由是导入/云端更新：那份文档是别人写的，`patch` 语义会把它没写的
   * 字段留成我们的旧值 —— 对「换一张图」来说，那是错的。写入纪律与 `commit` 完全
   * 相同（临时文件 → fsync → rename、提交前复核、`not-implemented` 直接拒）。
   */
  replace(doc: ChartDocument, baseRevision: number): Promise<CommitResult>;
}

/** 依赖注入面(测试显式传目录,不读环境变量)。 */
export interface DocumentStoreOptions {
  /** `chart.json` 的完整路径;备份是同目录的 `${file}.bak`。 */
  readonly file: string;
}

/** 读文件的三种结果。`missing` 与 `unreadable` 必须分开:前者要建默认文档,后者绝不能覆盖。 */
type ReadAttempt =
  | { status: 'ok'; text: string }
  | { status: 'missing' }
  | { status: 'unreadable' };

/** 一个候选文件(主文件或备份)的读取结论。 */
type Candidate =
  | { status: 'doc'; doc: ChartDocument }
  | { status: 'not-implemented'; message: string }
  | { status: 'absent' };

/** 提交前复核目标文件的结论。 */
type DiskCheck =
  | { status: 'ok' }
  | { status: 'not-implemented'; message: string }
  | { status: 'stale'; revision: number };

/** 临时文件序号:同一进程内的两次写不会撞名(跨进程由 pid + UUID 分开)。 */
let tempSequence = 0;

/** 取错误码(不引 `NodeJS.ErrnoException`:它是全局类型,而 src 不加载全局 node 类型)。 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** 读文件,并把"不存在"和"读不出来"分开。 */
async function readAttempt(path: string): Promise<ReadAttempt> {
  try {
    return { status: 'ok', text: await readFile(path, 'utf8') };
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? { status: 'missing' } : { status: 'unreadable' };
  }
}

/** JSON 语法失败的哨兵:`JSON.parse` 不可能返回 `undefined`。 */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** 读一个候选文件并校验。备份链只关心"能不能用",所以失败一律折成 `absent`。 */
async function readCandidate(path: string): Promise<Candidate> {
  const attempt = await readAttempt(path);
  if (attempt.status !== 'ok') return { status: 'absent' };
  const parsed = parseDocument(parseJson(attempt.text));
  if (parsed.ok) return { status: 'doc', doc: parsed.doc };
  if (parsed.code === 'not-implemented') {
    return { status: 'not-implemented', message: parsed.message };
  }
  return { status: 'absent' };
}

/**
 * 默认可文档。
 *
 * 每次给一份新的:默认文档是共享常量,把它交出去之后任何一次原地修改(数组 push)
 * 都会污染下一个工作区的"默认值"。
 */
function defaultDocument(): ChartDocument {
  return {
    ...DEFAULT_CHART_DOCUMENT,
    view: { ...DEFAULT_CHART_DOCUMENT.view },
    studies: [],
    drawings: [],
    reports: [],
  };
}

/** 同目录的唯一临时文件名(rename 必须同文件系统,所以不能放 os.tmpdir)。 */
function tempPathFor(target: string): string {
  tempSequence += 1;
  return join(
    dirname(target),
    `.${basename(target)}.${process.pid}.${tempSequence}.${randomUUID()}.tmp`,
  );
}

/**
 * 把内容写进临时文件并 fsync —— 数据真正落到盘上之后才允许 rename。
 * @param path - 临时文件路径。
 * @param data - 文本(按 UTF-8 编)或**原始字节**(备份坏文件时必须走这条)。
 */
async function writeTemp(path: string, data: string | Uint8Array): Promise<void> {
  const handle = await open(path, 'w');
  try {
    // 不传编码:字符串按 UTF-8,字节数组原样写。备份坏文件时一个字节都不许变。
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * 尽力同步目录项。
 *
 * rename 之后目录项是否落盘由文件系统决定;不同步的话断电可能看到"旧目录项"。
 * 有的平台/文件系统直接拒绝同步目录,那种失败不改变已经完成的 rename,所以吞掉。
 */
async function syncDirectory(directory: string): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(directory, 'r');
    await handle.sync();
  } catch {
    /* 见上:同步目录是尽力而为 */
  } finally {
    await handle?.close();
  }
}

/**
 * 把当前主文件**原子地**拷成备份("没有上一版"不是错误)。
 *
 * 不用 `copyFile(target, backup)`:它直接覆盖备份,写到一半失败时上一份好备份也毁了。
 * 这里同样走 tmp → fsync → rename。
 *
 * 读的时候**不带编码**:主文件可能是坏字节(非法 UTF-8)。按文本读再写回会把它们
 * 换成 U+FFFD,于是"给现场做备份"变成"给现场做一次有损转码"。
 *
 * `${backup}.tmp` 这个固定名字在**同一个 store 实例**的串行队列里是安全的;
 * 两个 store 实例指向同一文件时仍可能撞名 —— 跨实例/跨进程写是已停车的议题。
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

/**
 * 原子替换目标文件:写临时文件 → fsync → (必要时)原子备份上一版 → rename。
 *
 * `source` 决定要不要备份:
 *  · `file`     上一版就是我们读到的那份主文件 → 备份它;
 *  · `backup`   主文件是坏的 → **跳过**,拷它会把唯一的好备份毁掉;
 *  · `default`  主文件不存在(或坏了但没备份)→ 有就备份(坏字节留着),没有就跳过。
 *
 * 任何一步失败都删掉临时文件并把异常抛给调用方(路由折成 500),
 * 绝不留下半份 `chart.json`。
 */
async function writeAtomic(
  target: string,
  backup: string,
  doc: ChartDocument,
  source: DocumentSource,
): Promise<void> {
  const temp = tempPathFor(target);
  try {
    await writeTemp(temp, `${JSON.stringify(doc, null, 2)}\n`);
    if (source !== 'backup') await backupTarget(target, backup);
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  await syncDirectory(dirname(target));
}

/** 浅合并一次补丁。数组字段(studies/drawings/reports)因此整块替换。 */
function mergeDocument(current: ChartDocument, patch: Partial<ChartDocument>): ChartDocument {
  return {
    ...current,
    ...patch,
    // 版本与 revision 只能由 store 决定:让 patch 带这两个字段就等于允许调用方
    // 把文件写成自己的下一个版本号,或者写成一个我们自己都不认识的 schemaVersion。
    schemaVersion: current.schemaVersion,
    revision: current.revision + 1,
  };
}

/**
 * 造一个文档存储。
 * @param options - `{ file }`,即 `chart.json` 的完整路径。
 * @returns 存储。
 */
export function createDocumentStore(options: DocumentStoreOptions): DocumentStore {
  const { file } = options;
  const backup = `${file}.bak`;
  /** 上一次成功读/写后的文档。 */
  let memory: ChartDocument | undefined;
  /** 内存文档的来源;提交据此决定要不要动 `.bak`。 */
  let memorySource: DocumentSource = 'default';
  /**
   * 读到过不认识的版本后置上。只有**文件被成功读懂一次**才解得开 ——
   * 否则"刚刚拒绝读的文件"会被一次提交覆盖。
   */
  let blocked: { message: string } | undefined;
  /**
   * 读与写的同一条队列。
   *
   * 读也要排队:首次读会**建默认文档**,如果它与并发的提交交错,后一次读可能把
   * revision 0 的文件 rename 到提交后的文件上 —— 用户刚保存的改动凭空消失。
   * 链上挂的是「已完成」而不是「结果」:一次失败不该让后面的操作全部跟着 reject,
   * 但它的顺序位置必须保留。
   */
  let queue: Promise<unknown> = Promise.resolve();

  /** 把一个操作挂到链尾。 */
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  /** 把一份文档收进内存,并清掉"版本不认识"的锁。 */
  const adopt = (doc: ChartDocument, source: DocumentSource): void => {
    memory = doc;
    memorySource = source;
    blocked = undefined;
  };

  /**
   * 读一次盘并更新内存。
   *
   * **只允许在队列内调用**(`load` 与 `commit` 都在队列里)。它会在"主文件不存在且
   * 没有可用备份"时建默认文档,那次写也必须在队列内 —— 那是唯一一次"读会写"。
   */
  const loadInternal = async (): Promise<LoadResult> => {
    // 父目录不存在时先建:那是"第一次用这个工作区"。
    await mkdir(dirname(file), { recursive: true });
    const attempt = await readAttempt(file);
    if (attempt.status === 'ok') {
      const parsed = parseDocument(parseJson(attempt.text));
      if (parsed.ok) {
        adopt(parsed.doc, 'file');
        return { ok: true, doc: parsed.doc, source: 'file' };
      }
      if (parsed.code === 'not-implemented') {
        // 版本比我们新:不是损坏,不翻备份(否则会静默降级并覆盖掉它),也不许提交。
        blocked = { message: parsed.message };
        return { ok: false, code: 'not-implemented', message: parsed.message };
      }
    }
    if (attempt.status === 'missing') {
      /*
       * 主文件不在了 ≠ 新工作区:备份是最后一份完整副本,先看它。
       * 顺序很关键 —— 先建默认文档会把备份留在那儿,而下一次提交就把它覆盖了。
       */
      const restored = await readCandidate(backup);
      if (restored.status === 'doc') {
        adopt(restored.doc, 'backup');
        return { ok: true, doc: restored.doc, source: 'backup' };
      }
      if (restored.status === 'not-implemented') {
        blocked = { message: restored.message };
        return { ok: false, code: 'not-implemented', message: restored.message };
      }
      const fresh = defaultDocument();
      await writeAtomic(file, backup, fresh, 'default');
      adopt(fresh, 'default');
      return { ok: true, doc: fresh, source: 'default' };
    }
    // 到这里:文件在,但读不出来或形状不对。**不覆盖它**,先看备份。
    const restored = await readCandidate(backup);
    if (restored.status === 'doc') {
      adopt(restored.doc, 'backup');
      return { ok: true, doc: restored.doc, source: 'backup' };
    }
    if (restored.status === 'not-implemented') {
      blocked = { message: restored.message };
      return { ok: false, code: 'not-implemented', message: restored.message };
    }
    const fresh = defaultDocument();
    adopt(fresh, 'default');
    return { ok: true, doc: fresh, source: 'default' };
  };

  /**
   * 重读目标文件,判断内存里的那份还有没有资格写它。
   *
   * 缺失/读不出来/形状不对 → 允许写:坏字节会先被原子备份进 `.bak`,而拒绝提交会让
   * 用户永远卡在一个坏文件上。**版本不认识**与**revision 变了**必须拒绝。
   */
  const checkDisk = async (memoryRevision: number): Promise<DiskCheck> => {
    const attempt = await readAttempt(file);
    if (attempt.status !== 'ok') return { status: 'ok' };
    const parsed = parseDocument(parseJson(attempt.text));
    if (!parsed.ok) {
      if (parsed.code === 'not-implemented') {
        return { status: 'not-implemented', message: parsed.message };
      }
      return { status: 'ok' };
    }
    if (parsed.doc.revision !== memoryRevision) {
      return { status: 'stale', revision: parsed.doc.revision };
    }
    return { status: 'ok' };
  };

  /** 拿到当前文档:内存里有就直接用(连同它的来源)。只在队列内调用。 */
  const current = async (): Promise<LoadResult> => {
    if (memory !== undefined) return { ok: true, doc: memory, source: memorySource };
    return loadInternal();
  };

  return {
    file,
    load() {
      return enqueue(loadInternal);
    },
    commit(patch, baseRevision) {
      return enqueue(async () => {
        // 锁优先:上一次读到过不认识的版本,说明我们还没读懂文件 —— 不许写。
        if (blocked !== undefined) {
          return { ok: false, code: 'not-implemented', message: blocked.message };
        }
        const loaded = await current();
        // current() 只在 blocked 时失败，而 blocked 已在上面提前返回。
        /* v8 ignore start */
        if (!loaded.ok) {
          return { ok: false, code: 'not-implemented', message: loaded.message };
        }
        /* v8 ignore stop */
        const disk = await checkDisk(loaded.doc.revision);
        if (disk.status === 'not-implemented') {
          blocked = { message: disk.message };
          return { ok: false, code: 'not-implemented', message: disk.message };
        }
        if (disk.status === 'stale') {
          // 外部写入推进了文件:内存不再权威。**不更新内存** —— 下一次 load 会刷新,
          // 而在这里偷偷换成文件里的那份会让调用方的 baseRevision 突然变得"正确"。
          return { ok: false, code: 'stale-revision', revision: disk.revision };
        }
        // 过期就**不合并、不重放**:patch 是基于旧文档算出来的,套到新文档上会把
        // 别人刚写进去的字段改回旧值。重读再决定是调用方的事。
        if (baseRevision !== loaded.doc.revision) {
          return { ok: false, code: 'stale-revision', revision: loaded.doc.revision };
        }
        const next = mergeDocument(loaded.doc, patch);
        const parsed = parseDocument(next);
        if (!parsed.ok) {
          // 校验的是**合并后**的文档,不是 patch:只有 patch 时,把必填字段覆盖成
          // `undefined` 会逃过检查,而它落盘后会让下次 load 直接失败。
          return { ok: false, code: 'bad-args', message: parsed.message };
        }
        await writeAtomic(file, backup, parsed.doc, loaded.source);
        // 只有写成功才推进内存:失败的提交不能消耗一个 revision,否则重试会莫名 stale。
        adopt(parsed.doc, 'file');
        return { ok: true, revision: parsed.doc.revision };
      });
    },
    replace(doc, baseRevision) {
      return enqueue(async () => {
        if (blocked !== undefined) {
          return { ok: false, code: 'not-implemented', message: blocked.message };
        }
        const loaded = await current();
        // current() 只在 blocked 时失败，而 blocked 已在上面提前返回。
        /* v8 ignore start */
        if (!loaded.ok) {
          return { ok: false, code: 'not-implemented', message: loaded.message };
        }
        /* v8 ignore stop */
        const disk = await checkDisk(loaded.doc.revision);
        if (disk.status === 'not-implemented') {
          blocked = { message: disk.message };
          return { ok: false, code: 'not-implemented', message: disk.message };
        }
        if (disk.status === 'stale') {
          return { ok: false, code: 'stale-revision', revision: disk.revision };
        }
        if (baseRevision !== loaded.doc.revision) {
          return { ok: false, code: 'stale-revision', revision: loaded.doc.revision };
        }
        // 版本与 revision 仍由 store 决定：替换的是**内容**，不是文件格式的版本。
        const parsed = parseDocument({
          ...doc,
          schemaVersion: 1,
          revision: loaded.doc.revision + 1,
        });
        if (!parsed.ok) {
          return {
            ok: false,
            code: parsed.code === 'not-implemented' ? 'not-implemented' : 'bad-args',
            message: parsed.message,
          };
        }
        await writeAtomic(file, backup, parsed.doc, loaded.source);
        adopt(parsed.doc, 'file');
        return { ok: true, revision: parsed.doc.revision };
      });
    },
  };
}
