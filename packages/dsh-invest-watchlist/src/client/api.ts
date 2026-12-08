// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 核心 `/dsh-invest/watchlist` 的客户端封装。
 *
 * 这里**只做 wire 层**:拼 URL、带会话头、把非 2xx 折成可读结果。业务(重试、
 * 轮询、选中、写冲突提示)在 `store.ts`。客户端从不读文件、从不直连上游行情 ——
 * 自选与行情都只有这一条服务面。
 *
 * @module dsh-invest-watchlist/client/api
 */

import type { WatchlistQuoteTarget,  WatchlistDocument, WatchlistFieldDecl, WatchlistOp, WatchlistQuote } from 'dsh-invest/client/service';

/** 最小 fetch 面(测试注入)。 */
export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

/** 最小请求面。 */
export interface FetchInitLike {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
  readonly signal?: unknown;
}

/** fetch 的结构类型。 */
export type FetchLike = (input: string, init?: FetchInitLike) => Promise<FetchResponseLike>;

/** 自选作用域。 */
export type WatchlistScopeKind = 'workspace' | 'global';

/** 核心 `/sources` 的一条数据源投影(只保留本插件用到的字段)。 */
export interface WatchlistSourceInfo {
  readonly id: string;
  readonly label: { readonly zh: string; readonly en: string };
  readonly assetClass?: string;
  readonly marketType?: string;
  readonly order?: number;
  /** 旧 venue / 旧 provider 段；TradingView 导入按它把前缀解析到这条源。 */
  readonly aliases?: readonly string[];
  /**
   * 能取数的源才有的宿主 venue 投影；detail-only 源没有它。
   * `capabilities.enumerate` 决定这条源有没有标的目录。
   */
  readonly venue?: {
    readonly capabilities?: { readonly enumerate: boolean };
    readonly markets?: readonly string[];
  };
}

/** 宿主目录索引里的一行(wire 形状;只保留自选弹窗用到的字段)。 */
export interface CatalogRowInfo {
  readonly venue: string;
  readonly market?: string;
  readonly ticker: string;
  readonly description?: string;
  readonly type?: string;
  readonly base?: string;
  readonly quote?: string;
  readonly name?: string;
  /** 目录里的交易状态（`trading` / `halted` / `delisted` / `unknown`）。 */
  readonly status?: string;
  /** 目录里的资产类别（`crypto` / `equity` / `etf` …）。 */
  readonly assetClass?: string;
}

/** 预热进度。 */
export interface CatalogWarmInfo {
  readonly running: boolean;
  readonly total: number;
  readonly done: number;
  readonly failed: number;
  readonly pending: number;
  readonly active: number;
  readonly startedAt?: number;
  readonly finishedAt?: number;
  readonly lastError?: string;
  /** 记录过失败的源与最近一次原因;旧宿主不返回这个字段。 */
  readonly failures?: readonly {
    readonly venue: string;
    readonly message: string;
    readonly blocked?: boolean;
  }[];
}

/** 目录索引状态。 */
export interface CatalogIndexInfo {
  readonly available: boolean;
  readonly rows: number;
  readonly venues: readonly { readonly venue: string; readonly rows: number; readonly fetchedAt: number }[];
  readonly updatedAt?: number;
  readonly message?: string;
}

/** 一次目录搜索结果。 */
export type CatalogSearchResult =
  | {
      readonly ok: true;
      readonly q: string;
      readonly rows: readonly CatalogRowInfo[];
      readonly total: number;
      readonly limit: number;
      readonly warming?: CatalogWarmInfo;
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 目录索引状态结果。 */
export type CatalogStatusResult =
  | { readonly ok: true; readonly index: CatalogIndexInfo; readonly warming?: CatalogWarmInfo }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 预热结果。 */
export type CatalogWarmResult =
  | { readonly ok: true; readonly warming: CatalogWarmInfo }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 读文档的结论。 */
export type ReadResult =
  | {
      readonly ok: true;
      readonly document: WatchlistDocument;
      readonly revision: number;
      readonly source: 'file' | 'backup' | 'default';
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly retryable: boolean;
      readonly revision?: number;
    };

/** 写文档的结论。 */
export type WriteResult =
  | { readonly ok: true; readonly document: WatchlistDocument; readonly revision: number }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly revision?: number };

