// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { useEffect, useRef, useState } from 'react';
import type { OrderBookLevel, TicketTicker } from './types.ts';

/**
 * Provider ticket 的盘口数据接缝。
 *
 * 和通用 Ticket 同一条规则：`loadBook` 只负责首屏，后续更新走 `subscribeBook`
 * （核心接 market 的 `orderbook` 通道），不轮询。provider 自定义卡只需要拿返回的
 * 档位画 `OrderBook`，不用自己管订阅生命周期。
 */
export interface OrderBookFeedOptions {
  readonly venue: string;
  readonly instrument: string;
  /** 市场身份：`executor.marketType`。缺席（执行器已不在注册表）就不订盘口。 */
  readonly market?: string;
  readonly book?: readonly OrderBookLevel[];
  readonly loadBook?: (venue: string, instrument: string, market: string) => Promise<readonly OrderBookLevel[]>;
  readonly subscribeBook?: (venue: string, instrument: string, market: string, onLevels: (levels: readonly OrderBookLevel[]) => void) => () => void;
}

/** 盘口视图：档位 + 首帧是否还在路上。 */
export interface OrderBookFeedState {
  readonly levels: readonly OrderBookLevel[];
  /** 首帧还没到。空档位 + 这个标记要画「正在读取」，不是「暂无盘口」。 */
  readonly loading: boolean;
}

export function useOrderBookFeed(options: OrderBookFeedOptions): OrderBookFeedState {
  const { venue, instrument } = options;
  const market = options.market;
  const [levels, setLevels] = useState<readonly OrderBookLevel[]>(() => options.book ?? []);
  const [loading, setLoading] = useState<boolean>(() => (options.book?.length ?? 0) === 0);
  const loadBookRef = useRef(options.loadBook);
  const subscribeBookRef = useRef(options.subscribeBook);
  const liveBook = useRef(false);
  useEffect(() => { loadBookRef.current = options.loadBook; }, [options.loadBook]);
  useEffect(() => { subscribeBookRef.current = options.subscribeBook; }, [options.subscribeBook]);
  useEffect(() => {
    let alive = true;
    liveBook.current = false;
    const seeded = options.book !== undefined && options.book.length > 0 ? options.book : undefined;
    setLevels(seeded ?? []);
    setLoading(seeded === undefined && instrument !== '' && market !== undefined && market !== '');
    if (instrument === '' || market === undefined || market === '') return () => { alive = false; };
    const load = loadBookRef.current;
    const subscribe = subscribeBookRef.current;
    if (load !== undefined) {
      void load(venue, instrument, market)
        .then((next) => { if (alive && !liveBook.current) { setLevels(next); setLoading(false); } })
        .catch(() => { if (alive && !liveBook.current) setLoading(false); });
    } else if (subscribe === undefined) {
      // 既没有首屏也没有推送：不会再有下一帧，不要一直转。
      setLoading(false);
    }
    const off = subscribe?.(venue, instrument, market, (next) => {
      if (!alive) return;
      liveBook.current = true;
      setLevels(next);
      setLoading(false);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [venue, instrument, market]);
  return { levels, loading };
}

/** 只要档位的旧接缝；新代码用 `useOrderBookFeed` 才能区分「还没到」与「空盘口」。 */
export function useOrderBook(options: OrderBookFeedOptions): readonly OrderBookLevel[] {
  return useOrderBookFeed(options).levels;
}


export interface TickerFeedOptions {
  readonly venue: string;
  readonly instrument: string;
  readonly market?: string;
  readonly subscribeTicker?: (venue: string, instrument: string, market: string, onTick: (tick: TicketTicker) => void) => () => void;
}

/** provider 票据的最新价/买卖一接缝；只订阅，不轮询。 */
export function useTickerFeed(options: TickerFeedOptions): TicketTicker | undefined {
  const { venue, instrument, market } = options;
  const [ticker, setTicker] = useState<TicketTicker | undefined>(undefined);
  const subscribeRef = useRef(options.subscribeTicker);
  useEffect(() => { subscribeRef.current = options.subscribeTicker; }, [options.subscribeTicker]);
  useEffect(() => {
    const subscribe = subscribeRef.current;
    if (subscribe === undefined || instrument === '' || market === undefined || market === '') {
      setTicker(undefined);
      return undefined;
    }
    let alive = true;
    let off: (() => void) | undefined;
    try {
      off = subscribe(venue, instrument, market, (next) => {
        if (alive) setTicker(next);
      });
    } catch {
      setTicker(undefined);
      return undefined;
    }
    return () => {
      alive = false;
      off?.();
    };
  }, [venue, instrument, market]);
  return ticker;
}
