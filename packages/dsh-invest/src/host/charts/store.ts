// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图库门面：一个工作区里的多张图与按 agent session 分桶的 tablist。
 *
 * 图库本身是**工作区级**：`charts/<slug>/chart.json` 在同一工作区的所有会话之间
 * 共享。`open`/`active` 是**页面状态**，按调用方 agent session 分开（见
 * `index-store.ts`）：切会话要恢复那个会话自己的 tab 集合，而图库仍是同一批图。
 *
 * 所有公开方法都先 `ensure()`：首次取用时建一张默认图，`ensure()` 记一次结果，
 * 后续调用等同一个 promise。
 *
 * ## 为什么每个 slug 一个 `DocumentStore`
 *
 * 同一份 `chart.json` 上的内存文档、写队列与 CAS 必须落在同一个实例上；不同 slug
 * 之间则必须互不相通 —— 那正是「A 图的布局写进 B 图」这条反目标的防线。
 *
 * @module dsh-invest/host/charts/store
 */

import { access, copyFile, mkdir, readFile, readdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  ChartDocument,
  ChartInstrument,
  ChartOrigin,
} from '../../shared/document.ts';
import { DEFAULT_CHART_DOCUMENT } from '../../shared/document.ts';
import { createDocumentStore, type DocumentStore } from '../document/index.ts';
import type { CommitResult } from '../document/store.ts';
import { parseDocument } from '../document/shape.ts';
import {
  indexSessionKey,
  readIndex,
  updateIndexFile,
  type ChartIndex,
  type ChartIndexFile,
  type ChartSessionBucket,
} from './index-store.ts';
import type { ChartsList, ChartSummary } from '../../shared/charts.ts';
import { chartsRoot } from './paths.ts';

export type { ChartsList, ChartSummary } from '../../shared/charts.ts';
import { chartDir, isValidSlug, slugify, uniqueSlug } from './slug.ts';

/** 新建一张图的入参；给了 `document` 就是「导入」。 */
export interface CreateChartInput {
  name?: string;
  document?: ChartDocument;
  origin?: ChartOrigin;
}

/** 图库里可以直接拒绝的业务失败（路由据此给 400/409，而不是 500）。 */
export class ChartsError extends Error {
  readonly code: 'bad-args' | 'not-implemented';

  constructor(code: 'bad-args' | 'not-implemented', message: string) {
    super(message);
    this.name = 'ChartsError';
    this.code = code;
  }
}

/** 图库门面。 */
export interface ChartsStore {
  /** 首次取用时建一张默认图；幂等。 */
  ensure(): Promise<void>;
  /** `open`/`active` 是**调用方 agent session** 的 tablist；`charts` 仍是整个工作区的图库。 */
  list(sessionId?: string): Promise<ChartsList>;
  create(input?: CreateChartInput, sessionId?: string): Promise<{ slug: string }>;
  /** 取一张图的文档存储；slug 非法或目录不存在时 undefined（路由据此 404）。 */
  open(slug: string): Promise<DocumentStore | undefined>;
  rename(slug: string, name: string): Promise<{ name: string } | undefined>;
  /** 把图搬进回收站；目录本来就不在时 false。 */
  remove(slug: string): Promise<boolean>;
  /**
   * 用一份整份文档替换这张图（导入更新/云端更新用）。
   *
   * 与 `create` 的区别是它在原 slug 上写：写之前必须把旧文件复制进 `.trash`
   * —— 「覆盖前那一刻长什么样」是用户唯一还能找回来的东西。
   */
  replace(slug: string, document: ChartDocument, baseRevision: number): Promise<CommitResult | undefined>;
  setActive(input: { active: string | null; open?: readonly string[] }, sessionId?: string): Promise<ChartIndex>;
}

/**
 * 标的的展示名：优先目录给的名字，其次 ticker。
 * @param instrument - 图表文档里的结构化标的。
 * @returns 标签条上的默认名。
 */
function defaultNameOf(instrument: ChartInstrument): string {
  const name = instrument.name?.trim() ?? '';
  return name === '' ? instrument.ticker : name;
}

