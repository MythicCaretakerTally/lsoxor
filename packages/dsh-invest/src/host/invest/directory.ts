// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 合并读模型：`ctx.invest` 的投影 + 迁移期直接注册的源，在 Router 眼里是同一张表。
 *
 * 这一层只做**选源**，不做取数、不碰网络:
 *  - `list()/venues()` 直接读 manifest 投影；
 *  - `resolveHistoryRef(ref, vela)` 按结构化 venue、`accepts` 与 `timeframes`
 *    选出唯一一个 venue；
 *  - `resolveCatalog(venueId?)` 只留能枚举标的的 venue。
 *
 * 它不缓存:注册/替换/撤销会让注册表 revision 变化，下一次读就能看到新投影。
 * 缓存（湖、单飞、热窗口）属于 Router/数据面，不在这里。
 *
 * @module dsh-invest/host/invest/directory
 */

import type { PluginSourceInfo } from '../../shared/sources.ts';
import { declaredMarketsOf, type Venue } from '../feed/venues.ts';
import type { InvestSourcesRegistry } from '../sources/contracts.ts';
import { splitTickerMarket, type MarketKey } from '../../shared/invest/identity.ts';
import type { SymbolMatchContext } from '../../shared/invest/manifest.ts';
import { supports, type VenueCaps } from '../../shared/invest/projection.ts';
import { timeframeOfVela } from '../../shared/invest/timeframe.ts';

/** `resolveHistory` 的结果:显式区分「没有源」与「源不支持这个周期」。 */
export type HistoryResolution =
  | { readonly kind: 'ok'; readonly venue: Venue }
  | { readonly kind: 'no-venue' }
  | { readonly kind: 'no-timeframe'; readonly venue: Venue };

/** 结构化标的引用：venue 与 ticker 已经分开。 */
export interface StructuredRef {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly type?: string;
}

/** `resolveQuote` 的结果。 */
export type QuoteResolution =
  | { readonly kind: 'ok'; readonly venue: Venue }
  | { readonly kind: 'no-venue' };

/** Router 读的合并目录。 */
export interface InvestDirectory {
  /** 合并后的元数据（直接注册 + `ctx.invest` 投影）。 */
  list(): readonly PluginSourceInfo[];
  /** 合并后的 venue（带函数，host-only）。 */
  venues(): readonly Venue[];
  /** 合并后的推送描述（M2 还没有 stream 切面，通常为空）。 */
  /** 注册表签名；投影/直接注册变化都会让字符串变化。 */
  revision(): string;
  /**
   * 为一个结构化的标的 + Vela 周期选 venue。
   * @param ref - venue + ticker + 可选市场键/资产类别。
   * @param vela - Vela 周期（`'D'` / `'W'` / `'M'` / `'60'` / `'10s'` …），已由调用方翻译。
   * @param context - 标的判定上下文。
   */
  resolveHistoryRef(ref: StructuredRef, vela: string, context?: SymbolMatchContext): HistoryResolution;
  /**
   * 所有覆盖 `ref + 周期` 的 venue，按注册顺序；场景选择在 Router 里做。
   * @param ref - 身份（venue + ticker + 可选市场键）。
   * @param vela - Vela 周期。
   */
  resolveHistoryRefCandidates(ref: StructuredRef, vela: string): readonly Venue[];
  /**
   * 能枚举标的的 venue；`venueId` 给了就只留那一个（不存在时返回空）。
   * @param venueId - 可选的 venue id。
   */
  resolveCatalog(venueId?: string, market?: MarketKey): readonly Venue[];
  /**
   * 结构化报价选源：venue 已定，ticker 与市场键分开给。
   *
   * @param ref - 身份（venue + ticker + 可选市场键）。
   */
  resolveQuoteRef(ref: StructuredRef): QuoteResolution;
}

