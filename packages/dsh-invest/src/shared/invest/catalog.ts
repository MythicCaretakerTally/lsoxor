// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的目录（catalog）的双半共享契约。
 *
 * 目录是**缓存平面**：一个 `slot = venue × market` 同一时刻只有一份 active
 * generation；provider 只负责把上游读成 `CatalogRow`，持久化/轮转/选择都在宿主。
 *
 * @module dsh-invest/shared/invest/catalog
 */

import type { LocalizedText } from '../locale.ts';
import type { AssetClass } from '../market/ids.ts';
import type { EgressPort } from './manifest.ts';

/** 目录行可以提供的字段。`needs` / `provides` 用它做硬过滤。 */
export const CATALOG_FIELDS = [
  'ticker',
  'name',
  'description',
  'base',
  'quote',
  'assetClass',
  'type',
  'status',
  'mintick',
  'price',
  'marketCap',
  'floatMarketCap',
  'turnover',
  'volume',
  'changePct',
  'event',
] as const;

export type CatalogField = (typeof CATALOG_FIELDS)[number];

/** 标的交易状态。上游词表由适配器归一到这里。 */
export const CATALOG_STATUSES = ['trading', 'halted', 'delisted', 'unknown'] as const;

export type CatalogInstrumentStatus = (typeof CATALOG_STATUSES)[number];

/** 一个 slot 当前处于哪一个可见状态。 */
export type CatalogState = 'active' | 'stale' | 'degraded' | 'refreshing' | 'failed';

/** 目录读取失败码；配置/凭据类错误不会自动重试。 */
export type CatalogErrorCode =
  | 'rate-limited'
  | 'not-covered'
  | 'unconfigured'
  | 'unauthorized'
  | 'forbidden'
  | 'bad-args'
  | 'upstream-error'
  | 'malformed';

/**
 * 重试不会变好的错误码。
 *
 * 缺 token、token 无效、token 没权限、源本来就不覆盖这个市场：这些要等用户改配置、
 * 换 token 或 provider 升级，自动轮询只会反复撞同一面墙。
 */
export const CATALOG_BLOCKING_ERROR_CODES = [
  'unconfigured',
  'unauthorized',
  'forbidden',
  'not-covered',
  'bad-args',
] as const;

/**
 * 这个错误码是否应该暂停自动刷新。
 * @param code - 目录错误码。
 * @returns 属于配置/权限类时为 true。
 */
export function isCatalogBlockingError(code: string | undefined): boolean {
  return code !== undefined
    && (CATALOG_BLOCKING_ERROR_CODES as readonly string[]).includes(code);
}

/** 标准化后的目录行。 */
export interface CatalogRow {
  readonly ticker: string;
  readonly market: string;
  readonly name?: string;
  readonly description?: string;
  readonly base?: string;
  readonly quote?: string;
  readonly assetClass: AssetClass;
  readonly type?: string;
  readonly status?: CatalogInstrumentStatus;
  readonly mintick?: number;
  /** 预测市场的事件价格；股票/ETF 是上游的最新价。 */
  readonly price?: number;
  /**
   * 总市值（上游的计价币种，基本单位：元/美元/港元…）。
   *
   * 只用于同一市场内的展示排序，不跨币种换算；不同源的数值单位由 provider
   * 归一后再写进来（腾讯的「亿元」要乘 1e8）。
   */
  readonly marketCap?: number;
  /** 流通市值；单位同 {@link marketCap}。 */
  readonly floatMarketCap?: number;
  /** 成交额（基本单位）。 */
  readonly turnover?: number;
  /** 成交量（上游口径：A 股为手，其余为股）。 */
  readonly volume?: number;
  /** 涨跌幅（百分数，`1.89` 表示 +1.89%）。 */
  readonly changePct?: number;
  readonly eventId?: string;
  readonly eventTitle?: string;
  readonly outcomeIndex?: number;
}

/** 目录刷新的基础周期。`week` / `month` 落在该周期最后一个交易日收盘后。 */
export type CatalogPeriod = 'day' | 'week' | 'month';

