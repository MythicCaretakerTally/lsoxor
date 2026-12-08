// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 盘口 tab：五档阶梯 + 逐笔成交。
 *
 * 两条订阅互相独立：`orderbook` 给档位，`trades` 给逐笔。逐笔被源拒绝
 * （`not-covered`）时整列隐藏、五档占满宽度；任一列失败都不影响另一列。
 * header 的最新价/涨跌/量额不在这里重复。
 *
 * 阶梯与逐笔表本身在 `dsh-invest-ui-primitives`（通用展示件）；这里只做「数据 →
 * 展示模型」的投影：品种决定格式/单位/累计口径，组件负责行复用、入场动画与闪烁。
 *
 * 订阅随组件挂载：tab 切走即卸载、退订；隐藏实例由 `active` 暂停。
 *
 * @module dsh-invest/client/instrument/book-body
 */

import { createElement, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  OrderBook,
  TradeTape,
  type OrderBookColumns,
  type OrderBookFormat,
  type OrderBookMid,
  type OrderBookTestIds,
  type TradeTapeColumns,
  type TradeTapeFormat,
  type TradeTapeRow,
  type TradeTapeTestIds,
} from 'dsh-invest-ui-primitives';
import type { DepthSnapshot } from '../../shared/detail.ts';
import type { StreamTrade } from '../../shared/invest/stream.ts';
import type { Need } from '../mux/needs.ts';
import { copy, detailIdentityOf } from '../detail-model.ts';
import {
  formatClock,
  formatCompact,
  formatDateTime,
  formatMarketPrice,
  formatPrice,
  formatVolume,
} from '../detail-format.ts';
import { useDataJournal, useDataNeed } from '../use-data-need.ts';
import { marketOfTicker } from './market.ts';
import type { DetailContext } from './types.ts';

/** 逐笔最多留多少笔；再多用户也读不完，还会把窄栏撑长。 */
const TRADE_LIMIT = 60;
/** 多久没有首帧就给出可重试的说明。 */
const SLOW_MS = 10_000;

/** 盘口按品种分两套列。 */
type BookMarket = 'stock' | 'crypto';

/** 计价币种 → 单位（按界面语言）；认不出就不加括号。 */
const CURRENCY_UNITS: Readonly<Record<string, { readonly zh: string; readonly en: string }>> = {
  CNY: { zh: '元', en: 'CNY' },
  HKD: { zh: '港元', en: 'HKD' },
  USD: { zh: '美元', en: 'USD' },
  JPY: { zh: '日元', en: 'JPY' },
  EUR: { zh: '欧元', en: 'EUR' },
  GBP: { zh: '英镑', en: 'GBP' },
};

/** 常见的加密计价币；长尾后缀认不出时宁可少标单位，也不猜错。 */
const QUOTE_SUFFIXES = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'USD', 'EUR', 'TRY', 'BTC', 'ETH', 'BNB', 'JPY'];

/** 行锚点保持与旧实现一致（e2e / 单测在用）。 */
const BOOK_TEST_IDS: OrderBookTestIds = {
  row: (side, level) => `stock-detail-${side}-${level}`,
  head: 'stock-detail-depth-head',
  mid: 'stock-detail-depth-mid',
  bestBid: 'stock-detail-best-bid',
  bestAsk: 'stock-detail-best-ask',
  spread: 'stock-detail-spread',
};

/** 逐笔锚点；外层的 `stock-detail-trades` 仍在下面。 */
const TAPE_TEST_IDS: TradeTapeTestIds = {
  count: 'stock-detail-trades-count',
  columns: 'stock-detail-trades-columns',
  row: 'stock-detail-trade',
};

/** 一档的档位标签（股票才画）。 */
function stockLevelLabel(side: 'ask' | 'bid', level: number): string {
  return `${side === 'ask' ? '卖' : '买'}${level}`;
}

/** `loading` 持续超过 {@link SLOW_MS} 后翻真。 */
function useSlow(status: string): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (status !== 'loading') {
      setSlow(false);
      return undefined;
    }
    const timer = setTimeout(() => { setSlow(true); }, SLOW_MS);
    return () => { clearTimeout(timer); };
  }, [status]);
  return slow;
}

/**
 * 这个标的的盘口该用哪套列。
 *
 * 只认 `assetClass`：它由详情模板判定写回 target（见 `resolution`/`controller`）。
 * 核心不认识具体交易所，不能再靠 venue id 猜。
 */
function bookMarketOf(assetClass: string | undefined): BookMarket {
  return assetClass === 'crypto' ? 'crypto' : 'stock';
}

