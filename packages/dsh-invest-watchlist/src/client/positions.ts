// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「持仓」页签的数据层:把资产包暴露的组合持仓折成自选表的行与分组段。
 *
 * ## 为什么按组合分段、允许同一标的重复
 *
 * 持仓的权威是**某个组合里的一份头寸**（数量、成本、盈亏）。同一只票在两个账户/
 * 策略里各有一份，合并成一行会让「这份头寸是哪本账的」消失。所以这里只在**组合内**
 * 保持行，跨组合不去重 —— 分组标题就是组合标签。
 *
 * ## 只借自选表的列
 *
 * 持仓行不带价格：价格/涨跌/分时仍走自选表的行情订阅。这样持仓页用的就是用户
 * 自己配置的列，而不是资产页那套账目列。
 *
 * ## 第一帧之前的表
 *
 * 组合重算要扫执行会话与交易所快照（冷启动实测 1–3 秒）。页签不该在那段时间里
 * 空着：这一页把上一次成功的一帧写在本地缓存里，挂载时先画它，订阅到的第一帧到了
 * 再覆盖。缓存键由调用方给（工作区路径 > 会话 id > 作用域），换工作区就不会串。
 *
 * @module dsh-invest-watchlist/client/positions
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { WatchlistItem, WatchlistQuote } from 'dsh-invest/client/service';
import type {
  InvestAssetDelta,
  InvestAssetPortfolio,
  InvestAssetPosition,
  InvestAssetService,
  InvestAssetSubscription,
} from 'dsh-invest-asset/client/service';
import { displayNameOf, quoteKeyOf } from './query.ts';
import { venueOf, type ItemSection, type RowItem } from './grouping.ts';
import { readPositionsCache, writePositionsCache } from './positions-cache.ts';

/** 只取服务面的 `subscribe`（测试可以给一个更小的替身）。 */
export type PositionsSource = Pick<InvestAssetService, 'subscribe'>;

/** 持仓服务的位置：晚到的服务要让已经渲染的页签重画。 */
export interface PositionsSourceStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): PositionsSource | undefined;
}

/**
 * 把未知值收窄成持仓服务。
 * @param value - `ctx.investAsset`。
 * @returns 服务面；形状不符时 undefined。
 */
export function positionsSourceOf(value: unknown): PositionsSource | undefined {
  const face = typeof value === 'object' && value !== null
    ? value as Record<string, unknown>
    : null;
  return face !== null && typeof face.subscribe === 'function' ? value as PositionsSource : undefined;
}

/** 持仓页签的读取状态。 */
export interface PositionsState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly portfolios: readonly InvestAssetPortfolio[];
  readonly updatedAt: number;
  readonly refreshing: boolean;
  readonly error?: { readonly code: string; readonly message: string; readonly retryable: boolean };
}

/** 读取依赖。 */
export interface PositionsReadOptions {
  readonly workspace?: string;
  /**
   * 持仓缓存的键。工作区路径优先,拿不到时退到会话 id / 作用域 ——
   * 窗口不传工作区路径时也不能把另一份持仓画进这一屏。
   */
  readonly cacheKey: string;
  /** 核心 `tableDelta` 能力存在时只要增量帧。 */
  readonly delta: boolean;
  /** 页签可见且面板在线时才订阅。 */
  readonly visible: boolean;
  /** 这个部署没有组合订阅能力时的可断言文案。 */
  readonly unavailableText: string;
}

/** 一次读取的结果面。 */
export interface PositionsRead {
  readonly state: PositionsState;
  refresh(): void;
}

/**
 * 把一个持仓折成自选行。
 *
 * `groupId` 是组合 id,`order` 是组合内的下标;两者让「按组合分段」与排序共用
 * 自选已有的那套纯函数。
 * @param portfolio - 组合切片。
 * @param position - 一份头寸。
 * @param index - 组合内下标(同一组合里出现重复标的时也保证 id 唯一)。
 * @returns 自选行。
 */
function itemOf(
  portfolio: InvestAssetPortfolio,
  position: InvestAssetPosition,
  index: number,
): WatchlistItem {
  const venue = position.venue?.trim() ?? '';
  const ticker = position.ticker?.trim() ?? '';
  /*
   * 组合帧来自核心,已经带 `venue`/`ticker`/`market`。这里不再拼任何 id:
   * 缺结构的行不参与行情——没有 ticker 就没有可查的标的。
   */
  const market = position.market ?? portfolio.marketType;
  return {
    id: `positions:${portfolio.id}:${index}`,
    venue,
    ticker,
    groupId: portfolio.id,
    order: index,
    addedAt: 0,
    ...(market === undefined ? {} : { market }),
  };
}

