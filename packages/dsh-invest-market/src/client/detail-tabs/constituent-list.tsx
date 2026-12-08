/**
 * 成分股 / ETF 持仓共用的名单。
 *
 * 版式沿用自选列表：两行身份（名称 + 代码·市场）、40px 行高、数字列右对齐、
 * 整行可点。名单**滚动加载**：初始一块 100 行，底部哨兵进入视口前 800px
 * 就预取下一块，一直往下能看完整个名单；底部保留「加载更多」按钮，给没有
 * IntersectionObserver 的宿主、键盘与读屏用户一个显式入口。
 *
 * 行情只订**当前可见的那一块**（最多 100 只）：滚动时块号变化才换订阅，旧块
 * 的报价按 symbol 合并保留（最多 4 块），不会把 2000 多只的报价同时挂起来。
 *
 * 点击后去哪里由 `onOpen` 决定：整页详情压进页面栈（能返回原指数），浮层里
 * 退回原地换标的（没有栈可压）。这一层对核心只 import 类型，不拿它的详情面。
 *
 * @module dsh-invest-market/client/detail-tabs/constituent-list
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import type { DetailContext } from 'dsh-invest/client/service';
import { formatAmount, formatPct, formatPrice, toneOf } from '../format.ts';
import type { Translate } from '../i18n.ts';
import type { BatchQuote } from '../market-data.ts';
import type { DetailTabDeps } from './types.ts';

/** 一块多少行；也是批量报价一次请求的上限。 */
export const CONSTITUENT_PAGE_SIZE = 100;

/** 一行的固定高度（CSS 的 min-height 与两行身份共同决定；滚动测量用）。 */
const ROW_HEIGHT = 40;

/** 底部哨兵提前多少像素触发预取。 */
const PRELOAD_MARGIN_PX = 800;

/**
 * 行数达到这个值才给搜索框。
 *
 * 十只 ETF 持仓配一个搜索框只是噪音；2000 只指数成分没有它就只能靠浏览器
 * 查找。30 是「一屏放不下」的经验分界，不是数据上限。
 */
export const CONSTITUENT_SEARCH_THRESHOLD = 30;

/** 名单里的一行；身份映射已由各 tab 完成。 */
export interface ConstituentListRow {
  /** React key（代码可能重复，调用方带上位置）。 */
  readonly id: string;
  readonly name: string;
  readonly code: string;
  /** 已本地化的市场短名（沪 / 深 / 京 / US）。 */
  readonly market?: string;
  /** 权重百分数（0.5 = 0.5%）。 */
  readonly weightPercent?: number;
  /** 结构化身份；缺 ticker 的行保持不可点。 */
  readonly venue?: string;
  readonly ticker?: string;
}

/** 入参。 */
export interface ConstituentListProps {
  readonly rows: readonly ConstituentListRow[];
  readonly t: Translate;
  readonly locale: string;
  /** 点行；调用方保证 ticker 存在。 */
  readonly onOpen?: (row: ConstituentListRow & { readonly ticker: string }) => void;
  /**
   * 当前可见块的行情，键是腾讯代码（`sh600519`）。
   *
   * 不给就不画行情列 —— 美股 ETF 持仓暂时没有批量报价源，宁可少一列，
   * 不要摆一屏 `—`。
   */
  readonly quotes?: ReadonlyMap<string, BatchQuote>;
  /** 当前可见块能报价的标的；滚动/搜索后重新上报。 */
  readonly onSymbolsChange?: (rows: readonly { readonly venue?: string; readonly ticker: string }[]) => void;
  readonly pageSize?: number;
  readonly searchThreshold?: number;
  /** 过滤后没有匹配行时的说明。 */
  readonly noMatchText?: string;
}

interface RankedRow {
  readonly row: ConstituentListRow;
  /** 原始名单里的名次（过滤、加载后仍显示真实名次）。 */
  readonly rank: number;
}

/**
 * 行里的一枚市场短名（沪 / 深 / 京）。
 *
 * 官方来源给交易所原名，东财给 market 数字，ETF 持仓两样都没有、只能看代码
 * 前缀 —— 三套判据收在这里，免得两个 tab 各推一份、结果不一致。
 * @param row - 代码 + 可选的 market/exchange。
 * @param t - 翻译。
 * @returns 短名；推不出来时 undefined（行里就不画那一段）。
 */