/** 加密交易对的两个币种；认不出时只给能认出的那一段。 */
function pairUnitsOf(ticker: string): { base?: string; quote?: string } {
  const raw = ticker;
  if (raw.includes('/')) {
    const [base, rest] = raw.split('/');
    const quote = rest?.split(':')[0];
    return {
      ...(base === undefined || base === '' ? {} : { base }),
      ...(quote === undefined || quote === '' ? {} : { quote }),
    };
  }
  for (const quote of QUOTE_SUFFIXES) {
    if (raw.length > quote.length && raw.toUpperCase().endsWith(quote)) {
      return { base: raw.slice(0, -quote.length), quote };
    }
  }
  return {};
}

/** 带单位的表头文字。 */
function columnLabel(label: string, unit?: string): string {
  return unit === undefined ? label : `${label}(${unit})`;
}

/** 盘口这一列的展示模型：格式、表头、是否画档位、累计口径。 */
interface BookPresentation {
  readonly format: OrderBookFormat;
  readonly columns: OrderBookColumns;
  readonly levelLabel?: (side: 'ask' | 'bid', level: number) => string;
  readonly totalBasis: 'size' | 'quote';
}

/** 按品种造展示模型。 */
function bookPresentationOf(
  market: BookMarket,
  ticker: string,
  locale: 'zh' | 'en',
  currency?: string,
): BookPresentation {
  if (market === 'crypto') {
    const units = pairUnitsOf(ticker);
    return {
      format: { price: formatMarketPrice, size: formatCompact, total: formatCompact },
      columns: {
        price: columnLabel(copy(locale, '价格', 'Price'), units.quote),
        size: columnLabel(copy(locale, '数量', 'Size'), units.base),
        total: columnLabel(copy(locale, '合计', 'Total'), units.quote),
      },
      totalBasis: 'quote',
    };
  }
  const unit = currency === undefined ? undefined : CURRENCY_UNITS[currency.toUpperCase()]?.[locale];
  const share = locale === 'en' ? 'shares' : '股';
  return {
    format: { price: formatPrice, size: formatVolume, total: formatVolume },
    columns: {
      price: columnLabel(copy(locale, '价格', 'Price'), unit),
      size: columnLabel(copy(locale, '数量', 'Size'), share),
      total: columnLabel(copy(locale, '合计', 'Total'), share),
    },
    levelLabel: stockLevelLabel,
    totalBasis: 'size',
  };
}

