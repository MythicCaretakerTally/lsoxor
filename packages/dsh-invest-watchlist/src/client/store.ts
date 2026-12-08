// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选客户端 store:文档、可见窗口行情、刷新策略与写冲突。
 *
 * ## 刷新由 `refreshSec` 决定,**没有 demo 频率控件**
 *
 * 轮询是一条 `setTimeout` 链(不是 `setInterval`):上一次请求结束后才安排下一次,
 * 慢网络下不会叠加请求。窗口 `visible === false` 时**完全停表**;恢复时只立即刷新
 * 一次,然后按 `refreshSec` 继续。手动「立即刷新」不改变这个节奏。
 *
 * ## 行情只取可见窗口
 *
 * 表格把当前可见范围的结构化标的交给 `setQuotesVisible`,列显隐变化交给
 * `setQuotesFields`；store 去重、比较 `(行, 字段)` 签名、合并成一次订阅。
 * 10,000 行的自选不会因为打开一次页面就发 10,000 条行情请求。
 *
 * ## 写冲突不合并
 *
 * 所有写都带 `baseRevision`;409 时把错误放进 snapshot 并**保留本地文档** ——
 * 主表显示「已被其它窗口修改」,由用户决定重试,而不是把别人的改动覆盖掉。
 *
 * @module dsh-invest-watchlist/client/store
 */

import { instrumentRefKey } from 'dsh-invest/identity';
import type {
  QuotesDeltaFrame,
  WatchlistDocument,
  WatchlistDocumentFrame,
  WatchlistFieldDecl,
  WatchlistOp,
  WatchlistQuote,
} from 'dsh-invest/client/service';
import type { WatchlistApi } from './api.ts';
import type { WatchlistChangesStream } from './changes.ts';
import { watchlistCache, type WatchlistCache } from './cache.ts';
import { hydrateSparks, watchlistHistory } from './history.ts';
import { applyWatchlistDelta } from './document-delta.ts';

/**
 * 报价的推送面（核心 `ctx.invest.quotes`）。
 *
 * `subscribe` 返回 `undefined` = 这个部署不支持订阅，调用方回退 HTTP 轮询。
 */
export interface WatchlistQuotesStream {
  subscribe(
    window: {
      readonly rows: readonly WatchlistRowKey[];
      readonly fields: readonly string[];
      readonly refreshSec: number;
    },
    onQuotes: (quotes: readonly WatchlistQuote[]) => void,
    onError?: (error: { readonly code: string; readonly message: string }) => void,
    onStatus?: (status: 'live' | 'retrying' | 'down') => void,
    onDelta?: (delta: QuotesDeltaFrame) => void,
  ): (() => void) | undefined;
}

