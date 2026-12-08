// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话盘口：`orderbook` 通道的查询与 `DepthSnapshot` → ticket 的档位。
 *
 * 取数走 market 的 `orderbook` 通道；这里不猜价格，空盘口返回空数组。
 */

import type { OrderBookLevel } from 'dsh-invest-executor-ticket';
import type { DepthSnapshot } from '../shared/detail.ts';
import { marketOfKey } from '../shared/invest/identity.ts';
import type { BookQuery, PushQuery } from './stream-types.ts';
import type { MarketStream } from './chart/market-stream.ts';
import { marketIdentityIn, marketIdentityOfTicker } from './chart/venue-market.ts';
import { hostVenueInfo } from './chart/host-provider.ts';
import { withSessionHeader } from './session.ts';

/** 盘口首帧的等待上限：页面 socket 握手 + 宿主建上游都要时间。 */
const BOOK_FIRST_TIMEOUT_MS = 10_000;

/**
 * instrument → 盘口查询。
 *
 * instrument 已经是行情面 ticker（`linear-usdt:BTC/USDT:USDT`、`700.HK`），
 * 盘口与图表/详情读的是同一份身份，**不要**再按上游符号改写它：把
 * `ANT/USDT:USDT` 的斜杠去掉会得到 `ANTUSDT:USDT`，provider 会把它读成
 * 「venue=ANTUSDT、symbol=USDT」并订阅一个不存在的标的 —— 首帧永远不来，
 * 盘口停在空态，而同一个标的的 K 线/报价是通的。
 *
 * 市场身份取 ticker 自带的市场键前缀（`linear-usdt:` / `inverse-btc:`）或执行器自带的
 * `marketType`。**不能缺这一级**：长桥的 stream 只声明 `stock`、Polymarket 只声明
 * `prediction`，而客户端缺省是 `spot` —— ticker 没有市场键时，订阅在宿主能力检查
 * 那一行就被判 `not-covered`，盘口永远空着。
 */
export function pushQueryOf(venue: string, instrument: string, market: string): PushQuery {
  const info = hostVenueInfo(venue);
  /* ticker 自带的市场键优先于执行器的粗 marketType（旧口径以 ticker 为准）。 */
  const identity = marketIdentityOfTicker(instrument, info)
    ?? marketIdentityIn(info, market)
    ?? marketOfKey(market.trim().toLowerCase());
  return {
    venue,
    ticker: instrument,
    ...(identity === undefined ? {} : { family: identity.family }),
    ...(identity?.contract === undefined ? {} : { contract: identity.contract }),
  };
}

/*
 * 盘口默认要 10 档：票据只画 7 档，但币安部分档位流的 10 档比 5 档多不了多少，
 * 而 5 档在 7 行的票据里会短一截。查询身份与其余行情通道共用 `pushQueryOf`。
 */
export function bookQueryOf(venue: string, instrument: string, market: string): BookQuery {
  return { ...pushQueryOf(venue, instrument, market), depth: 10 };
}

/** DepthSnapshot 的档位 → ticket 的 OrderBookLevel；首屏与推送共用。 */
export function depthLevelsOf(data: Pick<DepthSnapshot, 'asks' | 'bids'>): readonly OrderBookLevel[] {
  // 线上帧可能只带一侧（休市的源、只给买盘的上游）；在帧回调里抛错会连订阅一起断掉。
  const asks = Array.isArray(data.asks) ? data.asks : [];
  const bids = Array.isArray(data.bids) ? data.bids : [];
  return [
    ...asks.map((level) => ({ price: String(level.price), qty: String(level.volume), side: 'ask' as const })),
    ...bids.map((level) => ({ price: String(level.price), qty: String(level.volume), side: 'bid' as const })),
  ];
}

/** ticket 要的两个盘口接缝：首屏一次快照 + 后续推送。 */
export interface BookFeed {
  readonly loadBook: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  readonly subscribeBook: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
}

/**
 * 造一组盘口读取。
 *
 * 首屏与推送必须是**同一条查询**：Hub 按 `(venue, symbol …)` 收成同一个 topic，
 * 两条不同的查询会各建一份上游，而首屏那条失败时票据只能看到空数组。
 *
 * 首帧等不到时返回空数组（票据画空态），但推送订阅不撤 —— 迟到的那一帧仍会补上。
 * @param stream - 页面唯一的行情面；测试可注入替身。
 * @param firstFrameTimeoutMs - 首屏上限；缺省 10s。
 * @returns ticket 的 `loadBook` / `subscribeBook`。
 */