export function marketLabelOfConstituent(
  row: { readonly code: string; readonly market?: number; readonly exchange?: string },
  t: Translate,
): string | undefined {
  const exchange = row.exchange ?? '';
  if (exchange.includes('上海')) return t('constituents.sh');
  if (exchange.includes('深圳')) return t('constituents.sz');
  if (exchange.includes('北京')) return t('constituents.bj');
  if (row.market === 1) return t('constituents.sh');
  if (row.market === 0) return t('constituents.sz');
  if (/^[48]/.test(row.code)) return t('constituents.bj');
  if (/^[69]/.test(row.code)) return t('constituents.sh');
  if (/^[023]/.test(row.code)) return t('constituents.sz');
  return undefined;
}

/**
 * 打开名单里的一行。
 *
 * 整页详情里压栈：返回键回到指数页，而不是回到行情页（原地换 target 会覆盖
 * 当前页，返回时跳过指数）。浮层/dock 里没有栈，退回原地换 target。
 * @param ctx - 详情上下文。
 * @param deps - tab 依赖（含可选的页面栈入口）。
 * @param row - 要打开的标的。
 */
export function openConstituent(
  ctx: DetailContext,
  deps: DetailTabDeps,
  row: {
    readonly name: string;
    readonly code: string;
    readonly venue?: string;
    readonly ticker?: string;
  },
): void {
  if (ctx.variant === 'page' && deps.openInstrument !== undefined) {
    deps.openInstrument({
      ticker: row.ticker ?? row.code,
      ...(row.venue === undefined ? {} : { venue: row.venue }),
      name: row.name,
      // 两个 dataset 的成员都是股票；显式给模板免得详情先画一帧 default。
      template: 'stock',
      assetClass: 'stock',
    });
    return;
  }
  ctx.openSymbol({
    ticker: row.ticker ?? row.code,
    ...(row.venue === undefined ? {} : { venue: row.venue }),
  });
}

/** 一个值在本次名单里的条形长度（相对最大权重）。 */
function barWidth(value: number | undefined, max: number): string {
  if (value === undefined || max <= 0 || !Number.isFinite(value)) return '0%';
  return `${Math.max(2, Math.min(100, (value / max) * 100)).toFixed(1)}%`;
}

/**
 * 一行。
 *
 * 用 memo 包住：行情每 5s 换一帧时，只有价格真的变了的行需要重渲染，
 * 2000 多行全量重画会把滚动卡出掉帧。
 */
const Row = memo(function Row(props: {
  entry: RankedRow;
  showWeight: boolean;
  showQuotes: boolean;
  maxWeight: number;
  t: Translate;
  locale: string;
  quote?: BatchQuote;
  onOpen?: ConstituentListProps['onOpen'];
}): ReactNode {
  const { entry, showWeight, showQuotes, maxWeight, t, locale, quote, onOpen } = props;
  const { row, rank } = entry;
  const openable = row.ticker !== undefined && onOpen !== undefined;
  const tone = quote === undefined ? 'flat' : toneOf(quote.changePct);
  const content = (
    <>
      <span className="dsh-invest-market-constituent-rank">{rank}</span>
      <span className="dsh-invest-market-constituent-identity">
        <span className="dsh-invest-market-constituent-name" title={row.name}>{row.name}</span>
        <span className="dsh-invest-market-constituent-meta">
          <span className="dsh-invest-market-constituent-code">{row.code}</span>
          {row.market === undefined ? null : (
            <>
              <span className="dsh-invest-market-constituent-dot" aria-hidden="true">·</span>
              <span className="dsh-invest-market-constituent-market">{row.market}</span>
            </>
          )}
        </span>
      </span>
      {showWeight ? (
        <span className="dsh-invest-market-constituent-weight-cell">
          <span className="dsh-invest-market-constituent-weight">
            {row.weightPercent === undefined ? '—' : `${row.weightPercent.toFixed(2)}%`}
          </span>
          <span className="dsh-invest-market-constituent-weight-track" aria-hidden="true">
            <span
              className="dsh-invest-market-constituent-weight-fill"
              style={{ width: barWidth(row.weightPercent, maxWeight) }}
            />
          </span>
        </span>
      ) : null}
      {showQuotes ? (
        <span
          className="dsh-invest-market-constituent-quote"
          data-testid="market-constituent-quote"
          title={quote === undefined
            ? t('constituents.noQuote')
            : `${t('constituents.amount')} ${formatAmount(quote.amount, locale)}`}
        >
          <span className={`dsh-invest-market-constituent-price${quote === undefined ? ' is-empty' : ` is-${tone}`}`}>
            {quote === undefined ? '—' : formatPrice(quote.price, locale)}
          </span>
          <span className={`dsh-invest-market-constituent-pct${quote === undefined ? ' is-empty' : ` is-${tone}`}`}>
            {quote === undefined ? '—' : formatPct(quote.changePct)}
          </span>
        </span>
      ) : null}
      <span className="dsh-invest-market-constituent-chevron" aria-hidden="true">
        {openable ? <ChevronRight size={14} strokeWidth={1.75} /> : null}
      </span>
    </>
  );
  return (
    <li>
      {row.ticker !== undefined && onOpen !== undefined ? (
        <button
          type="button"
          className={`dsh-invest-market-constituent-row${showQuotes ? ' is-quoted' : ''}${showWeight ? ' is-weighted' : ''}`}
          data-testid="market-constituent"
          data-venue={row.venue ?? ''}
          data-ticker={row.ticker}
          aria-label={t('constituents.openRow', { name: row.name, code: row.code })}
          onClick={() => { onOpen({ ...row, ticker: row.ticker! }); }}
        >
          {content}
        </button>
      ) : (
        <div className={`dsh-invest-market-constituent-row is-static${showQuotes ? ' is-quoted' : ''}${showWeight ? ' is-weighted' : ''}`}>{content}</div>
      )}
    </li>
  );
});