/**
 * 全部持仓行（保持组合顺序与组合内顺序）。
 * @param portfolios - 组合切片。
 * @returns 自选行。
 */
export function positionItemsOf(portfolios: readonly InvestAssetPortfolio[]): WatchlistItem[] {
  const items: WatchlistItem[] = [];
  for (const portfolio of portfolios) {
    portfolio.positions.forEach((position, index) => {
      items.push(itemOf(portfolio, position, index));
    });
  }
  return items;
}

/**
 * 搜索过滤：命中范围与自选的搜索一致（名称/代码/场所）。
 * @param items - 持仓行。
 * @param q - 搜索词。
 * @param quotes - 行情（名称来自行情）。
 * @returns 过滤后的行。
 */
export function filterPositionItems(
  items: readonly WatchlistItem[],
  q: string,
  quotes: ReadonlyMap<string, WatchlistQuote>,
): readonly WatchlistItem[] {
  const needle = q.trim().toLowerCase();
  if (needle === '') return items;
  return items.filter((item) => {
    const display = displayNameOf(item, quotes.get(quoteKeyOf(item)));
    return [display.name, display.code, item.venue].join('\n').toLowerCase().includes(needle);
  });
}

/**
 * 按组合分段。
 *
 * 组合的顺序以 `portfolios` 为准（资产包给的就是账本顺序）；组合内保持传进来的
 * 顺序（即当前排序）。没有持仓的组合不画标题行。
 * @param items - 当前视图的持仓行。
 * @param portfolios - 组合切片。
 * @returns 分段。
 */
export function groupPositionItems(
  items: readonly WatchlistItem[],
  portfolios: readonly InvestAssetPortfolio[],
): ItemSection[] {
  const buckets = new Map<string, RowItem[]>();
  for (const item of items) {
    const bucket = buckets.get(item.groupId);
    const row: RowItem = { item, venues: [venueOf(item)] };
    if (bucket === undefined) buckets.set(item.groupId, [row]);
    else bucket.push(row);
  }
  const sections: ItemSection[] = [];
  const seen = new Set<string>();
  for (const portfolio of portfolios) {
    seen.add(portfolio.id);
    const rows = buckets.get(portfolio.id);
    if (rows === undefined || rows.length === 0) continue;
    sections.push({ key: `positions:${portfolio.id}`, label: portfolio.label, rows });
  }
  // 持仓刷新与组合列表之间可能有一帧错位：仍然把行画出来，不静默吞掉。
  for (const [groupId, rows] of buckets) {
    if (seen.has(groupId) || rows.length === 0) continue;
    sections.push({ key: `positions:${groupId}`, label: groupId, rows });
  }
  return sections;
}

/** 订阅用的初始状态。 */
function initialState(): PositionsState {
  return { status: 'idle', portfolios: [], updatedAt: 0, refreshing: false };
}

/**
 * 挂载/换工作区时的起点:有上次成功的一帧就先画它,订阅还在路上。
 *
 * 交易所快照慢的时候空表比旧数据更糟 —— 旧数据的时刻会如实画在状态行上,
 * 第一帧到了再覆盖。
 * @param cacheKey - 持仓缓存的键。
 * @returns 展示状态。
 */
function cachedStateOf(cacheKey: string): PositionsState {
  const cached = readPositionsCache(cacheKey);
  if (cached === undefined) return initialState();
  return {
    status: 'ready',
    portfolios: cached.portfolios,
    updatedAt: cached.updatedAt,
    refreshing: false,
  };
}

/**
 * 把组合增量套到当前切片列表上。
 *
 * 按 portfolio id upsert/remove；已有切片原位替换，新切片追加。切片顺序由宿主
 * 首次帧给定，增量不重排。
 * @param portfolios - 当前切片。
 * @param delta - 增量帧。
 * @returns 合并后的切片。
 */
export function applyPortfolioDelta(
  portfolios: readonly InvestAssetPortfolio[],
  delta: InvestAssetDelta,
): InvestAssetPortfolio[] {
  const upsert = new Map(delta.upsert.map((portfolio) => [portfolio.id, portfolio]));
  const remove = new Set(delta.remove);
  const next: InvestAssetPortfolio[] = [];
  for (const portfolio of portfolios) {
    if (remove.has(portfolio.id)) continue;
    next.push(upsert.get(portfolio.id) ?? portfolio);
  }
  const existing = new Set(portfolios.map((portfolio) => portfolio.id));
  for (const portfolio of delta.upsert) {
    if (!existing.has(portfolio.id)) next.push(portfolio);
  }
  return next;
}