/** 行情结论。 */
export type QuotesResult =
  | { readonly ok: true; readonly quotes: readonly WatchlistQuote[] }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** API 依赖。 */
export interface WatchlistApiOptions {
  readonly fetcher: FetchLike;
  /** 当前页面的会话 id(宿主解析工作区用;不是凭据)。 */
  readonly sessionId?: () => string | undefined;
  /**
   * 当前工作区的绝对路径。
   *
   * 会话服务在部分部署(桌面端)拿不到会话的 cwd,core 的解析器会退回
   * `process.cwd()` —— 那是 home,不是用户在看的工作区。客户端从会话列表/绑定
   * 拿到路径后随请求带过去,Host 才不会读错文件。
   */
  readonly workspace?: () => string | undefined;
  /** 路由前缀(测试可覆盖)。 */
  readonly basePath?: string;
}

/** 客户端 API。 */
export interface WatchlistApi {
  /**
   * 从**宿主**读某个 venue 的标的目录。
   *
   * 「前端不取数」之后,浏览器不再直连交易所:代理、gzip、24 小时目录缓存与计量
   * 都在宿主那一侧(`/dsh-invest/data/:venue/symbols`)。
   * @param venue - venue id(设置里的源 id)。
   * @returns 目录行;失败时抛错(调用方自行降级)。
   */
  symbols(venue: string): Promise<ReadonlyArray<{ ticker: string; market?: string; description?: string; type?: string }>>;
  /**
   * 从**宿主**读某个 venue 的 24 小时快照(价 / 涨跌幅 / 成交额)。
   * @param venue - venue id。
   * @returns 快照行;失败时抛错。
   */
  tickers(venue: string): Promise<ReadonlyArray<{ ticker: string; price: number; changePct?: number; quoteVolume?: number }>>;
  /**
   * 宿主目录索引的搜索(一次查询,不逐源拉)。
   *
   * 空串与有查询走同一份稳定顺序,`offset` 就是翻页游标 —— 打开弹窗时先取
   * 第 0 页,用户滚到底再按 `offset + 已取行数` 取下一页。
   * @param q - 搜索词;空串表示浏览全部标的。
   * @param limit - 最多几行。
   * @param offset - 跳过多少行(默认 0)。
   * @param venues - 只在这些源里搜(资产类别 tab);`undefined` = 全部。
   */
  catalogSearch(
    q: string,
    limit?: number,
    offset?: number,
    venues?: readonly string[],
  ): Promise<CatalogSearchResult>;
  /** 目录索引状态与预热进度。 */
  catalogStatus(): Promise<CatalogStatusResult>;
  /** 按需预热一批 venue(立即返回,后台写索引)。 */
  catalogWarm(venues: readonly string[], force?: boolean): Promise<CatalogWarmResult>;
  read(scope: WatchlistScopeKind): Promise<ReadResult>;
  write(scope: WatchlistScopeKind, body: {
    readonly baseRevision: number;
    readonly ops?: readonly WatchlistOp[];
    readonly patch?: Record<string, unknown>;
    readonly document?: WatchlistDocument;
  }): Promise<WriteResult>;
  /**
   * 批量报价。`targets` 是结构化标的(venue/ticker/market)。
   */
  quotes(scope: WatchlistScopeKind, targets: readonly WatchlistQuoteTarget[], fields?: readonly string[]): Promise<QuotesResult>;
  /** 宿主能提供的自选字段目录；失败时抛错(调用方降级为不显示目录列)。 */
  fields(): Promise<readonly WatchlistFieldDecl[]>;
}