/** 一条摘要,外加「这个名字是用户起的吗」—— 去重时谁先占位靠它。 */
interface ListedChart {
  readonly summary: ChartSummary;
  readonly named: boolean;
}

/**
 * 文件身份：摘要缓存只认这两个数。
 *
 * `chart.json` 的路径由 slug 决定，所以键用 slug。mtime/size 是「内容变没变」
 * 唯一便宜的证据；同一毫秒、字节数又相同的外部写入会撞上旧身份，而本进程自己
 * 的写入走 `forgetSummary` 显式失效。
 */
interface SummaryIdentity {
  readonly mtimeMs: number;
  readonly size: number;
}

/** 缓存的一条摘要。`listed` 连同 `broken` 一起存：坏状态是摘要的一部分。 */
interface CachedSummary extends SummaryIdentity {
  readonly listed: ListedChart;
}

/**
 * 同名去重:第二张起加序号(`BTCUSDT 2`、`BTCUSDT 3`…)。
 *
 * 只管**开着的**图,顺序就是标签顺序 —— 用户看到的是标签条,序号该跟标签走:
 * 只开一张时它就叫 `BTCUSDT`,而不是按文件创建时间算出来的 `BTCUSDT 6`。关掉的图
 * 用 base 名(它不在标签条上),重新打开时按当时的标签位置重新编号。
 *
 * 为什么在**列表**这一层而不是创建时:没起过名字的图,显示名跟着标的走(换个标的
 * 就换个名字),把序号写进 `chart.json` 会把这层关系冻住。序号只是展示层的区分。
 *
 * 两遍:先让显式名(用户起过的)各就各位,再给没名字的挑空格子 —— 用户起的名字
 * 不该被一个自动序号抢走。序号取**最小的未占用**值,所以关掉一张时后面的编号会
 * 前移(与浏览器标签页一致)。
 * @param items - 开着的图,按标签顺序:slug、base 名、是否显式起名。
 * @returns slug → 展示名。
 */
function uniqueDisplayNames(
  items: readonly {
    readonly slug: string;
    readonly base: string;
    readonly named: boolean;
  }[],
): Map<string, string> {
  const used = new Set<string>();
  const names = new Map<string, string>();
  const assign = (item: (typeof items)[number]): void => {
    let name = item.base;
    if (used.has(name)) {
      let index = 2;
      // `used` 已经含显式名(第一遍先放完),所以这里不会抢走别人的名字。
      while (used.has(`${item.base} ${index}`)) index += 1;
      name = `${item.base} ${index}`;
    }
    used.add(name);
    names.set(item.slug, name);
  };
  for (const item of items) if (item.named) assign(item);
  for (const item of items) if (!item.named) assign(item);
  return names;
}

/** 文件/目录是否存在。 */
async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** 回收站目录名：ISO 时间里的 `:`/`.` 换成 `-`，Windows 也能用。 */
function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/**
 * 造一个图库。
 * @param options - 工作区根与告警出口。
 * @returns 图库门面。
 */