/** 刷新节奏。`daily` 的 `close` 是交易所当地 `HH:MM`。 */
export type CatalogCadence =
  | { readonly kind: 'static' }
  | { readonly kind: 'demand' }
  | { readonly kind: 'interval'; readonly softTtlMs: number }
  | {
      readonly kind: 'daily';
      readonly close: string;
      readonly delayMs: number;
      readonly timezone: string;
      /** 基础周期；缺省 `day`。 */
      readonly period?: CatalogPeriod;
      /** 额外休市日（`YYYY-MM-DD`，按 timezone 的当地日期）；周末默认休市。 */
      readonly holidays?: readonly string[];
    };

/** 过期与保留。 */
export interface CatalogRetention {
  /** 到期触发刷新，但仍算新鲜。 */
  readonly softTtlMs: number;
  /** 超过它响应必须带 `stale`。 */
  readonly hardTtlMs: number;
  /** 冷库保留的总代数。 */
  readonly keepGenerations: number;
}

/** 多源字段裁决。overlay 只能补空字段。 */
export type CatalogMergePolicy =
  | { readonly mode: 'single' }
  | {
      readonly mode: 'overlay';
      readonly fieldOrder: Partial<Record<CatalogField, readonly string[]>>;
      readonly allowAdd?: boolean;
    };

/** 一个 slot 的声明。 */
export interface CatalogSlotDecl {
  readonly id: string;
  readonly venue: string;
  readonly market: string;
  /** 这个 slot 的品种类别；随市场声明走，缺省沿用 venue 的 assetClass。 */
  readonly assetClass?: AssetClass;
  readonly title: LocalizedText;
  readonly version: number;
  readonly needs: readonly CatalogField[];
  readonly cadence: CatalogCadence;
  readonly retention: CatalogRetention;
  readonly merge: CatalogMergePolicy;
  /** 调度分组：同一上游交易所的多个源共享刷新窗口与并发预算。 */
  readonly group?: string;
  /** 基础刷新间隔下限。 */
  readonly minRefreshIntervalMs?: number;
  /** 内容长期未变时，两次刷新之间的绝对上限。缺省 30 天。 */
  readonly maxRefreshGapMs?: number;
  readonly limits: {
    readonly maxRows: number;
    readonly maxBytes: number;
    readonly allowEmpty?: boolean;
    readonly minRows?: number;
  };
  /** 整次读取的超时(毫秒)。缺省用协调器的值;分页很深的目录要自己声明更大的数。 */
  readonly timeoutMs?: number;
}

/** 一个 generation 的参与源。 */
export interface CatalogContributor {
  readonly source: string;
  readonly rows: number;
  readonly asOf: number;
}

/** 一条目录错误（诊断/事件用）。 */
export interface CatalogError {
  readonly code: string;
  readonly message: string;
  readonly at: number;
}

/** 一个 slot 的对外状态。 */
export interface CatalogSlotState {
  readonly id: string;
  readonly venue: string;
  readonly market: string;
  /** 这个 slot 的品种类别；来自当前注册的声明，provider 不在时缺席。 */
  readonly assetClass?: AssetClass;
  readonly generation: number;
  readonly previousGeneration?: number;
  readonly source: string;
  readonly contributors: readonly CatalogContributor[];
  /** 上游数据的时刻，不是写入索引的时刻。 */
  readonly asOf: number;
  readonly indexedAt: number;
  readonly rows: number;
  readonly bytes: number;
  readonly digest: string;
  readonly state: CatalogState;
  readonly stale: boolean;
  readonly missing: readonly CatalogField[];
  readonly nextRefreshAt?: number;
  readonly hardDeadlineAt?: number;
  readonly lastError?: CatalogError;
  /** 连续失败次数；成功一次清零。 */
  readonly failures?: number;
  /** 连续几代内容没有变化；成功提交时递增，内容变化时归零。 */
  readonly unchangedStreak?: number;
  /** 配置/权限类错误，自动刷新已暂停；下一次只在配置变化或手动刷新时尝试。 */
  readonly blocked?: boolean;
}

/** 一个 slot 的对外摘要：声明（标题/品种）与持久状态（行数/状态）合在一起。 */
export interface CatalogSlotSummary {
  readonly id: string;
  readonly venue: string;
  readonly market: string;
  readonly title: LocalizedText;
  readonly assetClass?: AssetClass;
  readonly rows: number;
  /** 还没拉过时 `idle`；其余是持久状态。 */
  readonly state: CatalogState | 'idle';
  readonly stale: boolean;
}