/**
 * 渲染名单（搜索 + 滚动加载 + 可见块行情）。
 * @param props - 见 {@link ConstituentListProps}。
 * @returns React 节点。
 */
export function ConstituentList(props: ConstituentListProps): ReactNode {
  const {
    rows,
    t,
    locale,
    onOpen,
    quotes,
    onSymbolsChange,
    pageSize = CONSTITUENT_PAGE_SIZE,
    searchThreshold = CONSTITUENT_SEARCH_THRESHOLD,
    noMatchText,
  } = props;
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState(pageSize);
  const [quoteChunk, setQuoteChunk] = useState(0);
  const listRef = useRef<HTMLOListElement | null>(null);
  const sentinelRef = useRef<HTMLButtonElement | null>(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const openRow = useCallback((row: ConstituentListRow & { readonly ticker: string }) => {
    openRef.current?.(row);
  }, []);
  // `useDetailLocale` 每次渲染都返回新函数；memo 行拿到稳定引用才只在行情变化时重画。
  const tRef = useRef(t);
  tRef.current = t;
  const translate = useCallback<Translate>((key, params) => tRef.current(key, params), []);
  const showQuotes = quotes !== undefined;

  const showWeight = rows.some((row) => row.weightPercent !== undefined);
  const maxWeight = useMemo(() => {
    let max = 0;
    for (const row of rows) {
      if (row.weightPercent !== undefined && row.weightPercent > max) max = row.weightPercent;
    }
    return max;
  }, [rows]);

  const ranked = useMemo<RankedRow[]>(() => {
    const needle = query.trim().toLowerCase();
    const all = rows.map((row, at) => ({ row, rank: at + 1 }));
    if (needle === '') return all;
    return all.filter(({ row }) =>
      row.name.toLowerCase().includes(needle) || row.code.toLowerCase().includes(needle));
  }, [rows, query]);

  const shown = ranked.slice(0, loaded);
  const loadedCount = Math.min(loaded, ranked.length);
  const searchable = rows.length >= searchThreshold;

  /*
   * 滚动加载：底部哨兵一进入「距底 800px」就再放一块。effect 依赖 loaded，
   * 每放一块就重新观察一次；如果哨兵仍在预取范围内（视口极高），会继续放，
   * 直到把视口填满或名单放完。
   */
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const node = listRef.current;
    if (sentinel === null || node === null || loaded >= ranked.length) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const scroller = node.closest('.dsh-invest-instrument-scroll');
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setLoaded((count) => Math.min(ranked.length, count + pageSize));
    }, {
      root: scroller instanceof Element ? scroller : null,
      rootMargin: `${PRELOAD_MARGIN_PX}px 0px`,
    });
    observer.observe(sentinel);
    return () => { observer.disconnect(); };
  }, [loaded, ranked.length, pageSize]);

  /*
   * 行情跟着**可见块**走：块号变化才换订阅，滚回去时旧块的报价还在映射里。
   * 提前半块切块，让下一块的报价在它进入视口前先到。
   */
  useEffect(() => {
    const node = listRef.current;
    if (node === null) return;
    const scroller = node.closest('.dsh-invest-instrument-scroll');
    let frame = 0;
    let last = -1;
    const raf = (callback: () => void): number => (typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(callback)
      : setTimeout(callback, 16) as unknown as number);
    const cancel = (id: number): void => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
      else clearTimeout(id);
    };
    const measure = (): void => {
      frame = 0;
      const rect = node.getBoundingClientRect();
      const viewTop = scroller === null ? 0 : scroller.getBoundingClientRect().top;
      const viewHeight = scroller === null ? window.innerHeight : scroller.clientHeight;
      const first = Math.max(0, Math.floor((viewTop - rect.top) / ROW_HEIGHT));
      const center = first + Math.floor(viewHeight / ROW_HEIGHT / 2) + Math.floor(pageSize / 2);
      const max = Math.max(0, Math.ceil(loadedCount / pageSize) - 1);
      const next = Math.min(max, Math.max(0, Math.floor(center / pageSize)));
      if (next === last) return;
      last = next;
      setQuoteChunk(next);
    };
    const onScroll = (): void => {
      if (frame === 0) frame = raf(measure);
    };
    const target: Element | Window = scroller ?? window;
    target.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    measure();
    return () => {
      target.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame !== 0) cancel(frame);
    };
  }, [loadedCount, pageSize, ranked.length]);

  const maxChunk = Math.max(0, Math.ceil(Math.max(1, loadedCount) / pageSize) - 1);
  const activeChunk = Math.min(quoteChunk, maxChunk);
  const quoteRows = showQuotes
    ? ranked.slice(activeChunk * pageSize, Math.min((activeChunk + 1) * pageSize, loadedCount))
    : [];
  const quoteTargets = quoteRows.flatMap(({ row }) => (
    row.ticker === undefined
      ? []
      : [{ ...(row.venue === undefined ? {} : { venue: row.venue }), ticker: row.ticker }]
  ));
  const symbolsKey = quoteTargets
    .map((row) => `${row.venue ?? ''}\u0000${row.ticker}`)
    .join(',');
  useEffect(() => {
    onSymbolsChange?.(quoteTargets);
    // 键管内容；回调身份变化只在预热转成当前 tab（启用报价）时发生，也要重报一次。
  }, [symbolsKey, onSymbolsChange]);

  const loadMore = (): void => {
    setLoaded((count) => Math.min(ranked.length, count + pageSize));
  };

  return (
    <>
      {searchable ? (
        <div className="dsh-invest-market-constituent-search">
          <Search
            className="dsh-invest-market-constituent-search-icon"
            size={13}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <input
            type="search"
            className="dsh-invest-market-constituent-search-input"
            data-testid="market-constituent-search"
            value={query}
            placeholder={t('constituents.search')}
            aria-label={t('constituents.searchAria')}
            onChange={(event) => {
              setQuery(event.target.value);
              setLoaded(pageSize);
              setQuoteChunk(0);
            }}
          />
        </div>
      ) : null}
      <div
        className={`dsh-invest-market-constituent-columns${showQuotes ? ' is-quoted' : ''}${showWeight ? ' is-weighted' : ''}`}
        aria-hidden="true"
      >
        <span className="dsh-invest-market-constituent-column-name">{t('constituents.listName')}</span>
        {showWeight ? (
          <span className="dsh-invest-market-constituent-column-weight">{t('constituents.weight')}</span>
        ) : null}
        {showQuotes ? (
          <span className="dsh-invest-market-constituent-column-price">{t('constituents.price')}</span>
        ) : null}
      </div>
      {ranked.length === 0 ? (
        <p className="dsh-invest-market-constituent-nomatch" role="status">
          {noMatchText ?? t('constituents.noMatch')}
        </p>
      ) : (
        <ol className="dsh-invest-market-constituent-list" ref={listRef}>
          {shown.map((entry) => (
            <Row
              key={entry.row.id}
              entry={entry}
              showWeight={showWeight}
              showQuotes={showQuotes}
              maxWeight={maxWeight}
              t={translate}
              locale={locale}
              quote={entry.row.venue === 'tencent' && entry.row.ticker !== undefined ? quotes?.get(entry.row.ticker) : undefined}
              {...(onOpen === undefined ? {} : { onOpen: openRow })}
            />
          ))}
        </ol>
      )}
      {loaded < ranked.length ? (
        <button
          ref={sentinelRef}
          type="button"
          className="dsh-invest-market-text-button dsh-invest-market-constituent-more"
          data-testid="market-constituent-more"
          onClick={loadMore}
        >
          {t('constituents.loadMore')}
        </button>
      ) : null}
    </>
  );
}