/** 从 ticker 前缀/唯一声明市场推出这次读的市场键；推不出返回 undefined。 */
function marketOfRead(venue: Venue, ticker: string): MarketKey | undefined {
  const prefixed = splitTickerMarket(ticker, venue.markets).market;
  if (prefixed !== undefined) return prefixed;
  const declared = venue.markets
    ?? venue.caps?.history?.markets
    ?? venue.caps?.snapshot?.markets
    ?? venue.caps?.catalog?.markets;
  if (declared === undefined) return undefined;
  if (declared.length === 1) return declared[0];
  /*
   * 多市场且没有 ticker 前缀：用 manifest 声明的 defaultMarket。
   * 没有它，`BINANCE:BTCUSDT`（spot/linear 同名）会被判成 no-timeframe，
   * 默认图表与 `/data/BINANCE/bars` 直接 404 —— 旧 `Venue.bars` 一直尊重它。
   */
  return venue.defaultMarket;
}

/**
 * 剥掉 ticker 前面的市场键，只认这个 venue 声明过的市场。
 *
 * 与 Router 的 `splitMarketPrefix` 同一条规则：`VENUE:linear-usdt:BTCUSDT` 的第二段
 * 是市场轴，但 ccxt 的 `BTC/USDT:USDT` 也带冒号，不能按「冒号前是键」乱拆。
 * @param venue - 候选 source。
 * @param ticker - `VENUE:` 之后的 symbol。
 * @returns 去掉已知市场前缀的 ticker 与那个市场键。
 */
function splitDeclaredMarket(venue: Venue, ticker: string): { readonly ticker: string; readonly market?: MarketKey } {
  return splitTickerMarket(ticker, declaredMarketsOf(venue));
}

/** 这个 venue 能不能枚举标的。 */
function enumerates(venue: Venue): boolean {
  return venue.symbols !== undefined
    || (venue.symbolsRequest !== undefined && venue.parseSymbols !== undefined);
}

/**
 * 在候选里选一个 venue：ticker 与（可选的）市场键分开给。
 *
 * 市场轴在 symbol 段里（`tencent:stock:603986`）时先按该 venue 声明过的键剥掉
 * 再问 `accepts` —— 与 `resolveQuote` 同一条规则；否则单市场 venue（腾讯 A 股）
 * 会把带前缀的 ticker 判成不认识。结构化了（`market` 已给）就不必剥。
 * @param candidates - 候选 venue。
 * @param ref - ticker 与可选市场键。
 * @param vela - Vela 周期。
 * @param context - 标的判定上下文。
 * @returns 选源结果。
 */
function historyOf(
  candidates: readonly Venue[],
  ref: { readonly ticker: string; readonly market?: string; readonly type?: string },
  vela: string,
  context?: SymbolMatchContext,
): HistoryResolution {
  const accepting = candidates.filter((venue) => {
    const split = ref.market === undefined
      ? splitDeclaredMarket(venue, ref.ticker)
      : { ticker: ref.ticker, market: ref.market };
    return venue.accepts?.(split.ticker, {
      ...context,
      ...(ref.type === undefined ? {} : { type: ref.type }),
      ...(split.market === undefined ? {} : { market: split.market }),
    }) ?? true;
  });
  if (accepting.length === 0) return { kind: 'no-venue' };
  const resolution = timeframeOfVela(vela);
  const exact = accepting.find((venue) => {
    const caps = venue.caps as VenueCaps | undefined;
    if (caps?.history === undefined) return venue.timeframes.includes(vela);
    const market = ref.market ?? marketOfRead(venue, ref.ticker);
    if (market === undefined || resolution === undefined) return false;
    return supports(caps, { kind: 'history', market, timeframe: resolution });
  });
  if (exact !== undefined) return { kind: 'ok', venue: exact };
  return { kind: 'no-timeframe', venue: accepting[0]! };
}

/**
 * 造一个合并目录。
 * @param sources - 注册表（内部已经是直接注册 + `ctx.invest` 投影的合并视图）。
 * @returns 只读目录。
 */