/** text2sql 查询返回的一行：目录行 + 落自选条目需要的 venue。 */
export interface CatalogScreenRow extends CatalogRow {
  readonly venue: string;
}

/** text2sql 的一次执行结果；`truncated` 表示触到了行数上限。 */
export interface CatalogScreenResult {
  readonly rows: readonly CatalogScreenRow[];
  readonly truncated: boolean;
}

/** 目录行的一次读取上下文。 */
export interface CatalogReadContext {
  readonly slot: CatalogSlotDecl;
  readonly port: EgressPort;
  readonly signal: AbortSignal;
  readonly now: number;
  readonly workspace?: string;
}

/** 一次上游读取：分页流 + 上游 asOf。 */
export interface CatalogFeed {
  readonly asOf: number;
  readonly sourceVersion?: string;
  readonly rows: AsyncIterable<readonly CatalogRow[]>;
}

/** 一个候选源。 */
export interface CatalogSource {
  readonly id: string;
  readonly slot: string;
  readonly provides: readonly CatalogField[];
  readonly cost: 'local' | 'network';
  /** 先验顺序；只在 utility 相同时用。 */
  readonly priority: number;
  available?(): boolean | Promise<boolean>;
  supports?(slot: CatalogSlotDecl): boolean;
  read(ctx: CatalogReadContext): Promise<CatalogFeed>;
  classifyError?(error: unknown): CatalogErrorCode | undefined;
}

/** 搜索入参。 */
export interface CatalogSearchQuery {
  readonly q: string;
  readonly limit?: number;
  /** keyset 游标；与 `offset` 二选一。 */
  readonly cursor?: string;
  /** 旧客户端兼容。 */
  readonly offset?: number;
  readonly venues?: readonly string[];
  readonly classes?: readonly AssetClass[];
  /** 市场键（`spot` / `linear-usdt`）；执行会话的票据只该拿到执行器本市场的标的。 */
  readonly market?: string;
}

/** 搜索结果里的一行。 */
export interface CatalogHitRow extends CatalogRow {
  readonly venue: string;
}

/** 一页搜索结果。 */
export interface CatalogPage {
  readonly q: string;
  readonly rows: readonly CatalogHitRow[];
  readonly total: number;
  readonly limit: number;
  readonly revision: number;
  readonly nextCursor?: string;
  readonly staleSlots: readonly string[];
  readonly asOf?: number;
}

/** 单标的查询。 */
export interface CatalogLookup {
  readonly venue: string;
  readonly market?: string;
  readonly ticker: string;
}

export interface CatalogHit {
  readonly row: CatalogHitRow;
  readonly asOf: number;
  readonly stale: boolean;
  readonly generation: number;
}

/** 批量读取过滤器。 */
export interface CatalogFilter {
  readonly status?: CatalogInstrumentStatus;
  readonly assetClass?: AssetClass;
}

/** 一个钉住 generation 的只读句柄。 */
export interface CatalogSnapshot {
  readonly slot: string;
  readonly generation: number;
  readonly asOf: number;
  readonly stale: boolean;
  readonly rows: number;
  readonly digest: string;
  iterate(filter?: CatalogFilter): AsyncIterable<readonly CatalogRow[]>;
}

/** 一个候选源的诊断读数。 */
export interface CatalogSourceReport {
  readonly id: string;
  readonly slot: string;
  readonly utility: number;
  readonly n: number;
  readonly breakerUntil?: number;
  readonly lastError?: CatalogError;
  readonly missing: readonly CatalogField[];
}

/** 全部 slot / 源的诊断。 */
export interface CatalogReport {
  readonly revision: number;
  readonly slots: readonly CatalogSlotState[];
  readonly sources: readonly CatalogSourceReport[];
}

/** 一次显式刷新的受理结果。 */
export interface CatalogRefreshAccepted {
  readonly accepted: readonly string[];
  readonly skipped: readonly { readonly slot: string; readonly reason: string }[];
}

/** 一次 GC 的结果。 */
export interface CatalogGcReport {
  readonly generations: number;
  readonly rows: number;
  readonly bytes: number;
}