/**
 * 订阅组合视图，并把它折成持仓页签需要的状态。
 *
 * 组合不是自选文档的一部分：宿主按工作区合流一条上游、按变更推送。页签不可见时
 * 退订，恢复时重新订阅拿最新一帧；首帧之前先用本地缓存的那一帧画表。
 * @param source - 资产包暴露的订阅面；缺席时什么都不做。
 * @param enabled - 当前是不是「持仓」页签。
 * @param options - 工作区/缓存键/可见性与不可用文案。
 * @returns 状态与手动刷新。
 */
export function usePositions(
  source: PositionsSource | undefined,
  enabled: boolean,
  options: PositionsReadOptions,
): PositionsRead {
  const [state, setState] = useState<PositionsState>(
    () => cachedStateOf(options.cacheKey),
  );
  const [attempt, setAttempt] = useState(0);
  const subRef = useRef<InvestAssetSubscription | undefined>(undefined);
  const downRef = useRef(false);
  const scopeRef = useRef(options.cacheKey);
  /** 组合增量上一帧的 seq；undefined = 还没有完整帧。 */
  const seqRef = useRef<number | undefined>(undefined);
  const { workspace, cacheKey, delta, visible, unavailableText } = options;
  const unavailableRef = useRef(unavailableText);
  unavailableRef.current = unavailableText;

  useEffect(() => {
    if (!enabled || !visible || source === undefined) return undefined;
    downRef.current = false;
    // 换工作区/会话就是另一份数据:先换成它的缓存,别把上一份持仓画进来。
    const scopeChanged = scopeRef.current !== cacheKey;
    scopeRef.current = cacheKey;
    setState((prev) => {
      const base = scopeChanged || prev.status === 'idle' ? cachedStateOf(cacheKey) : prev;
      return {
        ...base,
        status: base.status === 'ready' ? 'ready' : 'loading',
        refreshing: true,
        error: undefined,
      };
    });
    const sub = source.subscribe({
      ...(workspace === undefined ? {} : { workspace }),
      ...(delta ? { delta: true } : {}),
    }, {
      onPortfolios(frame, meta) {
        downRef.current = false;
        seqRef.current = 0;
        const updatedAt = meta.asOf ?? Date.now();
        writePositionsCache(cacheKey, { portfolios: frame.portfolios, updatedAt });
        setState({
          status: 'ready',
          portfolios: frame.portfolios,
          updatedAt,
          refreshing: false,
        });
      },
      onDelta(next, meta) {
        downRef.current = false;
        if (seqRef.current === undefined || next.base !== seqRef.current) {
          // 中间漏了帧：重订阅拿新身份的首帧完整帧，不能把增量套到旧状态上。
          downRef.current = true;
          setAttempt((value) => value + 1);
          return;
        }
        seqRef.current = next.seq;
        const updatedAt = meta.asOf ?? Date.now();
        setState((prev) => {
          const portfolios = applyPortfolioDelta(prev.portfolios, next);
          writePositionsCache(cacheKey, { portfolios, updatedAt });
          return {
            status: 'ready',
            portfolios,
            updatedAt,
            refreshing: false,
          };
        });
      },
      onStatus(status) {
        if (status !== 'down') return;
        downRef.current = true;
        setState((prev) => ({
          ...prev,
          status: prev.status === 'ready' ? 'ready' : 'error',
          refreshing: false,
          error: { code: 'down', message: unavailableRef.current, retryable: true },
        }));
      },
      onError(code, message) {
        setState((prev) => ({
          ...prev,
          status: prev.status === 'ready' ? 'ready' : 'error',
          refreshing: false,
          error: { code, message, retryable: true },
        }));
      },
    });
    if (sub === undefined) {
      setState((prev) => ({
        ...prev,
        status: prev.status === 'ready' ? 'ready' : 'error',
        refreshing: false,
        error: { code: 'unavailable', message: unavailableRef.current, retryable: false },
      }));
      return undefined;
    }
    subRef.current = sub;
    return () => {
      sub.stop();
      if (subRef.current === sub) subRef.current = undefined;
    };
  }, [enabled, visible, source, workspace, cacheKey, delta, attempt]);

  const refresh = useCallback((): void => {
    const sub = subRef.current;
    if (sub === undefined || downRef.current) {
      // 没订上或订阅已终结：重试是重新订阅，不是重发 refresh。
      downRef.current = false;
      setAttempt((value) => value + 1);
      return;
    }
    setState((prev) => ({ ...prev, refreshing: true }));
    sub.refresh();
  }, []);
  return { state, refresh };
}