export function createChartsStore(options: {
  root: string;
  warn?: (message: string) => void;
}): ChartsStore {
  const root = chartsRoot(options.root);
  const indexFile = join(root, 'index.json');
  /** 按 `chart.json` 的绝对路径缓存：同一份文件的 CAS 不分裂。 */
  const documents = new Map<string, DocumentStore>();
  /**
   * 列表摘要缓存，按 slug。
   *
   * 每次挂载标签条都会请求一次列表，而一张摘要要 stat + 读一遍原始 `chart.json`
   * 判坏 + 再走一次 `DocumentStore.load()`。图多时这些读是列表慢的全部来源。
   *
   * **只在实例内**：文件才是权威（见 15-cache-and-architecture D-17），跨进程/落盘的
   * 摘要缓存会让另一个进程刚写的图看不见。身份只用 mtime/size，文件一改键就不同。
   */
  const summaries = new Map<string, CachedSummary>();
  /**
   * 写操作后主动丢缓存。
   *
   * 不等 mtime/size 自己变：同一毫秒内、字节数又相同的两次写入会得到同一个身份，
   * 而 rename/replace 改的字段常常不改变 JSON 长度。读缓存靠文件身份，本进程刚写过
   * 的图则靠这条显式失效。
   */
  const forgetSummary = (slug: string): void => {
    summaries.delete(slug);
  };
  let ensuring: Promise<void> | undefined;

  /** 目录下可寻址的图（点开头跳过，非法 slug 跳过）。 */
  const slugs = async (): Promise<string[]> => {
    try {
      const entries = await readdir(root, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isDirectory() && isValidSlug(entry.name))
        .map((entry) => entry.name)
        .sort();
    } catch {
      return [];
    }
  };

  /** 一个 slug 的文档存储（调用方保证 slug 合法）。 */
  const storeFor = (slug: string): DocumentStore => {
    const dir = chartDir(root, slug);
    if (dir === undefined) throw new ChartsError('bad-args', `非法 slug：${slug}`);
    const file = join(dir, 'chart.json');
    let store = documents.get(file);
    if (store === undefined) {
      store = createDocumentStore({ file });
      documents.set(file, store);
    }
    return store;
  };

  /** 没有记录时的默认 tablist：全部打开、第一张 active（与旧行为一致，**不写盘**）。 */
  const defaultBucket = (existing: readonly string[]): ChartSessionBucket => ({
    open: [...existing],
    active: existing[0] ?? null,
  });

  /**
   * 某个 agent session 的索引；没有就按「全部打开、第一张 active」派生（**不写盘**）。
   *
   * 已知会话**不**回落到兜底桶：兜底桶里是升级前那份全局/无会话 tablist，读它
   * 就会把另一个工作区/会话的标签带过来。
   */
  const currentIndex = async (existing: readonly string[], sessionId?: string): Promise<ChartIndex> => {
    const index = await readIndex(indexFile, sessionId);
    if (index === undefined) return { schemaVersion: 1, ...defaultBucket(existing) };
    const open = index.open.filter((slug) => existing.includes(slug));
    return {
      schemaVersion: 1,
      open,
      active: index.active !== null && open.includes(index.active) ? index.active : null,
    };
  };

  /** 文件里某个会话的桶；没有/坏掉时按当前图库派生默认值。 */
  const bucketOf = (
    file: ChartIndexFile,
    existing: readonly string[],
    sessionId?: string,
  ): ChartSessionBucket => {
    const key = indexSessionKey(sessionId);
    // 会话键是外部字符串：`__proto__` 之类不能从原型上读到「桶」。
    if (!Object.hasOwn(file.sessions, key)) return defaultBucket(existing);
    const bucket = file.sessions[key]!;
    const open = bucket.open.filter((slug) => existing.includes(slug));
    return {
      open,
      active: bucket.active !== null && open.includes(bucket.active) ? bucket.active : null,
    };
  };

  /** 只替换调用方会话的桶，别的会话的桶原样保留。 */
  const withBucket = (
    file: ChartIndexFile,
    sessionId: string | undefined,
    bucket: ChartSessionBucket,
  ): ChartIndexFile => ({
    schemaVersion: 2,
    sessions: { ...file.sessions, [indexSessionKey(sessionId)]: bucket },
  });

  /** 真正读一遍盘算出的摘要：读不出来也要给出一行（`broken`），不能让图从界面上消失。 */
  const readListed = async (
    slug: string,
    updatedAt: number,
    createdAt: number,
  ): Promise<ListedChart> => {
    const file = join(root, slug, 'chart.json');
    const base: ChartSummary = {
      slug,
      name: slug,
      timeframe: '',
      revision: 0,
      updatedAt,
      createdAt,
      source: 'default',
    };
    /*
     * 先**自己读一遍原始文件**，再决定要不要 `load()`。
     *
     * `load()` 对损坏文件会把它备份成 `.bak` 再写一份默认文档（这是自愈，不是读失败）。
     * 如果 `list()` 依赖那个副作用来判断「坏不坏」，那么第二次列表就会看到一份刚被
     * 修好的默认文档，坏图悄悄变成正常图 —— 标签上的警告点会自己消失。列表是读操作，
     * 不该改文件，也不该受「之前读没读过」影响。
     */
    let raw: string | undefined;
    try {
      raw = await readFile(file, 'utf8');
    } catch {
      raw = undefined;
    }
    if (raw !== undefined) {
      let malformed: ChartSummary['broken'];
      try {
        const parsed = parseDocument(JSON.parse(raw));
        if (!parsed.ok) malformed = parsed.code;
      } catch {
        malformed = 'malformed-source';
      }
      if (malformed !== undefined) {
        return { summary: { ...base, updatedAt, broken: malformed }, named: false };
      }
    }
    try {
      const hadFile = raw !== undefined;
      const loaded = await storeFor(slug).load();
      if (!loaded.ok) return { summary: { ...base, broken: loaded.code }, named: false };
      /*
       * 「文件本来就在、却读成默认文档」= 内容坏了。这条必须报出来：否则坏图会顶着
       * 默认标的（BINANCE:BTCUSDT）出现在标签条上，用户会以为自己的图被换了，
       * 而接下来的编辑还会把坏字节连同 `.bak` 一起盖掉。
       */
      if (hadFile && loaded.source === 'default') {
        return { summary: { ...base, updatedAt, broken: 'malformed-source' }, named: false };
      }
      /*
       * 基础名：用户起过名就用它，否则用 ticker（别把整个 `BINANCE:BTCUSDT` 塞进
       * 标签）。同名去重与序号在 `list()` 里统一做 —— 这里只回答「这张图本来叫什么」。
       */
      const explicit = typeof loaded.doc.name === 'string' && loaded.doc.name.trim() !== ''
        ? loaded.doc.name
        : undefined;
      return {
        summary: {
          slug,
          name: explicit ?? defaultNameOf(loaded.doc.instrument),
          instrument: loaded.doc.instrument,
          timeframe: loaded.doc.timeframe,
          revision: loaded.doc.revision,
          updatedAt,
          createdAt,
          source: loaded.source,
        },
        named: explicit !== undefined,
      };
    } catch {
      /* v8 ignore next 2 */
      return { summary: { ...base, broken: 'io-error' }, named: false };
    }
  };

  /**
   * 一次摘要：文件身份没变就直接用缓存。
   *
   * 命中意味着**不 re-read**（不 stat 之外的任何 IO）。`broken` 存在摘要里，所以
   * 坏图的警告点在后续列表里不会自己消失；文件一改身份就不同，坏状态也不会被错误
   * 保留 —— 缓存不参与「坏不坏」的判断，它只是跳过重复的判断。
   */
  const summarize = async (slug: string): Promise<ListedChart> => {
    const file = join(root, slug, 'chart.json');
    let updatedAt = 0;
    let createdAt = 0;
    let identity: SummaryIdentity | undefined;
    try {
      const info = await stat(file);
      updatedAt = info.mtimeMs;
      /*
       * birthtime 是「这份文件何时出现」的唯一可信来源；部分文件系统（老 ext4、
       * 某些网络盘）不给，会返回 0。退回到 mtime 而不是隐藏「创建日期」排序项 ——
       * 同一套排序在不同机器上少一项，比一个近似值更难解释。
       */
      createdAt = info.birthtimeMs > 0 ? info.birthtimeMs : info.mtimeMs;
      identity = { mtimeMs: info.mtimeMs, size: info.size };
      const cached = summaries.get(slug);
      if (
        cached !== undefined
        && cached.mtimeMs === identity.mtimeMs
        && cached.size === identity.size
      ) {
        return cached.listed;
      }
    } catch {
      /*
       * 文件不在：**不缓存**。缺 `chart.json` 的图在 `load()` 里会被补一份默认文档
       * （现有自愈语义），下一次列表就该看到那份新文件；把「没有文件」缓存住会让
       * 新出现的文件永远不生效。顺手清掉旧条目，删掉再重建的 slug 不串摘要。
       */
      forgetSummary(slug);
    }
    const listed = await readListed(slug, updatedAt, createdAt);
    if (identity !== undefined) summaries.set(slug, { ...identity, listed });
    return listed;
  };

  const createInternal = async (input?: CreateChartInput, sessionId?: string): Promise<{ slug: string }> => {
    const source = input?.document;
    /*
     * **不**先单独校验传入的文档：朋友发来的那份文件可能自带一个 `origin`（别人的
     * 发布记录，没有我们要求的 `importedAt`/`appliedRevision`）。本进程的 `origin`
     * 由导入方重新写一次、别人的那份挪进 `origin.upstream`；所以校验对象是**合并后**
     * 的最终文档 —— 先校验原件会把一份完全正常的分享文件拒掉。
     */
    const base = (source ?? DEFAULT_CHART_DOCUMENT) as ChartDocument;
    const name = input?.name ?? base.name;
    const origin = input?.origin ?? base.origin;
    const final = parseDocument({
      ...base,
      ...(name === undefined ? {} : { name }),
      ...(origin === undefined ? {} : { origin }),
    });
    if (!final.ok) {
      throw new ChartsError(
        final.code === 'not-implemented' ? 'not-implemented' : 'bad-args',
        final.message,
      );
    }
    const baseSlug = slugify(name ?? '')
      || slugify(`${final.doc.instrument.venue} ${final.doc.instrument.ticker} ${final.doc.timeframe}`);
    const existing = await slugs();
    const slug = uniqueSlug(baseSlug, existing);
    const store = storeFor(slug);
    const current = await store.load();
    if (!current.ok) throw new ChartsError('not-implemented', current.message);
    const result = await store.commit(final.doc, current.doc.revision);
    /*
     * 新目录 + 已验文档：commit 只可能 stale/blocked，两者在这里都不可达。
     */
    /* v8 ignore start */
    if (!result.ok) {
      throw new ChartsError('bad-args', 'message' in result ? result.message : result.code);
    }
    /* v8 ignore stop */
    forgetSummary(slug);
    /*
     * 新图只进**创建它的那个 agent session** 的 tablist。别的会话下次打开图表页
     * 会在图库列表里看见它（图库是工作区级的），但不会凭空多出一个 tab。
     */
    const existingAfter = await slugs();
    await updateIndexFile(indexFile, (file) => {
      const bucket = bucketOf(file, existingAfter, sessionId);
      const open = bucket.open.includes(slug) ? bucket.open : [...bucket.open, slug];
      return withBucket(file, sessionId, { open, active: slug });
    });
    return { slug };
  };

  /** `open` 的实体：先 ensure，再判 slug 与目录（导出给 rename 复用，避免 `this`）。 */
  const openOf = async (slug: string): Promise<DocumentStore | undefined> => {
    await ensure();
    const dir = chartDir(root, slug);
    if (dir === undefined) return undefined;
    if (!(await exists(dir))) return undefined;
    return storeFor(slug);
  };

  const ensure = (): Promise<void> => {
    if (ensuring === undefined) {
      ensuring = (async () => {
        // 第一次用这个工作区：一张图都没有就建一张默认图。
        if ((await slugs()).length === 0) await createInternal();
      })();
      // 失败不要被 memo 住：磁盘临时不可用时，下一次请求应该能重试。
      ensuring.catch(() => { ensuring = undefined; });
    }
    return ensuring;
  };

  return {
    ensure,

    async list(sessionId) {
      await ensure();
      const existing = await slugs();
      const index = await currentIndex(existing, sessionId);
      const listed = await Promise.all(existing.map(async (slug) => summarize(slug)));
      const byListed = new Map(listed.map((one) => [one.summary.slug, one]));
      /*
       * 展示名在这里统一去重:同名第二张起加序号。只看**开着的**图,且顺序就是标签
       * 顺序 —— 关掉的图用 base 名(它不在标签条上)。序号只是"界面上怎么区分",
       * 不落进 chart.json(见 `uniqueDisplayNames`)。
       */
      const names = uniqueDisplayNames(index.open.flatMap((slug) => {
        const one = byListed.get(slug);
        return one === undefined
          ? []
          : [{ slug, base: one.summary.name, named: one.named }];
      }));
      const summaries: ChartSummary[] = listed.map(({ summary, named }) => ({
        ...summary,
        name: names.get(summary.slug) ?? summary.name,
        named,
      }));
      const bySlug = new Map(summaries.map((summary) => [summary.slug, summary]));
      const open = index.open;
      const ordered = [
        ...open.map((slug) => bySlug.get(slug)).filter((one): one is ChartSummary => one !== undefined),
        ...summaries
          .filter((summary) => !open.includes(summary.slug))
          .sort((left, right) => right.updatedAt - left.updatedAt),
      ];
      return { charts: ordered, open, active: index.active };
    },

    async create(input, sessionId) {
      await ensure();
      return createInternal(input, sessionId);
    },

    open: openOf,

    async rename(slug, name) {
      const store = await openOf(slug);
      if (store === undefined) return undefined;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const loaded = await store.load();
        if (!loaded.ok) throw new ChartsError('not-implemented', loaded.message);
        const result: CommitResult = await store.commit({ name }, loaded.doc.revision);
        if (result.ok) {
          forgetSummary(slug);
          return { name };
        }
        // 非 stale 的提交失败与「连续两次 stale」都无法在单进程里稳定构造。
        /* v8 ignore start */
        if (result.code !== 'stale-revision') {
          throw new ChartsError('bad-args', 'message' in result ? result.message : '提交失败');
        }
      }
      throw new ChartsError('bad-args', '改名一直被别的写入推进，稍后重试');
      /* v8 ignore stop */
    },

    async remove(slug) {
      await ensure();
      const dir = chartDir(root, slug);
      if (dir === undefined || !(await exists(dir))) return false;
      const trash = join(root, '.trash', `${slug}-${stamp()}`);
      await mkdir(join(root, '.trash'), { recursive: true });
      await rename(dir, trash);
      forgetSummary(slug);
      /*
       * 图没了是**整个工作区**的事实：从所有会话的桶里都摘掉，不能只摘调用方的。
       * 读取时也会按目录过滤，但留着旧 slug 会在同名图重建时让它重新冒出来。
       */
      await updateIndexFile(indexFile, (file) => ({
        schemaVersion: 2,
        sessions: Object.fromEntries(Object.entries(file.sessions).map(([id, bucket]) => [id, {
          open: bucket.open.filter((one) => one !== slug),
          active: bucket.active === slug ? null : bucket.active,
        }])),
      }));
      return true;
    },

    async replace(slug, document, baseRevision) {
      const store = await openOf(slug);
      if (store === undefined) return undefined;
      const dir = chartDir(root, slug);
      if (dir === undefined) return undefined;
      const trash = join(root, '.trash', `${slug}-${stamp()}`);
      await mkdir(trash, { recursive: true });
      try {
        await copyFile(join(dir, 'chart.json'), join(trash, 'chart.json'));
      } catch {
        // 文件本来就不在（缺 chart.json 的图）：没有旧版本可备份，继续替换。
      }
      const result = await store.replace(document, baseRevision);
      // 失败时也丢：文件可能已经动了，让下一次列表重读比赌身份更便宜。
      forgetSummary(slug);
      return result;
    },

    async setActive(input, sessionId) {
      await ensure();
      const existing = await slugs();
      let next: ChartIndex = { schemaVersion: 1, open: [], active: null };
      /*
       * 在写队列里基于**最新**文件求值：另一个会话可能刚写了自己的桶，
       * 基于外面读到的旧内容重写会把它盖掉。
       */
      await updateIndexFile(indexFile, (file) => {
        const bucket = bucketOf(file, existing, sessionId);
        const requested = input.open ?? bucket.open;
        const open: string[] = [];
        for (const slug of requested) {
          if (!existing.includes(slug) || open.includes(slug)) continue;
          open.push(slug);
        }
        const active = input.active !== null && open.includes(input.active) ? input.active : null;
        next = { schemaVersion: 1, open, active };
        return withBucket(file, sessionId, { open, active });
      });
      return next;
    },
  };
}