/** 目录状态/版本事件（mux `catalog` kind 的载荷）。 */
export type CatalogEvent =
  | {
      readonly type: 'slot';
      readonly slot: string;
      readonly state: CatalogState;
      readonly generation?: number;
      readonly asOf?: number;
      readonly rows?: number;
      readonly progress?: number;
      readonly retryAt?: number | null;
      readonly stale?: boolean;
      readonly error?: CatalogError;
    }
  | { readonly type: 'revision'; readonly revision: number };

/** 默认上限；个别 slot 可覆盖。 */
export const CATALOG_DEFAULT_LIMITS = {
  maxRows: 500_000,
  maxBytes: 128 * 1024 * 1024,
  minRows: 1,
} as const;

/** 默认保留策略。 */
export const CATALOG_DEFAULT_RETENTION: CatalogRetention = {
  softTtlMs: 24 * 60 * 60 * 1_000,
  hardTtlMs: 7 * 24 * 60 * 60 * 1_000,
  keepGenerations: 3,
};

/** 连续失败几次进入硬熔断。 */
export const CATALOG_BREAKER_FAILS = 2;
/** 首次冷却。 */
export const CATALOG_BREAKER_BASE_MS = 5 * 60_000;
/** 冷却上限。 */
export const CATALOG_BREAKER_MAX_MS = 60 * 60_000;

/**
 * 一个 slot 的稳定 id。
 * @param venue - venue id。
 * @param market - 规范 marketKey。
 * @returns `<venue>:<market>`。
 */
export function catalogSlotId(venue: string, market: string): string {
  return `${venue.trim()}:${market.trim()}`;
}

/**
 * 字段白名单。
 * @param value - 待判定值。
 * @returns 是 `CatalogField` 时为 true。
 */
export function isCatalogField(value: unknown): value is CatalogField {
  return typeof value === 'string' && (CATALOG_FIELDS as readonly string[]).includes(value);
}

/**
 * 状态白名单。
 * @param value - 待判定值。
 * @returns 是 `CatalogInstrumentStatus` 时为 true。
 */
export function isCatalogStatus(value: unknown): value is CatalogInstrumentStatus {
  return typeof value === 'string' && (CATALOG_STATUSES as readonly string[]).includes(value);
}

/** 把 ticker + 描述折成 base/quote/name。 */
export interface CatalogSymbolParts {
  readonly base: string;
  readonly quote: string;
  readonly name?: string;
}

/**
 * 拆分一行目录。行为与原 `host/catalog/index.ts` 的同名函数一致。
 * @param ticker - 源给的代码。
 * @param description - 描述（可缺席）。
 * @param type - 资产/市场类型。
 * @returns base/quote/name。
 */
export function splitCatalogSymbol(
  ticker: string,
  description?: string,
  type?: string,
): CatalogSymbolParts {
  const code = ticker.trim();
  const text = description?.trim() ?? '';
  const slash = text.indexOf('/');
  if (slash >= 0) {
    const base = text.slice(0, slash).trim();
    const quote = text.slice(slash + 1).trim();
    return {
      base: base === '' ? code : base,
      quote,
    };
  }
  const crypto = type === 'crypto' || type === 'futures';
  if (crypto) {
    const prefix = code.lastIndexOf(':');
    const head = prefix >= 0 ? code.slice(0, prefix + 1) : '';
    const symbol = prefix >= 0 ? code.slice(prefix + 1) : code;
    const match = /^(.*?)(USDT|USDC|BUSD|FDUSD|TUSD|USD|EUR|GBP|JPY|BTC|ETH|BNB|TRY|BRL|ARS|KRW|AUD|CAD|CHF)$/i.exec(symbol);
    if (match !== null && (match[1] ?? '') !== '') {
      return {
        base: match[1]!.replace(/[-/_]$/, ''),
        quote: match[2]!,
        ...(text === '' || text === code ? {} : { name: text }),
      };
    }
    if (head !== '') {
      return {
        base: symbol,
        quote: '',
        ...(text === '' || text === code ? {} : { name: text }),
      };
    }
  }
  return {
    base: code,
    quote: '',
    ...(text === '' || text === code ? {} : { name: text }),
  };
}