/** 字段目录行形状。 */
function isFieldDecl(value: unknown): value is WatchlistFieldDecl {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as { id?: unknown; kind?: unknown };
  return typeof row.id === 'string' && row.id !== ''
    && (row.kind === 'price' || row.kind === 'percent' || row.kind === 'ratio' || row.kind === 'number');
}

/** 从响应体里取一句可读错误。 */
function messageOf(payload: unknown, fallback: string): string {
  if (typeof payload === 'object' && payload !== null) {
    const message = (payload as { message?: unknown }).message;
    if (typeof message === 'string' && message !== '') return message;
  }
  return fallback;
}

/** 从响应体里取失败码。 */
function codeOf(payload: unknown, fallback: string): string {
  if (typeof payload === 'object' && payload !== null) {
    const code = (payload as { code?: unknown }).code;
    if (typeof code === 'string' && code !== '') return code;
  }
  return fallback;
}

/** 从响应体里取 revision(冲突时有用)。 */
function revisionOf(payload: unknown): number | undefined {
  if (typeof payload === 'object' && payload !== null) {
    const revision = (payload as { revision?: unknown }).revision;
    if (typeof revision === 'number' && Number.isFinite(revision)) return revision;
  }
  return undefined;
}

/** 与核心 `shared/session.ts` 的 `enc:` 前缀一致:请求头只接受 ISO-8859-1。 */
export function workspaceHeader(value: string): string {
  return /^[\x20-\x7E]*$/.test(value) ? value : `enc:${encodeURIComponent(value)}`;
}

/**
 * 造一个客户端 API。
 * @param options - fetch、会话与路由前缀。
 * @returns API。
 */