/** 可见行:结构化的报价目标。 */
export interface WatchlistRowKey {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/** 自选作用域。 */
export type WatchlistScopeKind = 'workspace' | 'global';

/** 可重试的错误说明。 */
export interface WatchlistError {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

/** 一次渲染读到的快照。**同一状态在两次变更之间返回同一个对象**。 */
export interface WatchlistSnapshot {
  readonly status: 'loading' | 'ready' | 'unavailable';
  readonly document?: WatchlistDocument;
  readonly quotes: ReadonlyMap<string, WatchlistQuote>;
  readonly error?: WatchlistError;
  readonly source?: 'file' | 'backup' | 'default';
  readonly lastUpdated: number;
  /**
   * 相邻两帧报价之间**实测**的间隔（毫秒）。
   *
   * 存在的理由：有订阅时节奏归宿主，`refreshSec` 只是下限。上游/宿主比设置更慢时，
   * 界面必须说得出「慢」，而不是让用户以为 5 秒一定刷一次。第一帧之前没有这个值。
   */
  readonly quoteGapMs?: number;
  readonly stale: boolean;
  /** 选中的 membership id(同一只票在多个组时选中的是 membership)。 */
  readonly selected: string | null;
  readonly refreshing: boolean;
  readonly visible: boolean;
}

/** 一次 patch 带哪些字段。 */
export type PatchBody = Partial<Pick<WatchlistDocument, 'groups' | 'items' | 'view'>>;

/** 一次写的请求体。 */
interface WriteBody {
  readonly ops?: readonly WatchlistOp[];
  readonly patch?: Record<string, unknown>;
  readonly document?: WatchlistDocument;
}

/** 构造参数。 */
export interface WatchlistStoreOptions {
  readonly api: WatchlistApi;
  readonly scope?: WatchlistScopeKind;
  /** 刷新间隔(秒);缺省 5。 */
  readonly refreshSec?: number;
  readonly now?: () => number;
  readonly setTimeoutImpl?: typeof setTimeout;
  readonly clearTimeoutImpl?: typeof clearTimeout;
  /**
   * 报价推送面。给定时它取代 HTTP 轮询（`refreshSec` 变成宿主侧的节流下限）；
   * 缺省或它自己说不支持时，仍走 `api.quotes` 的防抖轮询。
   */
  readonly quotesStream?: WatchlistQuotesStream;
  /**
   * 文档变更推送面。给定时它取代 `refreshSec` 的文档轮询；断开后退回轮询，
   * 并按 `changesRetryMs` 重连。
   */
  readonly changesStream?: WatchlistChangesStream;
  /** 变更推送的重连间隔（测试可注入）。 */
  readonly changesRetryMs?: number;
  /** 首帧缓存；缺省用进程内单例。 */
  readonly cache?: WatchlistCache;
  /** 文档帧带回来的字段目录；表面用它补表头。 */
  readonly onFields?: (fields: readonly WatchlistFieldDecl[]) => void;
  /**
   * 缓存键；缺省用 `scope`。
   *
   * 带工作区路径才能落盘(`workspace:<路径>`),也避免换个工作区读到别人的自选。
   */
  readonly cacheKey?: string;
  /**
   * 行情单元格的缓存键；缺省沿用 `cacheKey`。
   *
   * 用**请求身份**(workspace > session > scope)比文档键更稳:窗口拿不到工作区
   * 路径时,行情缓存仍能按会话落盘,不会与别的会话串。
   */
  readonly quotesCacheKey?: string;
}

/** 新增一条 membership 的入参。 */
export interface WatchlistAdditionInput {
  /** 行情来源 id。 */
  readonly venue: string;
  /** 源侧 ticker。 */
  readonly ticker: string;
  /** 规范市场键(`spot` / `linear-usdt` / …)。 */
  readonly market?: string;
  /** 目录里的显示名;写进条目,首屏不必等行情。 */
  readonly name?: string;
  readonly groupId: string;
  readonly note?: string;
  readonly tags?: readonly string[];
}

/** 客户端 store 面。 */
export interface WatchlistStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): WatchlistSnapshot;
  /**
   * 可见性。`false` 停表,`true` 立即刷新一次再按间隔继续。
   * @param visible - 是否可见。
   */
  setVisible(visible: boolean): void;
  /**
   * 手动刷新(不改变轮询节奏)。
   * @returns 完成后 resolve。
   */
  refresh(): Promise<void>;
  /** 改刷新间隔(秒,夹到 1–300)。 */
  setRefreshSec(seconds: number): void;
  /**
   * 应用一帧文档推送。完整帧直接采用；增量按基准 revision 合并，不匹配时回整份读取。
   * @param frame - 推送帧；缺省/无文档时回退读取。
   */
  applyDocumentFrame(frame?: WatchlistDocumentFrame): void;
  add(items: readonly WatchlistAdditionInput[]): Promise<boolean>;
  remove(itemIds: readonly string[]): Promise<boolean>;
  removeInstrument(instrument: { readonly venue: string; readonly market?: string; readonly ticker: string }): Promise<boolean>;
  move(itemIds: readonly string[], groupId: string): Promise<boolean>;
  /** 新建一个顶层分组;成功返回 group id。 */
  createGroup(name: string): Promise<string | undefined>;
  pin(itemIds: readonly string[], pinned: boolean): Promise<boolean>;
  /** 持久化本自选的列/排序(不改文档其它字段)。 */
  setView(view: NonNullable<WatchlistDocument['view']>): Promise<boolean>;
  /**
   * 浅合并几个文档字段(分组排序等只改一处的写入)。
   *
   * 与 `replace` 的差别只在**发出去多少**:patch 只带改动的字段,服务端保留
   * items/view,另一个窗口同时改的成员关系不会被这份旧文档盖回去。
   *
   * 入参是**构造函数**而不是现成的 patch:从缓存水合时,首读落地前手上那份文档
   * 可能是旧的,拿它算出来的 groups 会把另一个窗口刚加的组盖掉。
   * @param build - 用**当前**文档算要写的字段;返回 undefined 表示这次不写。
   */
  patch(build: (document: WatchlistDocument) => PatchBody | undefined): Promise<boolean>;
  /** 整份替换(导入/重置)。 */
  replace(document: WatchlistDocument): Promise<boolean>;
  /** 选中一条 membership;`null` 取消。 */
  select(itemId: string | null): void;
  /** 表格把可见窗口的标的交给这里;store 只对**变化**的窗口取行情。 */
  setQuotesVisible(rows: readonly WatchlistRowKey[]): void;
  /** 可见列声明的字段并集；缺省/空 = 只靠宿主补的行契约。 */
  setQuotesFields(fields: readonly string[]): void;
  /** 清定时器与订阅。 */
  dispose(): void;
}

/** 刷新间隔的下限/上限/默认值。 */
export const REFRESH_SEC_MIN = 1;
export const REFRESH_SEC_MAX = 300;
export const REFRESH_SEC_DEFAULT = 5;

/** 可见范围变化到取行情的防抖窗口。 */
const QUOTES_DEBOUNCE_MS = 80;

/** 变更推送断开后的重连间隔；期间走普通轮询。 */
const CHANGES_RETRY_MS = 30_000;

/**
 * 文档的**内容**指纹(不含 revision / updatedAt)。
 *
 * 轮询每 5 秒都会读到一份新解析的对象:引用永远不同,直接换掉就等于让整张表
 * 每 5 秒重建一次(滚动位置、焦点、展开态都可能跟着跳)。用户能看见的只有
 * 分组/成员/视图,这三样都没变时不换引用、不通知。
 *
 * revision / updatedAt 仍然要单独记住:它们是写冲突(CAS)的依据,内容没变也可能
 * 因为另一个窗口提交而 +1。
 */
function contentSignatureOf(document: WatchlistDocument): string {
  return JSON.stringify([document.groups, document.items, document.view]);
}