export interface MarketFactTicker {
  readonly last?: number;
  readonly bid?: number;
  readonly ask?: number;
  readonly changePct?: number;
}

export interface MarketFactMarkPrice {
  readonly markPrice: number;
  readonly indexPrice?: number;
}

export interface MarketFactFundingRate {
  readonly fundingRate: number;
  readonly nextFundingTime?: number;
}

export interface MarketFactsFeed {
  readonly subscribeTicker: (venue: string, instrument: string, market: string, onTick: (tick: MarketFactTicker) => void) => () => void;
  readonly subscribeMarkPrice: (venue: string, instrument: string, market: string, onPrice: (price: MarketFactMarkPrice) => void) => () => void;
  readonly subscribeFundingRate: (venue: string, instrument: string, market: string, onRate: (rate: MarketFactFundingRate) => void) => () => void;
}

/** 推送报价连不上时改读 REST 快照；返回 undefined 表示这次没读到。 */
export type QuoteFallback = (query: {
  readonly venue: string;
  readonly ticker: string;
  readonly market: string;
}) => Promise<MarketFactTicker | undefined>;

/** 行情源身份；A 股 ETF 的盘口/报价可能来自另一个有该通道的 provider。 */
export interface MarketSource {
  readonly venue: string;
  readonly ticker: string;
}

export type MarketSourceOf = (query: { readonly venue: string; readonly ticker: string; readonly market: string }) => MarketSource;

export interface MarketFactsOptions {
  /** 报价兜底；缺省打宿主的 `/router/quote`。 */
  readonly quote?: QuoteFallback;
  /** 行情源映射；缺省同 venue/ticker。 */
  readonly sourceOf?: MarketSourceOf;
  /** 首帧宽限：这段时间内推送没来就开始兜底轮询。 */
  readonly firstFrameTimeoutMs?: number;
  /** 兜底轮询间隔。 */
  readonly pollMs?: number;
}

const QUOTE_FIRST_TIMEOUT_MS = 3_000;
const QUOTE_POLL_MS = 5_000;

/**
 * 默认的报价兜底：宿主的 REST 报价（`/router/quote` 走 venue 的快照切面）。
 *
 * 推送流（尤其境外交易所的 WS）在某些网络里连不上，票据的价格就会永远空着；
 * REST 通常仍可达，至少让价格显示出来。
 */
async function readRouterQuote(query: { readonly venue: string; readonly ticker: string; readonly market: string }): Promise<MarketFactTicker | undefined> {
  try {
    const params = new URLSearchParams({ venue: query.venue, ticker: query.ticker });
    if (query.market.trim() !== '') params.set('market', query.market.trim());
    const response = await fetch(`/dsh-invest/router/quote?${params.toString()}`, { headers: withSessionHeader({ accept: 'application/json' }) });
    if (!response.ok) return undefined;
    const payload = await response.json() as { data?: { ticker?: { price?: unknown; changePct?: unknown } } };
    const row = payload?.data?.ticker;
    const last = typeof row?.price === 'number' && Number.isFinite(row.price) ? row.price : undefined;
    const changePct = typeof row?.changePct === 'number' && Number.isFinite(row.changePct) ? row.changePct : undefined;
    if (last === undefined && changePct === undefined) return undefined;
    return {
      ...(last === undefined ? {} : { last }),
      ...(changePct === undefined ? {} : { changePct }),
    };
  } catch {
    return undefined;
  }
}

/**
 * 票据需要的最新价 / 标记价 / 资金费率。
 *
 * 推送走页面唯一的 mux 连接。最新价多一条 REST 兜底：宽限期内没帧、或订阅被
 * 判失败时改读 `/router/quote`，推送恢复后立刻停掉 —— 网络连不上境外交易所的
 * 推送时，价格不该永远停在 `—`。
 * @param stream - 页面行情面。
 * @param options - 兜底报价与节奏；测试可注入。
 * @returns 三个订阅函数。
 */