export function createInvestDirectory(
  sources: InvestSourcesRegistry,
  options: {
    readonly revision?: () => number;
  } = {},
): InvestDirectory {
  const allVenues = (): readonly Venue[] => sources.venues();
  /**
   * 结构化引用里的 venue：先按规范 id 找；找不到再按 manifest 的旧 id 别名找。
   * 只有唯一命中才采用，避免把 `SSE` 这类多源共用的前缀猜成某一个源。
   */
  const venueOfId = (id: string): Venue | undefined => {
    const venues = allVenues();
    const exact = venues.find((venue) => venue.id === id);
    if (exact !== undefined) return exact;
    const key = id.trim().toLowerCase();
    if (key === '') return undefined;
    const aliased = venues.filter((venue) => (venue.aliases ?? [])
      .some((alias) => alias.trim().toLowerCase() === key));
    return aliased.length === 1 ? aliased[0] : undefined;
  };
  /** 覆盖 `ticker + 周期` 的 venue；`marketHint` 给了就不再从 ticker 前缀猜。 */
  const coveredHistoryVenues = (
    candidates: readonly Venue[],
    ticker: string,
    marketHint: string | undefined,
    vela: string,
    context?: SymbolMatchContext,
  ): readonly Venue[] => {
    const hint = marketHint ?? context?.market;
    const accepting = candidates.filter((venue) => {
      const split = hint === undefined ? splitDeclaredMarket(venue, ticker) : { ticker, market: hint };
      return venue.accepts?.(split.ticker, {
        ...context,
        ...(split.market === undefined ? {} : { market: split.market }),
      }) ?? true;
    });
    if (accepting.length === 0) return [];
    const resolution = timeframeOfVela(vela);
    return accepting.filter((venue) => {
      const caps = venue.caps as VenueCaps | undefined;
      if (caps?.history === undefined) return venue.timeframes.includes(vela);
      const market = hint ?? marketOfRead(venue, ticker);
      if (market === undefined || resolution === undefined) return false;
      return supports(caps, { kind: 'history', market, timeframe: resolution });
    });
  };

  /**
   * 一个 venue 能不能供这只标的的报价；市场键显式给了就不再从 ticker 前缀猜。
   *
   * `quote` 切面优先（大多数源只实现它），`snapshot` 是旧源的兜底 —— 两者都能
   * 回答「这一只现在的报价」。
   */
  const quoteVenueOf = (venue: Venue, ticker: string, market?: string): boolean => {
    const split = market === undefined ? splitDeclaredMarket(venue, ticker) : { ticker, market };
    if (!(venue.accepts?.(split.ticker) ?? true)) return false;
    const caps = venue.caps as VenueCaps | undefined;
    // 没有 caps 的旧注册项只能按 accepts 认；有 caps 的 manifest 必须由能力表回答。
    if (caps === undefined) return true;
    const resolved = split.market ?? marketOfRead(venue, split.ticker);
    return resolved !== undefined
      && (supports(caps, { kind: 'quote', market: resolved })
        || supports(caps, { kind: 'snapshot', market: resolved }));
  };

  return {
    list: () => sources.list(),
    venues: allVenues,
    revision: () => String(options.revision?.() ?? 0),

    resolveHistoryRef(ref, vela, context) {
      const venue = venueOfId(ref.venue);
      const candidates = venue === undefined ? [] : [venue];
      return historyOf(candidates, ref, vela, context);
    },

    resolveHistoryRefCandidates(ref, vela) {
      const venue = venueOfId(ref.venue);
      return venue === undefined
        ? []
        : coveredHistoryVenues([venue], ref.ticker, ref.market, vela, {
          ...(ref.type === undefined ? {} : { type: ref.type }),
          ...(ref.market === undefined ? {} : { market: ref.market }),
        });
    },

    resolveQuoteRef(ref) {
      const venue = venueOfId(ref.venue);
      const candidates = venue === undefined ? [] : [venue];
      const match = candidates.find((venue) => quoteVenueOf(venue, ref.ticker, ref.market));
      return match === undefined ? { kind: 'no-venue' } : { kind: 'ok', venue: match };
    },

    resolveCatalog(venueId, market) {
      const resolved = venueId === undefined ? undefined : venueOfId(venueId)?.id ?? venueId;
      return allVenues().filter((venue) => {
        if (resolved !== undefined && venue.id !== resolved) return false;
        if (!enumerates(venue)) return false;
        // manifest 投影带 caps 时用同一个 `supports()` 判据，避免为不覆盖的市场白打一次目录。
        const caps = venue.caps as VenueCaps | undefined;
        if (caps === undefined) return true;
        return supports(caps, { kind: 'catalog', ...(market === undefined ? {} : { market }) });
      });
    },
  };
}