/** 盘口内容。 */
export function BookBody({ ctx }: { readonly ctx: DetailContext }): ReactNode {
  const parsed = detailIdentityOf(ctx.target);
  const market = marketOfTicker(parsed.ticker, ctx.target.market, parsed.venue);
  const bookMarket = bookMarketOf(ctx.target.assetClass);
  const identity = [
    parsed.venue,
    market.ticker,
    market.family ?? '',
    market.contract === undefined ? '' : JSON.stringify(market.contract),
  ].join('\u0000');
  const bookNeed = useMemo<Need | undefined>(
    () => parsed.venue === '' || market.ticker === ''
      ? undefined
      : {
        kind: 'orderbook',
        venue: parsed.venue,
        symbol: market.ticker,
        ...(market.family === undefined ? {} : { family: market.family }),
        ...(market.contract === undefined ? {} : { contract: market.contract }),
      },
    [parsed.venue, market.ticker, market.family, market.contract],
  );
  const tradesNeed = useMemo<Need | undefined>(
    () => parsed.venue === '' || market.ticker === ''
      ? undefined
      : {
        kind: 'trades',
        venue: parsed.venue,
        symbol: market.ticker,
        ...(market.family === undefined ? {} : { family: market.family }),
        ...(market.contract === undefined ? {} : { contract: market.contract }),
      },
    [parsed.venue, market.ticker, market.family, market.contract],
  );

  const book = useDataNeed<DepthSnapshot>(bookNeed, { active: ctx.visible });
  const [trades, setTrades] = useState<readonly StreamTrade[]>([]);
  const [tradesOff, setTradesOff] = useState(false);

  useEffect(() => {
    setTrades([]);
    setTradesOff(false);
  }, [identity]);

  const onTrade = useCallback((trade: StreamTrade) => {
    setTrades((prev) => {
      const key = trade.id ?? `${trade.timestamp}\u0000${trade.price}\u0000${trade.amount}`;
      if (prev.some((one) => (one.id ?? `${one.timestamp}\u0000${one.price}\u0000${one.amount}`) === key)) return prev;
      const next = [trade, ...prev];
      return next.length > TRADE_LIMIT ? next.slice(0, TRADE_LIMIT) : next;
    });
  }, []);
  const tape = useDataJournal<StreamTrade>(tradesNeed, onTrade, { active: ctx.visible, enabled: !tradesOff });

  const tradesUnsupported = tape.status === 'error' && (tape.code === 'not-covered' || tape.code === 'unsupported');
  useEffect(() => {
    if (tradesUnsupported) setTradesOff(true);
  }, [tradesUnsupported]);

  const bookSlow = useSlow(book.status);
  const tapeSlow = useSlow(tape.status);

  const snapshot = book.status === 'ready'
    && Array.isArray(book.value?.bids)
    && Array.isArray(book.value?.asks)
    ? book.value
    : undefined;
  const presentation = useMemo(
    () => bookPresentationOf(bookMarket, parsed.ticker, ctx.locale, snapshot?.currency),
    [bookMarket, parsed.ticker, ctx.locale, snapshot?.currency],
  );
  const asks = useMemo(
    () => (snapshot === undefined ? [] : snapshot.asks.map((level) => ({ price: level.price, size: level.volume }))),
    [snapshot],
  );
  const bids = useMemo(
    () => (snapshot === undefined ? [] : snapshot.bids.map((level) => ({ price: level.price, size: level.volume }))),
    [snapshot],
  );
  const mid = useMemo<OrderBookMid | undefined>(() => {
    if (snapshot === undefined) return undefined;
    const bestBid = snapshot.bids[0]?.price;
    const bestAsk = snapshot.asks[0]?.price;
    const spread = bestBid === undefined || bestAsk === undefined ? undefined : bestAsk - bestBid;
    const center = bestBid === undefined || bestAsk === undefined ? undefined : (bestAsk + bestBid) / 2;
    const spreadPct = spread === undefined || center === undefined || center === 0 ? undefined : (spread / center) * 100;
    const priceOf = (value: number | undefined): string => (value === undefined ? '—' : presentation.format.price(value));
    return {
      bid: `${copy(ctx.locale, '买一', 'Bid')} ${priceOf(bestBid)}`,
      ask: `${copy(ctx.locale, '卖一', 'Ask')} ${priceOf(bestAsk)}`,
      spread: spread === undefined
        ? copy(ctx.locale, '价差 —', 'Spread —')
        : `${copy(ctx.locale, '价差', 'Spread')} ${priceOf(spread)}${spreadPct === undefined ? '' : ` (${spreadPct.toFixed(2)}%)`}`,
    };
  }, [snapshot, presentation, ctx.locale]);
  const timezone = snapshot?.timezone;
  const tapeFormat = useMemo<TradeTapeFormat>(() => ({
    time: (timestamp) => formatClock(timestamp, timezone),
    price: presentation.format.price,
    size: presentation.format.size,
  }), [presentation, timezone]);
  const tapeColumns = useMemo<TradeTapeColumns>(() => ({
    time: copy(ctx.locale, '时间', 'Time'),
    price: copy(ctx.locale, '价格', 'Price'),
    size: copy(ctx.locale, '数量', 'Size'),
  }), [ctx.locale]);
  const tapeRows = useMemo<readonly TradeTapeRow[]>(() => trades.map((trade) => ({
    id: trade.id ?? `${trade.timestamp}:${trade.price}:${trade.amount}`,
    timestamp: trade.timestamp,
    price: trade.price,
    size: trade.amount,
    ...(trade.side === undefined ? {} : { side: trade.side }),
  })), [trades]);
  const hasTape = trades.length > 0 && !tradesUnsupported;
  const bookAsOf = book.status === 'ready' ? book.asOf : undefined;
  const bookStale = book.status === 'ready' && book.stale;

  if (snapshot === undefined && !hasTape) {
    return bookState();
  }

  return createElement('div', {
    className: 'dsh-invest-detail-depth',
    'data-testid': 'stock-detail-depth',
    'data-market': bookMarket,
    'data-tape': tradesUnsupported ? 'off' : 'on',
  },
  createElement('div', { className: 'dsh-invest-detail-book' },
    createElement('div', { className: 'dsh-invest-detail-book-side' },
      snapshot === undefined ? bookState() : createElement(OrderBook, {
        asks,
        bids,
        columns: presentation.columns,
        format: presentation.format,
        totalBasis: presentation.totalBasis,
        ...(presentation.levelLabel === undefined ? {} : { levelLabel: presentation.levelLabel }),
        ...(mid === undefined ? {} : { mid }),
        askColor: 'var(--dsh-detail-up)',
        bidColor: 'var(--dsh-detail-down)',
        testIds: BOOK_TEST_IDS,
        label: copy(ctx.locale, '盘口', 'Order book'),
      }),
      tradesUnsupported
        ? createElement('p', { className: 'dsh-invest-detail-tape-note', 'data-testid': 'stock-detail-trades-note' },
          copy(ctx.locale, '该源不提供逐笔成交。', 'No tick-by-tick trades for this source.'))
        : null),
    tradesUnsupported ? null : createElement('div', { className: 'dsh-invest-detail-tape', 'data-testid': 'stock-detail-trades' },
      createElement(TradeTape, {
        rows: tapeRows,
        columns: tapeColumns,
        title: copy(ctx.locale, '逐笔成交', 'Trades'),
        count: trades.length,
        format: tapeFormat,
        buyColor: 'var(--dsh-detail-up)',
        sellColor: 'var(--dsh-detail-down)',
        testIds: TAPE_TEST_IDS,
        label: copy(ctx.locale, '逐笔成交', 'Trades'),
        ...(trades.length === 0 ? { empty: tapeEmpty() } : {}),
      })),
  ),
  snapshot === undefined ? null : footer(snapshot));

  /** 盘口列的三种非就绪状态。 */
  function bookState(): ReactNode {
    if (book.status === 'loading') {
      return createElement('div', { className: 'dsh-invest-detail-state', 'data-testid': 'stock-detail-loading' },
        bookSlow
          ? copy(ctx.locale, '暂未收到盘口，可重试。', 'No order book yet. Retry?')
          : copy(ctx.locale, '正在读取盘口…', 'Loading order book…'),
        bookSlow
          ? createElement('button', {
            type: 'button',
            className: 'dsh-invest-detail-retry',
            'data-testid': 'stock-detail-retry',
            onClick: () => { book.retry(); },
          }, copy(ctx.locale, '重试', 'Retry'))
          : null);
    }
    if (book.status === 'error') {
      const message = book.code === 'not-covered'
        ? copy(ctx.locale, '该标的暂不支持盘口。', 'No order book for this instrument.')
        : book.message || copy(ctx.locale, '盘口读取失败。', 'Failed to load the order book.');
      return createElement('div', {
        className: 'dsh-invest-detail-state dsh-invest-detail-error',
        'data-testid': 'stock-detail-error',
        role: 'alert',
      },
      message,
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-detail-retry',
        'data-testid': 'stock-detail-retry',
        onClick: () => { book.retry(); },
      }, copy(ctx.locale, '重试', 'Retry')));
    }
    return createElement('div', { className: 'dsh-invest-detail-state', 'data-testid': 'stock-detail-empty' },
      copy(ctx.locale, '暂无盘口数据。', 'No order book.'));
  }

  /** 逐笔列的非就绪状态；交给通用表的 `empty` 槽。 */
  function tapeEmpty(): ReactNode {
    if (tape.status === 'error') {
      return createElement('div', { className: 'dsh-invest-detail-tape-state', 'data-testid': 'stock-detail-trades-error' },
        tape.message || copy(ctx.locale, '逐笔读取失败。', 'Failed to load trades.'),
        createElement('button', {
          type: 'button',
          className: 'dsh-invest-detail-retry',
          'data-testid': 'stock-detail-trades-retry',
          onClick: () => { tape.retry(); },
        }, copy(ctx.locale, '重试', 'Retry')));
    }
    if (tape.status === 'loading') {
      return createElement('div', { className: 'dsh-invest-detail-tape-state', 'data-testid': 'stock-detail-trades-loading' },
        tapeSlow
          ? copy(ctx.locale, '尚未收到逐笔成交。', 'No trades yet.')
          : copy(ctx.locale, '正在读取逐笔…', 'Loading trades…'),
        tapeSlow
          ? createElement('button', {
            type: 'button',
            className: 'dsh-invest-detail-retry',
            'data-testid': 'stock-detail-trades-retry',
            onClick: () => { tape.retry(); },
          }, copy(ctx.locale, '重试', 'Retry'))
          : null);
    }
    return createElement('div', { className: 'dsh-invest-detail-tape-state', 'data-testid': 'stock-detail-trades-empty' },
      copy(ctx.locale, '等待成交…', 'Waiting for trades…'));
  }

  /** 盘口底部：数据时间、休市、非实时。 */
  function footer(value: DepthSnapshot): ReactNode {
    const stale = value.stale === true || bookStale;
    return createElement('div', { className: 'dsh-invest-detail-depth-foot' },
      createElement('span', { 'data-testid': 'stock-detail-depth-time' }, formatDateTime(bookAsOf, value.timezone)),
      value.marketClosed === true
        ? createElement('span', { className: 'dsh-invest-detail-badge', 'data-testid': 'stock-detail-market-closed' }, copy(ctx.locale, '休市', 'Closed'))
        : null,
      stale
        ? createElement('span', { className: 'dsh-invest-detail-stale', 'data-testid': 'stock-detail-stale' },
          value.note ?? copy(ctx.locale, '非实时行情。', 'Not a live quote.'))
        : null);
  }
}