/** 可见行归一:按对齐键去重、按对齐键排序。 */
function normalizeRows(rows: readonly WatchlistRowKey[]): WatchlistRowKey[] {
  const byKey = new Map<string, WatchlistRowKey>();
  for (const row of rows) {
    if (row.venue.trim() === '' || row.ticker.trim() === '') continue;
    const key = instrumentRefKey(row);
    if (!byKey.has(key)) byKey.set(key, row);
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, row]) => row);
}

/** 夹一次刷新间隔。 */
export function clampRefreshSec(seconds: number): number {
  if (!Number.isFinite(seconds)) return REFRESH_SEC_DEFAULT;
  return Math.min(REFRESH_SEC_MAX, Math.max(REFRESH_SEC_MIN, Math.round(seconds)));
}

/**
 * 造一个自选 store。
 * @param options - API、作用域、间隔与时钟/定时器注入。
 * @returns store。
 */
export function createWatchlistStore(options: WatchlistStoreOptions): WatchlistStore {
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimeoutImpl ?? setTimeout;
  const clearTimer = options.clearTimeoutImpl ?? clearTimeout;
  const scope: WatchlistScopeKind = options.scope ?? 'workspace';
  const cache = options.cache ?? watchlistCache;

  let refreshSec = clampRefreshSec(options.refreshSec ?? REFRESH_SEC_DEFAULT);
  const listeners = new Set<() => void>();
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let quotesTimer: ReturnType<typeof setTimeout> | undefined;
  /** 报价订阅的退订；`undefined` = 当前不在订阅路径上（HTTP 或不可见）。 */
  let stopQuotesStream: (() => void) | undefined;
  /** 当前订阅的签名（节奏 + 作用域 + 排序后的 ids）；变了就重订。 */
  let quotesStreamKey = '';
  /** 这份部署说「不支持订阅」：之后不再尝试，直接走 HTTP。 */
  let quotesStreamUnavailable = false;
  /** 订阅已进终态（`down`）：回退 HTTP 轮询，直到页面重建。 */
  let quotesStreamDown = false;
  let inflight: Promise<void> | undefined;
  let visible = false;
  let visibleRows: readonly WatchlistRowKey[] = [];
  let visibleFields: readonly string[] = [];
  /** 变更推送是否可用；不可用时 `schedule()` 才排文档轮询。 */
  let changesDown = options.changesStream === undefined;
  let stopChangesStream: (() => void) | undefined;
  let changesRetryTimer: ReturnType<typeof setTimeout> | undefined;
  /** 两个 setter 合进一次重订，避免同一帧里连开两条上游。 */
  let syncScheduled = false;
  let quotesSignature = '';
  /** HTTP 回退的轮询身份;同一窗口不重启节奏。 */
  let quotesFallbackKey = '';
  let fallbackActive = false;
  /*
   * 行情 Map **每次合并都换新引用**:Grid 的更新 effect 按引用比较 props,
   * 原地 set 会让「窗口先挂载、行情后到」的那一帧永远停在 `—`。
   */
  let quotes: ReadonlyMap<string, WatchlistQuote> = new Map();
  const cacheKey = options.cacheKey ?? scope;
  const quotesKey = options.quotesCacheKey ?? cacheKey;
  const seededDocument = cache.document(cacheKey);
  const seededQuotes = cache.quotes(quotesKey);
  /**
   * `snapshot.error` 是不是报价面的:报价帧一到就消掉。
   *
   * 文档错误不能这样清 —— 自选文档读失败时行情照常在推,但用户要看到的仍是
   * 「文档读不到」。
   */
  let quoteError = false;
  /** 上一帧报价的时刻（`0` = 还没收到过）；只用来算实测间隔。 */
  let lastQuoteAt = 0;
  /** 行情增量上一帧的 seq；undefined = 还没有完整帧。 */
  let lastQuoteSeq: number | undefined;
  /** 上一次因空增量帧提交时间的时刻；同一秒内的连续空帧合并成一次。 */
  let lastEmptyCommitAt = 0;
  /** 最近一次从服务端看到的 revision;写操作用它做 CAS(即使内容没变)。 */
  let latestRevision = seededDocument?.revision ?? 0;
  /** 文档来自缓存、还没被服务端读过:此时不允许写(CAS 的 baseRevision 不可信)。 */
  let hydrated = seededDocument === undefined;
  if (seededQuotes !== undefined) {
    const seeded = new Map<string, WatchlistQuote>();
    for (const quote of seededQuotes.quotes) seeded.set(quote.key, quote);
    quotes = seeded;
  }

  let snapshot: WatchlistSnapshot = seededDocument === undefined
    ? {
      status: 'loading',
      quotes,
      lastUpdated: 0,
      stale: false,
      selected: null,
      refreshing: false,
      visible: false,
    }
    : {
      status: 'ready',
      document: seededDocument.document,
      source: seededDocument.source,
      quotes,
      lastUpdated: seededQuotes?.at ?? 0,
      stale: seededDocument.source !== 'file',
      selected: null,
      refreshing: false,
      visible: false,
    };

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* 一个坏订阅不能带走整个面板 */
      }
    }
  };

  /** 换一份快照并通知。 */
  const commit = (patch: Partial<WatchlistSnapshot>): void => {
    snapshot = { ...snapshot, ...patch, quotes };
    notify();
  };

  const stopTimer = (): void => {
    if (timer !== undefined) {
      clearTimer(timer);
      timer = undefined;
    }
  };

  const stopQuotesTimer = (): void => {
    if (quotesTimer !== undefined) {
      clearTimer(quotesTimer);
      quotesTimer = undefined;
    }
  };

  /** HTTP 回退的节奏:先补一次,之后按 refreshSec 轮。 */
  const startFallbackPoll = (): void => {
    stopQuotesTimer();
    const poll = (): void => {
      if (disposed || !visible || quotesOnStream()) return;
      void fetchQuotes(true).finally(() => {
        if (disposed || !visible || quotesOnStream()) return;
        quotesTimer = setTimer(poll, refreshSec * 1000);
      });
    };
    quotesTimer = setTimer(poll, QUOTES_DEBOUNCE_MS);
  };

  /** 把行/字段变化合并成一次 syncQuotes。 */
  const scheduleSync = (): void => {
    if (disposed || syncScheduled) return;
    syncScheduled = true;
    queueMicrotask(() => {
      syncScheduled = false;
      if (!disposed) syncQuotes();
    });
  };

  /** 安排下一次轮询;不可见/已销毁时不安排。 */
  const schedule = (): void => {
    stopTimer();
    // 推送在管文档时不要同时轮询；断开后 `changesDown` 会打开这条路径。
    if (disposed || !visible || !changesDown) return;
    timer = setTimer(() => {
      timer = undefined;
      void tick();
    }, refreshSec * 1000);
  };

  const clearChangesRetry = (): void => {
    if (changesRetryTimer === undefined) return;
    clearTimer(changesRetryTimer);
    changesRetryTimer = undefined;
  };

  const stopChanges = (): void => {
    stopChangesStream?.();
    stopChangesStream = undefined;
    clearChangesRetry();
    changesDown = options.changesStream === undefined;
  };

  const scheduleChangesRetry = (): void => {
    if (disposed || !visible || options.changesStream === undefined || changesRetryTimer !== undefined) return;
    changesRetryTimer = setTimer(() => {
      changesRetryTimer = undefined;
      if (disposed || !visible) return;
      startChanges();
    }, options.changesRetryMs ?? CHANGES_RETRY_MS);
  };

  /**
   * 应用一帧文档推送。
   *
   * 完整帧直接采用；增量只在基准 revision 与当前一致时合并。任何形状不认识、
   * 基准不匹配或没有帧的情况都回整份读取 —— 推送是加速层，不是唯一数据源。
   */
  function applyDocumentFrame(frame?: WatchlistDocumentFrame): void {
    if (disposed) return;
    if (frame === undefined || (frame.document === undefined && frame.delta === undefined)) {
      void refresh();
      return;
    }
    if (frame.fields !== undefined) options.onFields?.(frame.fields);
    if (frame.document !== undefined) {
      const fresh = frame.document;
      if (hydrated && fresh.revision < latestRevision) return;
      latestRevision = fresh.revision;
      hydrated = true;
      cache.rememberDocument(cacheKey, { document: fresh, revision: fresh.revision, source: frame.source });
      const previous = snapshot.document;
      const sameContent = previous !== undefined && contentSignatureOf(previous) === contentSignatureOf(fresh);
      const changed = previous === undefined || !sameContent
        || snapshot.source !== frame.source
        || snapshot.stale !== (frame.source !== 'file')
        || snapshot.status !== 'ready'
        || snapshot.error !== undefined
        || snapshot.refreshing;
      if (changed) {
        quoteError = false;
        commit({
          status: 'ready',
          document: sameContent ? previous : fresh,
          source: frame.source,
          lastUpdated: now(),
          stale: frame.source !== 'file',
          error: undefined,
          refreshing: false,
        });
      }
      return;
    }
    const delta = frame.delta;
    const current = snapshot.document;
    if (delta === undefined || current === undefined || delta.baseRevision !== latestRevision) {
      void refresh();
      return;
    }
    const merged = applyWatchlistDelta(current, delta);
    if (merged === undefined) {
      void refresh();
      return;
    }
    const next: WatchlistDocument = { ...merged, revision: frame.revision };
    latestRevision = frame.revision;
    hydrated = true;
    cache.rememberDocument(cacheKey, { document: next, revision: next.revision, source: frame.source });
    quoteError = false;
    commit({
      status: 'ready',
      document: next,
      source: frame.source,
      lastUpdated: now(),
      stale: frame.source !== 'file',
      error: undefined,
      refreshing: false,
    });
  }

  /** 接上变更推送；失败时保持轮询，并安排延迟重连。 */
  const startChanges = (): void => {
    const stream = options.changesStream;
    if (disposed || !visible || stream === undefined || stopChangesStream !== undefined) return;
    stopTimer();
    /*
     * 订阅可能在返回之前就报 down（端口没装 / 订阅抛错）。把它记成局部状态，
     * 等句柄拿到之后再收尾，否则后面的赋值会把 down 又盖回「已连上」。
     */
    let downDuringSubscribe = false;
    const handle = stream.subscribe((frame) => {
      if (!disposed) applyDocumentFrame(frame);
    }, (status) => {
      if (disposed) return;
      if (status === 'down') {
        downDuringSubscribe = true;
        stopChangesStream?.();
        stopChangesStream = undefined;
        changesDown = true;
        schedule();
        scheduleChangesRetry();
        return;
      }
      downDuringSubscribe = false;
      changesDown = false;
      stopTimer();
    });
    stopChangesStream = handle;
    if (downDuringSubscribe) {
      handle();
      stopChangesStream = undefined;
      changesDown = true;
      schedule();
      scheduleChangesRetry();
      return;
    }
    changesDown = false;
    stopTimer();
  };

  /** 一次轮询:刷新文档(与行情)后再安排下一次。 */
  const tick = async (): Promise<void> => {
    await refresh();
    schedule();
  };

  /** 把一帧报价并进 Map（HTTP 与订阅两条路共用同一段落盘逻辑）。 */
  /**
   * 推送帧只带价格字段；`spark`/均价是 HTTP 快照里的慢字段，别让一帧价格把它们冲掉。
   * @param incoming - 新报价。
   * @param previous - 同 id 的上一份报价。
   * @returns 合并后的报价。
   */
  const utcDayOf = (time: number | undefined): number | undefined => (
    typeof time === 'number' && Number.isFinite(time) ? Math.floor(time / 86_400_000) : undefined
  );
  const keepSlowFields = (incoming: WatchlistQuote, previous: WatchlistQuote | undefined): WatchlistQuote => {
    if (previous === undefined) return incoming;
    const incomingDay = utcDayOf(incoming.asOf) ?? utcDayOf(incoming.fetchedAt);
    const previousDay = utcDayOf(previous.asOf) ?? utcDayOf(previous.fetchedAt);
    const dayChanged = incomingDay !== undefined && previousDay !== undefined && incomingDay !== previousDay;
    // 分时的 spark 是「本场」的；行情只推价格时,它跟开高低一样不能跨交易日保留。
    // 连续市场的 250 根 1 分钟线本来就是跨日滚动的,不能跟着 UTC 日界一起清掉。
    const carrySpark = !(dayChanged && previous.sparkAxis !== undefined);
    const carryDayFacts = !dayChanged;
    const merged: WatchlistQuote = {
      ...incoming,
      ...(carrySpark && incoming.spark === undefined && previous.spark !== undefined ? { spark: previous.spark } : {}),
      ...(carrySpark && incoming.sparkInterval === undefined && previous.sparkInterval !== undefined ? { sparkInterval: previous.sparkInterval } : {}),
      ...(carrySpark && incoming.sparkAverage === undefined && previous.sparkAverage !== undefined ? { sparkAverage: previous.sparkAverage } : {}),
      ...(carrySpark && incoming.sparkVolume === undefined && previous.sparkVolume !== undefined ? { sparkVolume: previous.sparkVolume } : {}),
      ...(carrySpark && incoming.sparkTimes === undefined && previous.sparkTimes !== undefined ? { sparkTimes: previous.sparkTimes } : {}),
      ...(carrySpark && incoming.sparkAxis === undefined && previous.sparkAxis !== undefined ? { sparkAxis: previous.sparkAxis } : {}),
      // 推送切面不一定带开高低；同一交易日内保留慢字段快照里的当日事实。
      ...(carryDayFacts && incoming.open === undefined && previous.open !== undefined ? { open: previous.open } : {}),
      ...(carryDayFacts && incoming.high === undefined && previous.high !== undefined ? { high: previous.high } : {}),
      ...(carryDayFacts && incoming.low === undefined && previous.low !== undefined ? { low: previous.low } : {}),
    };
    /*
     * 一帧价格跑得比慢字段快时,现价可以越过上一份开高低快照。这里按现价把
     * high/low 单调补齐,避免卡头反复出现「现价高于最高价」；开盘价不能靠现价推。
     */
    if (!Number.isFinite(merged.price)) return merged;
    const price = merged.price as number;
    return {
      ...merged,
      ...(merged.high === undefined ? {} : { high: Math.max(merged.high, price) }),
      ...(merged.low === undefined ? {} : { low: Math.min(merged.low, price) }),
    };
  };

  /** 行情 Map 最多留多少行：超过时先丢不在当前可见窗口里的最旧行。 */
  const QUOTES_MAX_ROWS = 500;

  const boundQuotes = (next: Map<string, WatchlistQuote>): Map<string, WatchlistQuote> => {
    if (next.size <= QUOTES_MAX_ROWS) return next;
    const visible = new Set(visibleRows.map((row) => instrumentRefKey(row)));
    for (const id of next.keys()) {
      if (next.size <= QUOTES_MAX_ROWS) break;
      if (!visible.has(id)) next.delete(id);
    }
    return next;
  };

  const applyQuotes = (incoming: readonly WatchlistQuote[]): void => {
    const at = now();
    /*
     * 只在还没有增量序号时初始化。HTTP 慢字段快照（spark）会在增量流中途到达，
     * 把序号重置成 0 会让下一帧 delta 被误判为漏帧，整条订阅白重订一次。
     */
    if (lastQuoteSeq === undefined) lastQuoteSeq = 0;
    const gapMs = lastQuoteAt === 0 ? undefined : at - lastQuoteAt;
    lastQuoteAt = at;
    const recovered = quoteError;
    quoteError = false;
    const next = new Map(quotes);
    for (const quote of incoming) next.set(quote.key, keepSlowFields(quote, quotes.get(quote.key)));
    quotes = boundQuotes(next);
    cache.rememberQuotes(quotesKey, [...quotes.values()]);
    commit({
      lastUpdated: at,
      ...(gapMs === undefined ? {} : { quoteGapMs: gapMs }),
      stale: incoming.some((quote) => quote.stale),
      ...(recovered ? { error: undefined } : {}),
    });
  };

  /**
   * 应用一帧行情增量。
   *
   * `base` 与上一帧 seq 不等 = 中间漏了帧：停掉当前订阅重订，拿新身份的首帧完整帧。
   * 空增量只推进时间与新鲜度，不改 Map、不写缓存。
   */
  const applyQuotesDelta = (delta: QuotesDeltaFrame): void => {
    if (lastQuoteSeq === undefined || delta.base !== lastQuoteSeq) {
      stopQuotes();
      syncQuotes();
      return;
    }
    lastQuoteSeq = delta.seq;
    const at = now();
    const gapMs = lastQuoteAt === 0 ? undefined : at - lastQuoteAt;
    lastQuoteAt = at;
    const recovered = quoteError;
    quoteError = false;
    if (delta.upsert.length === 0) {
      // 空帧只推进新鲜度时钟；一秒内的连续空帧合并成一次，避免整页反复重画。
      if (at - lastEmptyCommitAt < 1_000 && !recovered) return;
      lastEmptyCommitAt = at;
      commit({
        lastUpdated: at,
        ...(gapMs === undefined ? {} : { quoteGapMs: gapMs }),
        ...(recovered ? { error: undefined } : {}),
      });
      return;
    }
    const next = new Map(quotes);
    for (const quote of delta.upsert) next.set(quote.key, keepSlowFields(quote, quotes.get(quote.key)));
    quotes = boundQuotes(next);
    cache.rememberQuotes(quotesKey, [...quotes.values()]);
    commit({
      lastUpdated: at,
      ...(gapMs === undefined ? {} : { quoteGapMs: gapMs }),
      stale: [...next.values()].some((quote) => quote.stale),
      ...(recovered ? { error: undefined } : {}),
    });
  };

  /** 停掉报价订阅（不释放订阅身份之外的东西；重订会重新申请）。 */
  const stopQuotes = (): void => {
    stopQuotesStream?.();
    stopQuotesStream = undefined;
    quotesStreamKey = '';
    lastQuoteSeq = undefined;
  };

  /**
   * 如果 store 建立时缓存还没写进来，第一次需要行情时再读一次。
   *
   * 真实首屏通常在创建时就命中缓存；这里兜住「另一个表面先写缓存、本表面后挂载」
   * 以及 e2e 在挂载后播种缓存的时序。
   */
  const hydrateQuotesFromCache = (): void => {
    if (quotes.size > 0) return;
    const seeded = cache.quotes(quotesKey);
    if (seeded === undefined) return;
    const next = new Map<string, WatchlistQuote>();
    for (const quote of seeded.quotes) next.set(quote.key, quote);
    quotes = next;
    lastQuoteAt = seeded.at;
    commit({ lastUpdated: seeded.at });
  };

  /** 从历史库补首帧缺的 spark；只补一次，且不覆盖已经到达的新帧。 */
  let sparkHydrationStarted = false;
  const hydrateSparksFromHistory = (): void => {
    if (sparkHydrationStarted || watchlistHistory() === undefined) return;
    const missing = [...quotes.values()].filter((quote) => quote.spark === undefined);
    if (missing.length === 0) return;
    sparkHydrationStarted = true;
    void hydrateSparks(missing).then((patched) => {
      if (disposed) return;
      let changed = false;
      const next = new Map(quotes);
      for (const quote of patched) {
        if (quote.spark === undefined) continue;
        const current = quotes.get(quote.key);
        if (current === undefined || current.spark !== undefined) continue;
        next.set(quote.key, quote);
        changed = true;
      }
      if (!changed) {
        sparkHydrationStarted = false;
        return;
      }
      quotes = next;
      commit({});
    }).catch(() => { sparkHydrationStarted = false; /* 补不到就少一条走势列 */ });
  };

  /**
   * 让报价订阅跟上「可见窗口 + 节奏 + 作用域」。
   *
   * 订阅路径上不再有本地轮询：节奏归宿主（`refreshSec` 只是下限）。只有订阅
   * 不可用（旧核心/没有 socket 载体）或它进了终态时，才回到 `api.quotes` 的防抖轮询。
   */
  const syncQuotes = (): void => {
    hydrateQuotesFromCache();
    hydrateSparksFromHistory();
    const stream = options.quotesStream;
    if (disposed || !visible) {
      stopQuotes();
      return;
    }
    const rows = normalizeRows(visibleRows);
    if (rows.length === 0) {
      stopQuotes();
      return;
    }
    const fields = [...new Set(visibleFields)].sort();
    const fallback = stream === undefined || quotesStreamUnavailable || quotesStreamDown;
    if (fallback) {
      /*
       * 退回 HTTP 时自己排节奏:文档有变更推送时 `schedule()` 不会跑,只发一次
       * 快照的话价格就停在那一刻。同一窗口不重启(重复的 setQuotesVisible 很常见)。
       */
      const fallbackKey = [
        String(refreshSec),
        scope,
        rows.map((row) => instrumentRefKey(row)).join(','),
        fields.join(','),
      ].join('\u0000');
      if (fallbackActive && quotesFallbackKey === fallbackKey) return;
      fallbackActive = true;
      quotesFallbackKey = fallbackKey;
      stopQuotes();
      startFallbackPoll();
      return;
    }
    fallbackActive = false;
    quotesFallbackKey = '';
    const key = [
      String(refreshSec),
      scope,
      rows.map((row) => instrumentRefKey(row)).join(','),
      fields.join(','),
    ].join('\u0000');
    if (key === quotesStreamKey && stopQuotesStream !== undefined) return;
    stopQuotes();
    /*
     * 推送面只给价格；`spark`/均价来自 HTTP 批量报价（慢字段）。可见列要 spark 时，
     * 每个窗口补一次 HTTP 快照，推送帧继续负责价格；不是轮询。
     */
    if (fields.includes('spark')) void fetchQuotes(false, true);
    /** 这条订阅有没有交过帧:首个帧之前的报错等于「推送面给不出价格」。 */
    let delivered = false;
    let failedBeforeFirst = false;
    const stop = stream.subscribe(
      { rows, fields, refreshSec },
      (incoming) => { delivered = true; if (!disposed) applyQuotes(incoming); },
      (error) => {
        if (disposed) return;
        // 行情失败不该把已有文档压成 error：表继续显示，状态行说明行情不可用。
        quoteError = true;
        commit({ error: { code: error.code, message: error.message, retryable: true }, stale: true });
        if (delivered) return;
        /*
         * 首帧就失败 = 这条推送链路供不了数。退回 HTTP 轮询(与连接层 down 同一条
         * 路):HTTP 批量报价本身能取到价格与 spark,不该让「所有报价源都没有返回」
         * 一直挂在状态行上。
         */
        if (stopQuotesStream === undefined) {
          // 订阅句柄还没交回来:等 subscribe 返回后再收尾。
          failedBeforeFirst = true;
          return;
        }
        quotesStreamDown = true;
        stopQuotes();
        syncQuotes();
      },
      (status) => {
        if (disposed) return;
        if (status !== 'down') return;
        // 连接层放弃了：摘掉订阅并回退 HTTP 轮询（与旧宿主同一条路径）。
        quotesStreamDown = true;
        stopQuotes();
        syncQuotes();
      },
      (delta) => { delivered = true; if (!disposed) applyQuotesDelta(delta); },
    );
    if (stop === undefined) {
      quotesStreamUnavailable = true;
      syncQuotes();
      return;
    }
    if (failedBeforeFirst) {
      quotesStreamDown = true;
      stop();
      syncQuotes();
      return;
    }
    stopQuotesStream = stop;
    quotesStreamKey = key;
  };

  /** 报价是否由推送面负责（那么在流不可用之前一次 HTTP 都不该发）。 */
  const quotesOnStream = (): boolean =>
    options.quotesStream !== undefined && !quotesStreamUnavailable && !quotesStreamDown;

  /** 取当前可见窗口的行情;同一签名不重复请求。 */
  const fetchQuotes = async (force = false, evenOnStream = false): Promise<void> => {
    if (disposed || !visible) return;
    // 推送面在管的时候不发 HTTP；spark 这类慢字段例外（调用方显式 one-shot）。
    if (quotesOnStream() && !evenOnStream) return;
    const targets = normalizeRows(visibleRows);
    if (targets.length === 0) return;
    const fields = [...new Set(visibleFields)].sort();
    const signature = [
      targets.map((target) => instrumentRefKey(target)).join(','),
      fields.join(','),
    ].join('\u0000');
    if (!force && signature === quotesSignature) return;
    quotesSignature = signature;
    const result = await options.api.quotes(scope, targets, fields.length === 0 ? undefined : fields);
    if (disposed) return;
    if (!result.ok) {
      // 行情失败不该把已有文档压成 error:表继续显示,状态行说明行情不可用。
      quoteError = true;
      commit({
        error: { code: result.code, message: result.message, retryable: true },
        stale: true,
      });
      return;
    }
    applyQuotes(result.quotes);
  };

  /** 刷新文档。并发调用共享同一次在途请求。 */
  const refresh = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (inflight !== undefined) return inflight;
    /*
     * 只有首屏(还没有文档)把 refreshing 摆到界面上:后台轮询每 5 秒闪一次
     * 「正在刷新」既会让读屏一直播报,也会让整页多两次重画。
     */
    if (snapshot.document === undefined) commit({ refreshing: true });
    inflight = (async () => {
      const result = await options.api.read(scope);
      if (disposed) return;
      if (!result.ok) {
        quoteError = false;
        commit({
          status: snapshot.document === undefined ? 'unavailable' : 'ready',
          error: { code: result.code, message: result.message, retryable: result.retryable },
          stale: true,
          refreshing: false,
        });
        return;
      }
      const fresh = result.document;
      /*
       * 在途读可能比一次写入更旧(读请求先发、写入后提交):revision 倒退的响应
       * 直接丢掉,不能让旧内容盖掉刚写下的那一份。
       */
      // 缓存里的 revision 不是权威(CAS 只能用读到的):水合前接受更旧的读。
      if (hydrated && fresh.revision < latestRevision) {
        await fetchQuotes(true);
        return;
      }
      latestRevision = fresh.revision;
      hydrated = true;
      cache.rememberDocument(cacheKey, { document: fresh, revision: fresh.revision, source: result.source });
      const previous = snapshot.document;
      const source = result.source;
      const stale = source !== 'file';
      // 内容没变 = 用户看见的东西没变:保留旧引用,整张表不必重建。
      const sameContent = previous !== undefined
        && contentSignatureOf(previous) === contentSignatureOf(fresh);
      const changed = previous === undefined
        || !sameContent
        || snapshot.source !== source
        || snapshot.stale !== stale
        || snapshot.status !== 'ready'
        || snapshot.error !== undefined
        || snapshot.refreshing;
      if (changed) {
        quoteError = false;
        commit({
          status: 'ready',
          document: sameContent ? previous : fresh,
          source,
          lastUpdated: now(),
          stale,
          error: undefined,
          refreshing: false,
        });
      }
      /*
       * 文档没变也要刷行情:价格是另一个时钟(5 秒一轮),与文档 revision 无关。
       */
      await fetchQuotes(true);
    })().finally(() => {
      inflight = undefined;
    });
    return inflight;
  };

  /**
   * 一次写入:带 baseRevision,成功就采用核心返回的文档。
   * @param body - ops/patch/document 之一。
   * @returns 是否成功。
   */
  const write = async (
    build: (document: WatchlistDocument) => WriteBody | undefined,
  ): Promise<boolean> => {
    if (snapshot.document === undefined) return false;
    if (!hydrated) {
      // 等待期间界面上要看得见:这次点击在等首读,不是在发呆。
      commit({ refreshing: true });
      await refresh();
      if (!hydrated) {
        commit({ refreshing: false });
        return false;
      }
    }
    const document = snapshot.document;
    if (document === undefined) return false;
    const body = build(document);
    if (body === undefined) return false;
    commit({ refreshing: true });
    const result = await options.api.write(scope, { baseRevision: latestRevision, ...body });
    if (disposed) return false;
    if (!result.ok) {
      quoteError = false;
      commit({
        refreshing: false,
        error: { code: result.code, message: result.message, retryable: result.code !== 'stale-revision' },
      });
      return false;
    }
    latestRevision = result.document.revision;
    cache.rememberDocument(cacheKey, {
      document: result.document,
      revision: result.document.revision,
      source: 'file',
    });
    quoteError = false;
    commit({
      status: 'ready',
      document: result.document,
      refreshing: false,
      lastUpdated: now(),
      stale: false,
      error: undefined,
    });
    return true;
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    setVisible(next) {
      if (disposed || visible === next) return;
      visible = next;
      commit({ visible: next });
      if (!next) {
        stopTimer();
        stopQuotesTimer();
        fallbackActive = false;
        // 不可见 = 停表也退订：宿主的宽限期会自己收掉上游。
        stopQuotes();
        stopChanges();
        return;
      }
      // 恢复:先接变更推送;接不上才按 refreshSec 轮询。
      startChanges();
      void tick();
      scheduleSync();
    },
    refresh,
    applyDocumentFrame,
    setRefreshSec(seconds) {
      const next = clampRefreshSec(seconds);
      if (next === refreshSec) return;
      refreshSec = next;
      if (visible) schedule();
      scheduleSync();
    },
    add(items) {
      return write(() => ({ ops: [{ kind: 'add', items: items as never }] }));
    },
    remove(itemIds) {
      return write(() => ({ ops: [{ kind: 'remove', itemIds }] }));
    },
    removeInstrument(instrument) {
      return write(() => ({ ops: [{ kind: 'remove-instrument', instrument }] }));
    },
    move(itemIds, groupId) {
      return write(() => ({ ops: [{ kind: 'move', itemIds, groupId }] }));
    },
    async createGroup(name) {
      const trimmed = name.trim();
      if (trimmed === '') return undefined;
      const id = `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const ok = await write((document) => ({
        patch: {
          groups: [...document.groups, { id, name: trimmed, parentId: null, order: document.groups.length }],
        },
      }));
      return ok ? id : undefined;
    },
    pin(itemIds, pinned) {
      return write(() => ({ ops: [{ kind: 'pin', itemIds, pinned }] }));
    },
    setView(view) {
      return write(() => ({ ops: [{ kind: 'view', view }] }));
    },
    patch(build) {
      return write((document) => {
        const patch = build(document);
        return patch === undefined ? undefined : { patch };
      });
    },
    replace(document) {
      return write(() => ({ document }));
    },
    select(itemId) {
      if (snapshot.selected === itemId) return;
      commit({ selected: itemId });
    },
    setQuotesVisible(rows) {
      visibleRows = normalizeRows(rows);
      if (quotes.size > QUOTES_MAX_ROWS) {
        quotes = boundQuotes(new Map(quotes));
        commit({});
      }
      if (!visible || disposed) return;
      // 订阅路径：换一批标的 = 换一条身份，交给宿主归并；回退路径仍是防抖一次。
      scheduleSync();
    },
    setQuotesFields(fields) {
      visibleFields = fields;
      if (!visible || disposed) return;
      scheduleSync();
    },
    dispose() {
      disposed = true;
      stopTimer();
      stopQuotesTimer();
      stopQuotes();
      stopChanges();
      listeners.clear();
    },
  };
}