export function createWatchlistApi(options: WatchlistApiOptions): WatchlistApi {
  const base = options.basePath ?? '/dsh-invest/watchlist';
  const headersOf = (extra: Record<string, string> = {}): Record<string, string> => {
    const sessionId = options.sessionId?.();
    const workspace = options.workspace?.();
    return {
      ...extra,
      ...(sessionId === undefined || sessionId === '' ? {} : { 'x-dsh-invest-session': sessionId }),
      ...(workspace === undefined || workspace === '' ? {} : { 'x-dsh-invest-workspace': workspaceHeader(workspace) }),
    };
  };
  const query = (scope: WatchlistScopeKind, extra = ''): string =>
    `${base}${extra}${scope === 'global' ? (extra.includes('?') ? '&' : '?') + 'scope=global' : ''}`;

  /** 统一发请求并把网络异常折成结果。 */
  const send = async (url: string, init?: FetchInitLike): Promise<
    { ok: true; payload: unknown } | { ok: false; status: number; payload: unknown }
  > => {
    try {
      const response = await options.fetcher(url, init);
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      return response.ok ? { ok: true, payload } : { ok: false, status: response.status, payload };
    } catch (error) {
      return { ok: false, status: 0, payload: { message: String(error) } };
    }
  };

  return {
    async catalogSearch(q, limit, offset, venues) {
      const params = new URLSearchParams({ q });
      if (limit !== undefined) params.set('limit', String(limit));
      if (offset !== undefined && offset > 0) params.set('offset', String(offset));
      // 显式空列表要发 `venues=`(空集),不能因为 join 成空串就当成「不传」。
      if (venues !== undefined) params.set('venues', venues.join(','));
      const response = await send(`/dsh-invest/catalog/search?${params.toString()}`, {
        headers: headersOf({ accept: 'application/json' }),
      });
      if (!response.ok) {
        return {
          ok: false,
          code: codeOf(response.payload, 'unavailable'),
          message: messageOf(response.payload, `搜索标的目录失败(HTTP ${response.status})`),
        };
      }
      const payload = response.payload as {
        q?: unknown; rows?: unknown; total?: unknown; limit?: unknown; warming?: unknown;
      };
      if (!Array.isArray(payload?.rows)) {
        return { ok: false, code: 'invalid-response', message: '核心返回的目录搜索结果形状不对' };
      }
      return {
        ok: true,
        q: typeof payload.q === 'string' ? payload.q : q,
        rows: payload.rows as CatalogRowInfo[],
        total: typeof payload.total === 'number' ? payload.total : payload.rows.length,
        limit: typeof payload.limit === 'number' ? payload.limit : (limit ?? payload.rows.length),
        ...(typeof payload.warming === 'object' && payload.warming !== null
          ? { warming: payload.warming as CatalogWarmInfo }
          : {}),
      };
    },

    async catalogStatus() {
      const response = await send('/dsh-invest/catalog/status', {
        headers: headersOf({ accept: 'application/json' }),
      });
      if (!response.ok) {
        return {
          ok: false,
          code: codeOf(response.payload, 'unavailable'),
          message: messageOf(response.payload, `读取目录索引状态失败(HTTP ${response.status})`),
        };
      }
      const payload = response.payload as { index?: unknown; warming?: unknown };
      if (typeof payload?.index !== 'object' || payload.index === null) {
        return { ok: false, code: 'invalid-response', message: '核心返回的目录索引状态形状不对' };
      }
      return {
        ok: true,
        index: payload.index as CatalogIndexInfo,
        ...(typeof payload.warming === 'object' && payload.warming !== null
          ? { warming: payload.warming as CatalogWarmInfo }
          : {}),
      };
    },

    async catalogWarm(venues, force = false) {
      const params = new URLSearchParams({ venues: venues.join(',') });
      if (force) params.set('force', '1');
      const response = await send(`/dsh-invest/catalog/warm?${params.toString()}`, {
        method: 'POST',
        headers: headersOf({ accept: 'application/json' }),
      });
      if (!response.ok) {
        return {
          ok: false,
          code: codeOf(response.payload, 'unavailable'),
          message: messageOf(response.payload, `启动目录预热失败(HTTP ${response.status})`),
        };
      }
      const payload = response.payload as { warming?: unknown };
      if (typeof payload?.warming !== 'object' || payload.warming === null) {
        return { ok: false, code: 'invalid-response', message: '核心返回的预热状态形状不对' };
      }
      return { ok: true, warming: payload.warming as CatalogWarmInfo };
    },

    async fields() {
      const response = await send('/dsh-invest/watchlist/fields', {
        method: 'GET',
        headers: headersOf({ accept: 'application/json' }),
      });
      if (!response.ok) throw new Error(messageOf(response.payload, `读取字段目录失败(HTTP ${response.status})`));
      const payload = response.payload as { fields?: unknown };
      return Array.isArray(payload?.fields) ? payload.fields.filter(isFieldDecl) : [];
    },

    async read(scope) {
      const response = await send(query(scope), { method: 'GET', headers: headersOf() });
      if (!response.ok) {
        return {
          ok: false,
          code: codeOf(response.payload, 'network'),
          message: messageOf(response.payload, `读取自选失败(HTTP ${response.status})`),
          retryable: response.status === 0 || response.status >= 500,
        };
      }
      const payload = response.payload as {
        document?: unknown;
        revision?: unknown;
        source?: unknown;
      };
      if (typeof payload?.document !== 'object' || payload.document === null) {
        return { ok: false, code: 'invalid-response', message: '核心返回的自选文档形状不对', retryable: true };
      }
      const source = payload.source === 'backup' || payload.source === 'default' ? payload.source : 'file';
      const revision = typeof payload.revision === 'number'
        ? payload.revision
        : (payload.document as { revision?: number }).revision ?? 0;
      return { ok: true, document: payload.document as WatchlistDocument, revision, source };
    },

    async write(scope, body) {
      const response = await send(query(scope), {
        method: 'PUT',
        headers: headersOf({ 'content-type': 'application/json' }),
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        return {
          ok: false,
          code: codeOf(response.payload, 'network'),
          message: messageOf(response.payload, `写入自选失败(HTTP ${response.status})`),
          ...(revisionOf(response.payload) === undefined ? {} : { revision: revisionOf(response.payload) }),
        };
      }
      const payload = response.payload as { document?: unknown; revision?: unknown };
      if (typeof payload?.document !== 'object' || payload.document === null) {
        return { ok: false, code: 'invalid-response', message: '核心返回的自选文档形状不对' };
      }
      return {
        ok: true,
        document: payload.document as WatchlistDocument,
        revision: typeof payload.revision === 'number'
          ? payload.revision
          : (payload.document as { revision?: number }).revision ?? 0,
      };
    },

    async quotes(scope, targets, fields) {
      if (targets.length === 0) return { ok: true, quotes: [] };
      const response = await send(query(scope, '/quotes'), {
        method: 'POST',
        headers: headersOf({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          targets: targets.map((target) => ({
            venue: target.venue,
            ticker: target.ticker,
            ...(target.market === undefined ? {} : { market: target.market }),
          })),
          ...(fields === undefined || fields.length === 0 ? {} : { fields }),
        }),
      });
      if (!response.ok) {
        return {
          ok: false,
          code: codeOf(response.payload, 'network'),
          message: messageOf(response.payload, `读取行情失败(HTTP ${response.status})`),
        };
      }
      const payload = response.payload as { quotes?: unknown };
      if (!Array.isArray(payload?.quotes)) {
        return { ok: false, code: 'invalid-response', message: '核心返回的行情形状不对' };
      }
      return { ok: true, quotes: payload.quotes as readonly WatchlistQuote[] };
    },

    async symbols(venue) {
      // 宿主路由的目录形状:`{ symbols: [{ ticker, market?, description, type }] }`。
      const response = await send(
        `/dsh-invest/data/${encodeURIComponent(venue)}/symbols`,
        { headers: headersOf({ accept: 'application/json' }) },
      );
      if (!response.ok) {
        throw new Error(messageOf(response.payload, `读取标的目录失败(HTTP ${response.status})`));
      }
      const rows = (response.payload as { symbols?: unknown })?.symbols;
      if (!Array.isArray(rows)) throw new Error('标的目录形状不对');
      return rows.flatMap((row): Array<{ ticker: string; market?: string; description?: string; type?: string }> => {
        if (typeof row !== 'object' || row === null) return [];
        const item = row as Record<string, unknown>;
        const ticker = typeof item['ticker'] === 'string' ? item['ticker'].trim() : '';
        if (ticker === '') return [];
        return [{
          ticker,
          ...(typeof item['market'] === 'string' && item['market'].trim() !== ''
            ? { market: item['market'].trim() }
            : {}),
          ...(typeof item['description'] === 'string' ? { description: item['description'] } : {}),
          ...(typeof item['type'] === 'string' ? { type: item['type'] } : {}),
        }];
      });
    },

    async tickers(venue) {
      const response = await send(
        `/dsh-invest/data/${encodeURIComponent(venue)}/tickers`,
        { headers: headersOf({ accept: 'application/json' }) },
      );
      if (!response.ok) {
        throw new Error(messageOf(response.payload, `读取 24 小时快照失败(HTTP ${response.status})`));
      }
      const rows = (response.payload as { tickers?: unknown })?.tickers;
      if (!Array.isArray(rows)) throw new Error('24 小时快照形状不对');
      return rows.flatMap((row): Array<{ ticker: string; price: number; changePct?: number; quoteVolume?: number }> => {
        if (typeof row !== 'object' || row === null) return [];
        const item = row as Record<string, unknown>;
        const ticker = typeof item['ticker'] === 'string' ? item['ticker'] : '';
        const price = Number(item['price']);
        if (ticker === '' || !Number.isFinite(price)) return [];
        const pct = Number(item['changePct']);
        const volume = Number(item['quoteVolume']);
        return [{
          ticker,
          price,
          ...(Number.isFinite(pct) ? { changePct: pct } : {}),
          ...(Number.isFinite(volume) ? { quoteVolume: volume } : {}),
        }];
      });
    },
  };
}