export function createMarketFactsFeed(
  stream: Pick<MarketStream, 'subscribeTicker' | 'subscribeMarkPrice' | 'subscribeFundingRate'>,
  options: MarketFactsOptions = {},
): MarketFactsFeed {
  const quote = options.quote ?? readRouterQuote;
  const firstFrameTimeoutMs = options.firstFrameTimeoutMs ?? QUOTE_FIRST_TIMEOUT_MS;
  const pollMs = options.pollMs ?? QUOTE_POLL_MS;
  const sourceOf = (venue: string, ticker: string, market: string): MarketSource =>
    options.sourceOf?.({ venue, ticker, market }) ?? { venue, ticker };
  return {
    subscribeTicker: (venue, instrument, market, onTick) => {
      const source = sourceOf(venue, instrument, market);
      let stopped = false;
      let live = false;
      let timer: ReturnType<typeof setInterval> | undefined;
      let grace: ReturnType<typeof setTimeout> | undefined;
      const stopPolling = (): void => {
        if (grace !== undefined) {
          clearTimeout(grace);
          grace = undefined;
        }
        if (timer === undefined) return;
        clearInterval(timer);
        timer = undefined;
      };
      const poll = async (): Promise<void> => {
        const tick = await quote({ venue: source.venue, ticker: source.ticker, market });
        if (!stopped && tick !== undefined) onTick(tick);
      };
      const startPolling = (): void => {
        if (stopped || live || timer !== undefined) return;
        if (grace !== undefined) {
          clearTimeout(grace);
          grace = undefined;
        }
        void poll();
        timer = setInterval(() => { void poll(); }, pollMs);
      };
      grace = setTimeout(startPolling, firstFrameTimeoutMs);
      const off = stream.subscribeTicker(
        pushQueryOf(source.venue, source.ticker, market),
        (tick) => {
          live = true;
          stopPolling();
          onTick({
            ...(tick.last === undefined ? {} : { last: tick.last }),
            ...(tick.bid === undefined ? {} : { bid: tick.bid }),
            ...(tick.ask === undefined ? {} : { ask: tick.ask }),
            ...(tick.changePct === undefined ? {} : { changePct: tick.changePct }),
          });
        },
        () => { startPolling(); },
      );
      return () => {
        stopped = true;
        stopPolling();
        off();
      };
    },
    subscribeMarkPrice: (venue, instrument, market, onPrice) => {
      const source = sourceOf(venue, instrument, market);
      return stream.subscribeMarkPrice(
        pushQueryOf(source.venue, source.ticker, market),
        (price) => onPrice({
          markPrice: price.markPrice,
          ...(price.indexPrice === undefined ? {} : { indexPrice: price.indexPrice }),
        }),
        () => { /* 同上 */ },
      );
    },
    subscribeFundingRate: (venue, instrument, market, onRate) => {
      const source = sourceOf(venue, instrument, market);
      return stream.subscribeFundingRate(
        pushQueryOf(source.venue, source.ticker, market),
        (rate) => onRate({
          fundingRate: rate.fundingRate,
          ...(rate.nextFundingTime === undefined ? {} : { nextFundingTime: rate.nextFundingTime }),
        }),
        () => { /* 同上 */ },
      );
    },
  };
}

export function createBookFeed(
  stream: Pick<MarketStream, 'subscribeBook'>,
  firstFrameTimeoutMs = BOOK_FIRST_TIMEOUT_MS,
  sourceOf?: MarketSourceOf,
): BookFeed {
  const source = (venue: string, ticker: string, market: string): MarketSource =>
    sourceOf?.({ venue, ticker, market }) ?? { venue, ticker };
  const loadBook = (venue: string, instrument: string, market: string): Promise<readonly OrderBookLevel[]> => new Promise((resolve) => {
    let settled = false;
    let off: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (levels: readonly OrderBookLevel[]): void => {
      if (settled) return;
      settled = true;
      off?.();
      if (timer !== undefined) clearTimeout(timer);
      resolve(levels);
    };
    const data = source(venue, instrument, market);
    off = stream.subscribeBook(
      bookQueryOf(data.venue, data.ticker, market),
      (book) => finish(depthLevelsOf(book)),
      () => finish([]),
    );
    if (settled) off();
    timer = setTimeout(() => { finish([]); }, firstFrameTimeoutMs);
  });

  const subscribeBook = (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void): (() => void) => {
    const data = source(venue, instrument, market);
    return stream.subscribeBook(
      bookQueryOf(data.venue, data.ticker, market),
      (book) => onLevels(depthLevelsOf(book)),
      () => { /* 保留上一份；Hub 会在同一 topic 上重连并回放 last */ },
    );
  };

  return { loadBook, subscribeBook };
}
