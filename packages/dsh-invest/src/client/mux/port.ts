// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情适配器端口：把 mux 客户端收成 `MarketStream` 需要的最小面。
 *
 * 为什么要有这一层：`MarketStream`（`client/chart/market-stream.ts`）是图表与
 * 行情页共用的旧接口，它的六个成员（四个订阅 + 状态 + connected）已经覆盖了
 * 消费方的全部需求。让新数据面实现同一个面，图表的调用点就不用跟着迁移——
 * 「换传输」不该顺带重写图表。
 *
 * 页面级 `connected` 的语义照旧：**socket 打开 且 bars 上游 live**。盘口/报价/
 * 成交各有自己的上游，它们的 retrying 不该让图表回退轮询。
 *
 * @module dsh-invest/client/mux/port
 */

import type { WatchlistDocument, WatchlistDocumentDelta } from '../../shared/watchlist.ts';
import type { OHLCV } from '@luxalgo/vela';
import { timeframeOfVela } from '../../shared/invest/timeframe.ts';
import type { ExecutorJournalFrame, ExecutorSessionView } from 'dsh-invest-executor-api';
import type { WatchlistQuote } from '../../shared/watchlist.ts';
import type { PortfolioView } from '../../shared/trading/portfolio.ts';
import { SESSION_JOURNAL_DATASET_ID, SESSION_VIEW_DATASET_ID } from '../../shared/invest/session.ts';
import type { DatasetEvent, DatasetVia } from '../../shared/invest/dataset.ts';
import { DETAIL_DATASET_IDS, type DetailResponse } from '../../shared/detail.ts';
import type { DetailStream, DetailStreamQuery } from '../detail-stream.ts';
import { dataError, type DataErrorCode } from '../../shared/market/result.ts';
import type { DepthSnapshot } from '../../shared/detail.ts';
import type { StreamBalance, StreamBidAsk, StreamFundingRate, StreamLiquidation, StreamMarkPrice, StreamMyTrade, StreamOrder, StreamPosition, StreamTicker, StreamTrade } from '../../shared/invest/stream.ts';
import type {
  BookHandler,
  DatasetDataHandler,
  DatasetErrorHandler,
  DatasetStreamHandle,
  StreamStatus,
  BookQuery,
  SeriesBarHandler,
  SeriesErrorHandler,
  SeriesQuery,
  TickerHandler,
  TickerQuery,
  TradeHandler,
  TradeQuery,
  MarkPriceHandler,
  MarkPriceQuery,
  FundingRateHandler,
  FundingRateQuery,
  LiquidationHandler,
  LiquidationQuery,
  BidsAsksHandler,
  BidsAsksQuery,
  BalanceHandler,
  OrderHandler,
  PositionHandler,
  MyTradeHandler,
  PrivateQuery,
} from '../stream-types.ts';
import type { QuotesDeltaFrame, QuotesRowsNeed } from '../quotes-api.ts';
import type { WatchlistFieldDecl } from '../../shared/watchlist-fields.ts';
import type { MuxClient, MuxFrameMeta, MuxNeed, MuxStreamStatus, MuxSubscription } from './client.ts';
import type { InvestAlertEvent } from '../../shared/invest/alerts.ts';
import { isOutboxMessage, type OutboxEvent } from '../../shared/invest/outbox.ts';
import type { InvestAlertsHandlers } from '../invest/types.ts';

/** `MarketStream` 消费方需要的六个成员。 */
export interface MarketPort {
  subscribeSeries(query: SeriesQuery, onBar: SeriesBarHandler, onError?: SeriesErrorHandler): () => void;
  subscribeBook(query: BookQuery, onBook: BookHandler, onError?: SeriesErrorHandler): () => void;
  subscribeTicker(query: TickerQuery, onTicker: TickerHandler, onError?: SeriesErrorHandler): () => void;
  subscribeTrades(query: TradeQuery, onTrade: TradeHandler, onError?: SeriesErrorHandler): () => void;
  subscribeMarkPrice(query: MarkPriceQuery, onPrice: MarkPriceHandler, onError?: SeriesErrorHandler): () => void;
  subscribeFundingRate(query: FundingRateQuery, onRate: FundingRateHandler, onError?: SeriesErrorHandler): () => void;
  subscribeLiquidations(query: LiquidationQuery, onLiquidation: LiquidationHandler, onError?: SeriesErrorHandler): () => void;
  subscribeBidsAsks(query: BidsAsksQuery, onQuote: BidsAsksHandler, onError?: SeriesErrorHandler): () => void;
  subscribeBalance(query: PrivateQuery, onBalance: BalanceHandler, onError?: SeriesErrorHandler): () => void;
  subscribeOrders(query: PrivateQuery, onOrder: OrderHandler, onError?: SeriesErrorHandler): () => void;
  subscribePositions(query: PrivateQuery, onPosition: PositionHandler, onError?: SeriesErrorHandler): () => void;
  subscribeMyTrades(query: PrivateQuery, onTrade: MyTradeHandler, onError?: SeriesErrorHandler): () => void;
  onStatus(callback: (connected: boolean) => void): () => void;
  readonly connected: boolean;
}

/** 对象载荷的守卫：非对象帧直接丢（与旧数据面「payload 必须是对象」一致）。 */
function recordOf(payload: unknown): Record<string, unknown> | undefined {
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : undefined;
}

/**
 * 用一条 mux 连接实现行情端口。
 * @param client - mux 客户端。
 * @returns 端口。
 */
export function createMuxMarketPort(client: MuxClient): MarketPort {
  /** bars 上游的状态；页面级 `connected` 只由它驱动。 */
  let marketStatus: MuxStreamStatus = 'live';
  let barsSubs = 0;
  const listeners = new Set<(connected: boolean) => void>();

  const isConnected = (): boolean => client.connected && marketStatus === 'live';

  function notify(): void {
    const connected = isConnected();
    for (const listener of [...listeners]) {
      try {
        listener(connected);
      } catch {
        // 单个监听者抛错不影响其他监听者。
      }
    }
  }

  // socket 状态变化也要转发给图表的轮询回退。
  const offConnection = client.onStatus(() => { notify(); });

  /** 订阅一个对象载荷；非对象帧丢弃。 */
  function subscribeObject(
    need: Parameters<MuxClient['subscribe']>[0],
    onPayload: (payload: Record<string, unknown>) => void,
    onError: SeriesErrorHandler | undefined,
    onStatus?: (status: MuxStreamStatus) => void,
  ): () => void {
    const sub: MuxSubscription = client.subscribe(need, {
      onFrame(payload) {
        const record = recordOf(payload);
        if (record === undefined) return;
        onPayload(record);
      },
      ...(onStatus === undefined ? {} : { onStatus }),
      ...(onError === undefined ? {} : { onError: (code, message) => { onError(code as never, message); } }),
    });
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      sub.stop();
    };
  }

  /**
   * 页面查询 → mux 的 `bars` 身份。
   *
   * 为什么必须映射而不是把 query 原样递过去：旧数据面的查询用 `ticker`（页面侧叫法），
   * 契约层的身份用 `symbol`（`SeriesKey`）。直接把 query 当 key 送到宿主，会得到
   * `err(bad-args: symbol 必须是非空字符串)` —— 图表于是**一条 bars 订阅都建不起来**，
   * 表现是 `/health.mux.logical === 0` 且图不刷新（真页面 e2e 抓到过）。
   * 非 bars 通道的身份不含周期（Hub 会把它们折成同一档），所以固定 `1m`。
   */
  function marketKeyOf(
    kind: 'bars' | 'orderbook' | 'ticker' | 'trades' | 'markPrice' | 'fundingRate' | 'liquidations' | 'bidsAsks',
    query: { venue: string; ticker?: string; timeframe?: string; session?: 'regular' | 'extended'; family?: string; contract?: unknown; depth?: number; limit?: number },
  ): Record<string, unknown> {
    return {
      venue: query.venue,
      symbol: query.ticker ?? '*',
      /*
       * Vela 的周期键是 `1`/`60`/`1D` 这种，契约层的 resolution 是 `1m`/`1h`/`1d`。
       * 旧数据面在发帧前用 `timeframeOfVela` 换过一次；这里漏掉的话，宿主会说
       * 「stream 不覆盖周期 60」，效果同样是**图表一条 bars 订阅都建不起来**。
       */
      timeframe: kind === 'bars'
        // 与旧数据面同一处转换：Vela 的周期键 → 契约层的 resolution。
        ? (timeframeOfVela((query.timeframe ?? '1m') as never) ?? query.timeframe ?? '1m')
        : '1m',
      /* 缺 family 时不猜：宿主按 venue 声明的市场补，补不出来就拒。 */
      ...(query.family === undefined ? {} : { family: query.family }),
      ...(query.contract === undefined ? {} : { contract: query.contract }),
      ...(query.session === undefined ? {} : { session: query.session }),
      ...(kind === 'orderbook' && query.depth !== undefined ? { depth: query.depth } : {}),
      ...(kind === 'bars' && query.limit !== undefined ? { limit: query.limit } : {}),
    };
  }

  function privateKeyOf(query: PrivateQuery): Record<string, unknown> {
    return {
      venue: query.venue,
      credential: query.credentialRef,
      symbol: query.ticker ?? '*',
      family: query.family ?? 'spot',
      ...(query.contract === undefined ? {} : { contract: query.contract }),
      ...(query.session === undefined ? {} : { session: query.session }),
    };
  }

  return {
    subscribeSeries(query, onBar, onError) {
      barsSubs += 1;
      const stop = subscribeObject(
        { kind: 'bars', key: marketKeyOf('bars', query) },
        (payload) => { onBar({ ...(payload as unknown as OHLCV) }); },
        onError,
        (status) => {
          if (status === marketStatus) return;
          marketStatus = status;
          notify();
        },
      );
      return () => {
        stop();
        barsSubs = Math.max(0, barsSubs - 1);
        // 最后一条 bars 订阅走了：页面级状态回到「未知即 live」，
        // 否则下一次订阅会继承上一条的 retrying。
        if (barsSubs === 0 && marketStatus !== 'live') {
          marketStatus = 'live';
          notify();
        }
      };
    },
    subscribeBook(query, onBook, onError) {
      return subscribeObject(
        { kind: 'orderbook', key: marketKeyOf('orderbook', query) },
        (payload) => { onBook(payload as unknown as DepthSnapshot); },
        onError,
      );
    },
    subscribeTicker(query, onTicker, onError) {
      return subscribeObject(
        { kind: 'ticker', key: marketKeyOf('ticker', query) },
        (payload) => { onTicker(payload as unknown as StreamTicker); },
        onError,
      );
    },
    subscribeTrades(query, onTrade, onError) {
      return subscribeObject(
        { kind: 'trades', key: marketKeyOf('trades', query) },
        (payload) => { onTrade(payload as unknown as StreamTrade); },
        onError,
      );
    },
    subscribeMarkPrice(query, onPrice, onError) {
      return subscribeObject(
        { kind: 'markPrice', key: marketKeyOf('markPrice', query) },
        (payload) => { onPrice(payload as unknown as StreamMarkPrice); },
        onError,
      );
    },
    subscribeFundingRate(query, onRate, onError) {
      return subscribeObject(
        { kind: 'fundingRate', key: marketKeyOf('fundingRate', query) },
        (payload) => { onRate(payload as unknown as StreamFundingRate); },
        onError,
      );
    },
    subscribeLiquidations(query, onLiquidation, onError) {
      return subscribeObject(
        { kind: 'liquidations', key: marketKeyOf('liquidations', { ...query, ticker: '*' }) },
        (payload) => { onLiquidation(payload as unknown as StreamLiquidation); },
        onError,
      );
    },
    subscribeBidsAsks(query, onQuote, onError) {
      return subscribeObject(
        { kind: 'bidsAsks', key: marketKeyOf('bidsAsks', query) },
        (payload) => { onQuote(payload as unknown as StreamBidAsk); },
        onError,
      );
    },
    subscribeBalance(query, onBalance, onError) {
      return subscribeObject(
        { kind: 'balance', key: privateKeyOf(query) },
        (payload) => { onBalance(payload as unknown as StreamBalance); },
        onError,
      );
    },
    subscribeOrders(query, onOrder, onError) {
      return subscribeObject(
        { kind: 'orders', key: privateKeyOf(query) },
        (payload) => { onOrder(payload as unknown as StreamOrder); },
        onError,
      );
    },
    subscribePositions(query, onPosition, onError) {
      return subscribeObject(
        { kind: 'positions', key: privateKeyOf(query) },
        (payload) => { onPosition(payload as unknown as StreamPosition); },
        onError,
      );
    },
    subscribeMyTrades(query, onTrade, onError) {
      return subscribeObject(
        { kind: 'myTrades', key: privateKeyOf(query) },
        (payload) => { onTrade(payload as unknown as StreamMyTrade); },
        onError,
      );
    },
    onStatus(callback) {
      listeners.add(callback);
      callback(isConnected());
      return () => { listeners.delete(callback); };
    },
    get connected() { return isConnected(); },
    // `dispose` 不在这里：端口的生命周期与 client 一致，由装配方统一收口。
  };
}

/** 把 mux 的错误码折成数据面码；不认识的按上游错误处理（可重试）。 */
function datasetErrorCodeOf(code: string): DataErrorCode {
  switch (code) {
    case 'bad-args':
      return 'bad-request';
    case 'not-covered':
      return 'not-covered';
    case 'rate-limited':
      return 'rate-limited';
    case 'not-implemented':
      return 'not-implemented';
    case 'malformed-source':
      return 'malformed-source';
    default:
      return 'upstream-error';
  }
}

/** `DatasetStore` 需要的四个面。 */
export interface DatasetPort {
  subscribeDataset(
    dataset: string,
    params: unknown,
    via: DatasetVia,
    onData: DatasetDataHandler,
    onError?: DatasetErrorHandler,
  ): DatasetStreamHandle;
  onStatus(callback: (connected: boolean) => void): () => void;
  readonly connected: boolean;
  readonly status: StreamStatus;
}

/**
 * 用一条 mux 连接实现 dataset 端口（`ctx.invest.data` 的后端）。
 *
 * 帧是 `DatasetEvent.data` 的裸载荷；这里补回 `asOf`/`stale`，并保留
 * 「这条订阅自己的状态」与「页面连接状态」两个层次——一张卡片的上游 down
 * 不该让整页的图表回退轮询。
 * @param client - mux 客户端。
 * @returns 端口。
 */
export function createMuxDatasetPort(client: MuxClient): DatasetPort {
  return {
    subscribeDataset(dataset, params, via, onData, onError) {
      let current: StreamStatus = 'retrying';
      /** 宿主实际服务的载荷版本；浏览器快照据此丢弃升版前的帧。 */
      let version: number | undefined;
      const listeners = new Set<(status: StreamStatus) => void>();
      const sub = client.subscribe(
        {
          kind: 'dataset',
          key: {
            dataset,
            params: params ?? {},
            ...(via === 'scene' ? { scene: true as const } : {}),
          },
        },
        {
          onFrame(payload, meta) {
            const event: DatasetEvent = {
              data: payload,
              asOf: meta.asOf ?? Date.now(),
              ...(meta.stale === true ? { stale: true as const } : {}),
              ...(meta.source === undefined ? {} : { source: meta.source }),
              ...(meta.degraded === true ? { degraded: true as const } : {}),
              ...(version === undefined ? {} : { version }),
            };
            onData(event);
          },
          onAck(ack) {
            version = ack.version;
          },
          onStatus(status) {
            current = status;
            for (const listener of [...listeners]) listener(status);
          },
          ...(onError === undefined
            ? {}
            : { onError: (code: string, message: string) => { onError(dataError(datasetErrorCodeOf(code), message)); } }),
        },
      );
      return {
        stop: () => { sub.stop(); },
        refresh: () => { sub.refresh(); },
        onStatus(callback) {
          listeners.add(callback);
          callback(current);
          return () => { listeners.delete(callback); };
        },
        get status() { return sub.status; },
      };
    },
    onStatus(callback) {
      return client.onStatus(callback);
    },
    get connected() { return client.connected; },
    get status() { return client.connected ? 'live' : 'retrying'; },
  };
}

const DETAIL_FALLBACK_CODES: ReadonlySet<string> = new Set(['not-covered', 'unsupported', 'not-implemented']);

/** 详情 section 的线上身份：内容走 dataset。 */
function detailNeedOf(query: DetailStreamQuery, fallback: boolean): MuxNeed {
  if (fallback) {
    return {
      kind: 'detail',
      key: {
        venue: query.venue,
        ticker: query.ticker,
        section: query.section,
        locale: query.locale,
        ...(query.assetClass === undefined ? {} : { assetClass: query.assetClass }),
        ...(query.market === undefined ? {} : { market: query.market }),
        ...(query.family === undefined ? {} : { family: query.family }),
      },
    };
  }
  return {
    kind: 'dataset',
    key: {
      dataset: DETAIL_DATASET_IDS[query.section],
      params: { venue: query.venue, ticker: query.ticker, locale: query.locale },
    },
  };
}

/**
 * 用一条 mux 连接实现详情端口（`sharedDetailStream()` 的首选后端）。
 *
 * 首屏仍由 HTTP 读负责，这里只接后续快照；`dispose()` 是 no-op —— 端口的生命周期
 * 跟 client 走，详情面板释放自己只该退订，不该关掉整条连接。
 * @param client - mux 客户端。
 * @returns 详情推送面。
 */
export function createMuxDetailPort(client: MuxClient): DetailStream {
  return {
    subscribe(query: DetailStreamQuery, onSnapshot, onError) {
      let stopped = false;
      let sub: MuxSubscription | undefined;
      const start = (fallback: boolean): void => {
        sub = client.subscribe(detailNeedOf(query, fallback), {
          onFrame(payload) {
            if (!stopped) onSnapshot(payload as DetailResponse<unknown>);
          },
          onError(code, message) {
            if (stopped) return;
            if (!fallback && DETAIL_FALLBACK_CODES.has(code)) {
              sub?.stop();
              start(true);
              return;
            }
            onError?.(code, message);
          },
        });
      };
      start(false);
      return () => {
        stopped = true;
        sub?.stop();
      };
    },
    onStatus(callback) { return client.onStatus(callback); },
    get connected() { return client.connected; },
    dispose() {
      // 端口是页面级单例：详情面板卸载只退订，连接留给其他页面用。
    },
  };
}

/** 页面级端口单例：图表门面每次解析它，避免把装配时的实例烧进缓存。 */
let installed: MarketPort | undefined;

/**
 * 装上/卸下页面级行情端口。
 * @param port - 端口；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxMarketPort(port: MarketPort | undefined): () => void {
  installed = port;
  return () => {
    if (installed === port) installed = undefined;
  };
}

/** 取页面级行情端口；没有 mux 时 undefined（调用方回退旧数据面）。 */
export function muxMarketPort(): MarketPort | undefined {
  return installed;
}

/** 页面级 dataset 端口单例。 */
let installedDataset: DatasetPort | undefined;

/**
 * 装上/卸下页面级 dataset 端口。
 * @param port - 端口；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxDatasetPort(port: DatasetPort | undefined): () => void {
  installedDataset = port;
  return () => {
    if (installedDataset === port) installedDataset = undefined;
  };
}

/** 取页面级 dataset 端口；没有 mux 时 undefined（调用方回退旧数据面）。 */
export function muxDatasetPort(): DatasetPort | undefined {
  return installedDataset;
}

/** 页面级详情端口单例。 */
let installedDetail: DetailStream | undefined;

/**
 * 装上/卸下页面级详情端口。
 * @param port - 端口；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxDetailPort(port: DetailStream | undefined): () => void {
  installedDetail = port;
  return () => {
    if (installedDetail === port) installedDetail = undefined;
  };
}

/** 取页面级详情端口；没有 mux 时 undefined（调用方回退旧数据面）。 */
export function muxDetailPort(): DetailStream | undefined {
  return installedDetail;
}

/** 执行视图的观察面（形状与 `ExecutorSessionStreamHandlers` 一致）。 */
export interface ExecutorViewHandlers {
  onView(view: ExecutorSessionView): void;
  onPatch?(patch: Partial<ExecutorSessionView>): void;
  onError?(error: Error): void;
}

/** 执行日志的观察面（形状与 `ExecutorJournalHandlers` 一致）。 */
export interface ExecutorJournalHandlers {
  onFrame(frame: ExecutorJournalFrame): void;
  onError?(error: Error): void;
}

/**
 * `executor-session-api` 需要的两条订阅面。
 *
 * 断流与重连都归订阅层：可重试错误由宿主重开上游，链路级 down 由 transport
 * 原地重放，页面拿到的 `onError` 只用于展示，不据此重建订阅。
 */
/** 权益曲线的一个点；带账户 id 是为了让页面自己筛选/汇总。 */
export interface ExecutorEquityPointView {
  readonly at: number;
  readonly equity: number;
  readonly cash: number;
  readonly positionsValue: number;
  readonly accountId?: string;
}

/** 权益曲线推送的处理面。 */
export interface ExecutorEquityHandlers {
  /** `hasOlder` 表示这一帧之前还有更早的点，页面据此决定是否继续向宿主翻页。 */
  onPoints(points: readonly ExecutorEquityPointView[], hasOlder: boolean): void;
  onError?(error: Error): void;
}

export interface ExecutorPort {
  subscribeView(sessionId: string, fromSeq: number, handlers: ExecutorViewHandlers, workspace?: string): () => void;
  subscribeJournal(sessionId: string, fromSeq: number, handlers: ExecutorJournalHandlers, workspace?: string): () => void;
  /** 权益历史由宿主合成；只在日志变化时推，不由页面轮询。 */
  subscribeEquity(sessionId: string, handlers: ExecutorEquityHandlers, workspace?: string): () => void;
  readonly connected: boolean;
}

/**
 * 宿主判终结的错误码：重订阅也不会变，端口要停订阅并让页面走兜底。
 *
 * 与 `host/mux/kinds/executor.ts` 的 `TERMINAL_CODES` 同义，另加连接级拒绝
 * （帧太大 / 订阅太多）。可重试错误不在这里 —— 那些由宿主自己重开上游。
 */
const EXECUTOR_TERMINAL_CODES: ReadonlySet<string> = new Set([
  'not-found', 'bad-args', 'bad-from-seq', 'internal', 'not-implemented',
  'frame-too-large', 'too-many-subscriptions',
]);

/**
 * 用一条 mux 连接实现执行会话的两条流。
 * @param client - mux 客户端。
 * @returns 端口。
 */
export function createMuxExecutorPort(client: MuxClient): ExecutorPort {
  /**
   * mux 是否已经放弃（`maxAttempts` 用完）。放弃后新建的订阅也要立刻看到同一条
   * 终态，否则页面的重试会静默挂住：它等的是错误，而新订阅只会停在 `retrying`。
   */
  let gaveUp = false;
  client.onStatus((connected) => {
    if (connected) gaveUp = false;
  });

  /** 已经放弃时，给新订阅者补一条终态错误。 */
  function signalDown(handlers: { onError?(error: Error): void }): void {
    if (!gaveUp || handlers.onError === undefined) return;
    queueMicrotask(() => { handlers.onError?.(new Error('executor-stream-down')); });
  }

  return {
    subscribeView(sessionId, fromSeq, handlers, workspace) {
      /*
       * 视图是 patch 流：丢一帧会让 `status`/`orders` 这类字段停在旧值，而 JSON 帧
       * 本身没有校验和。所以按 `seq` 自己看门 —— 跳号就要一份完整快照。
       * dataset 的 refresh 对 push source 没有语义，所以跳号时**重订阅 fromSeq:0**。
       */
      let lastSeq = 0;
      let refreshing = false;
      let reported = false;
      let sub: MuxSubscription | undefined;

      const fail = (error: Error): void => {
        if (reported) return;
        reported = true;
        sub?.stop();
        handlers.onError?.(error);
      };

      const start = (cursor: number): void => {
        sub = client.subscribe(
          {
            kind: 'dataset',
            key: {
              dataset: SESSION_VIEW_DATASET_ID,
              params: { sessionId, fromSeq: cursor },
            },
            ...(workspace === undefined ? {} : { workspace }),
          },
          {
            onFrame(payload) {
              if (typeof payload !== 'object' || payload === null) return;
              const event = payload as
                | { readonly type: 'view/replace'; readonly seq: number; readonly view: ExecutorSessionView }
                | { readonly type: 'view/patch'; readonly seq: number; readonly patch: Partial<ExecutorSessionView> };
              if (event.type === 'view/replace') {
                lastSeq = event.seq;
                refreshing = false;
                handlers.onView(event.view);
                return;
              }
              if (event.type !== 'view/patch') return;
              // 重放与重复帧：已经在更后面就不回退。
              if (lastSeq !== 0 && event.seq <= lastSeq) return;
              if (lastSeq !== 0 && event.seq > lastSeq + 1) {
                if (refreshing) return;
                refreshing = true;
                sub?.stop();
                start(0);
                return;
              }
              lastSeq = event.seq;
              handlers.onPatch?.(event.patch);
            },
            onStatus(status) {
              if (status !== 'down') return;
              /*
               * 链路级 down（transport 放弃）与宿主终结错误要分开：前者订阅还留在
               * 客户端的注册表里，transport 的 60s 复查一旦重新握手，客户端会按当前
               * 订阅集重放；后者才是宿主说这条上游不再产帧。
               */
              if (!client.connected) return;
              gaveUp = true;
              fail(new Error('executor-stream-down'));
            },
            onError(code, message) {
              if (EXECUTOR_TERMINAL_CODES.has(code)) {
                gaveUp = true;
                fail(new Error(`executor-session-stream-${code}:${message}`));
                return;
              }
              // 可重试错误：宿主自己重开上游，订阅不动，页面也不该重建它。
              handlers.onError?.(new Error(`executor-session-stream-${code}:${message}`));
            },
          },
        );
      };
      start(fromSeq);
      signalDown(handlers);
      return () => {
        reported = true;
        sub?.stop();
      };
    },
    subscribeEquity(sessionId, handlers, workspace) {
      let reported = false;
      let sub: MuxSubscription | undefined;
      const fail = (error: Error): void => {
        if (reported) return;
        reported = true;
        sub?.stop();
        handlers.onError?.(error);
      };
      sub = client.subscribe({
        kind: 'exec-equity',
        key: { sessionId },
        ...(workspace === undefined ? {} : { workspace }),
      }, {
        onFrame(payload) {
          const record = recordOf(payload);
          const raw = record?.['points'];
          if (!Array.isArray(raw)) return;
          const points: ExecutorEquityPointView[] = [];
          for (const row of raw) {
            const item = recordOf(row);
            if (item === undefined) continue;
            const at = item['at'];
            const equity = item['equity'];
            const cash = item['cash'];
            const positionsValue = item['positionsValue'];
            const accountId = item['accountId'];
            if (typeof at !== 'number' || typeof equity !== 'number') continue;
            if (typeof cash !== 'number' || typeof positionsValue !== 'number') continue;
            points.push({
              at, equity, cash, positionsValue,
              ...(typeof accountId === 'string' && accountId !== '' ? { accountId } : {}),
            });
          }
          handlers.onPoints(points, record?.['hasOlder'] === true);
        },
        onStatus(status) {
          if (status !== 'down') return;
          // 链路级 down 只影响 transport：订阅留着，重连后由客户端重放。
          if (!client.connected) return;
          fail(new Error('executor-equity-down'));
        },
        onError(code, message) {
          if (EXECUTOR_TERMINAL_CODES.has(code)) {
            fail(new Error(`executor-equity-${code}:${message}`));
            return;
          }
          // 同上：可重试错误由宿主自愈，停订阅会把一次抖动变成永久 HTTP 兜底。
          handlers.onError?.(new Error(`executor-equity-${code}:${message}`));
        },
      });
      if (gaveUp) signalDown(handlers);
      return () => {
        reported = true;
        sub?.stop();
      };
    },
    subscribeJournal(sessionId, fromSeq, handlers, workspace) {
      /*
       * 日志按 `seq` 合并，重放同一段是幂等的（`merge` 按 seq 去重），所以这里
       * 不做过滤：断线后宿主从同一个 `fromSeq` 重开，窗口自己把重复帧吃掉；
       * 真有缺口时窗口会用一次分页请求补齐。
       */
      let reported = false;
      let sub: MuxSubscription | undefined;
      const fail = (error: Error): void => {
        if (reported) return;
        reported = true;
        sub?.stop();
        handlers.onError?.(error);
      };
      sub = client.subscribe(
        {
          kind: 'dataset',
          key: {
            dataset: SESSION_JOURNAL_DATASET_ID,
            params: { sessionId, fromSeq },
          },
          ...(workspace === undefined ? {} : { workspace }),
        },
        {
          onFrame(payload) {
            if (typeof payload !== 'object' || payload === null) return;
            handlers.onFrame(payload as ExecutorJournalFrame);
          },
          onError(code, message) {
            fail(new Error(`executor-journal-${code}:${message}`));
          },
        },
      );
      signalDown(handlers);
      return () => {
        reported = true;
        sub?.stop();
      };
    },
    get connected() { return client.connected; },
  };
}

/** 页面级执行会话端口单例。 */
let installedExecutor: ExecutorPort | undefined;

/**
 * 装上/卸下页面级执行会话端口。
 * @param port - 端口；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxExecutorPort(port: ExecutorPort | undefined): () => void {
  installedExecutor = port;
  return () => {
    if (installedExecutor === port) installedExecutor = undefined;
  };
}

/** 取页面级执行会话端口；没有 mux 时 undefined（调用方回退 fetch-SSE）。 */
export function muxExecutorPort(): ExecutorPort | undefined {
  return installedExecutor;
}

/** 报价帧的处理面。 */
type QuotesHandlers = {
  onQuotes(quotes: readonly WatchlistQuote[]): void;
  onQuotesDelta?(delta: QuotesDeltaFrame): void;
  onStatus?(status: MuxStreamStatus): void;
  onError?(code: string, message: string): void;
};

/** 报价订阅面：自选、资产与画布共用。 */
export interface QuotesPort {
  /** 可见行 × 可见列字段。 */
  subscribeRows(need: QuotesRowsNeed, handlers: QuotesHandlers): () => void;
}

/** 把一条 quotes 订阅的帧/状态/错误接到调用方。 */
function subscribeQuotes(
  client: MuxClient,
  key: Record<string, unknown>,
  handlers: QuotesHandlers,
): () => void {
  const sub = client.subscribe({ kind: 'quotes', key }, {
    onFrame(payload) {
      const record = recordOf(payload);
      if (record === undefined) return;
      const delta = record['delta'];
      if (delta !== undefined && handlers.onQuotesDelta !== undefined) {
        const row = recordOf(delta);
        const upsert = row?.['upsert'];
        const base = record['base'];
        const seq = record['seq'];
        if (!Array.isArray(upsert) || typeof base !== 'number' || typeof seq !== 'number') return;
        handlers.onQuotesDelta({ upsert: upsert as readonly WatchlistQuote[], base, seq });
        return;
      }
      const quotes = record['quotes'];
      if (!Array.isArray(quotes)) return;
      handlers.onQuotes(quotes as readonly WatchlistQuote[]);
    },
    ...(handlers.onStatus === undefined ? {} : { onStatus: handlers.onStatus }),
    ...(handlers.onError === undefined ? {} : { onError: handlers.onError }),
  });
  return () => { sub.stop(); };
}

/**
 * 用一条 mux 连接实现报价订阅。
 *
 * 帧是 `{ quotes }`（与 HTTP `/watchlist/quotes` 的响应同形），所以调用方拿到的
 * 形状与以前的轮询完全一致 —— 换的只是「谁去查」。
 * @param client - mux 客户端。
 * @returns 端口。
 */
export function createMuxQuotesPort(client: MuxClient): QuotesPort {
  return {
    subscribeRows(need, handlers) {
      return subscribeQuotes(client, {
        rows: need.rows.map((row) => ({ ...row })),
        ...(need.fields === undefined ? {} : { fields: [...need.fields] }),
        ...(need.refreshSec === undefined ? {} : { refreshSec: need.refreshSec }),
        ...(need.delta === true ? { delta: true } : {}),
      }, handlers);
    },
  };
}

/** 页面级报价端口单例。 */
let installedQuotes: QuotesPort | undefined;

/**
 * 装上/卸下页面级报价端口。
 * @param port - 端口；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxQuotesPort(port: QuotesPort | undefined): () => void {
  installedQuotes = port;
  return () => {
    if (installedQuotes === port) installedQuotes = undefined;
  };
}

/** 取页面级报价端口；没有 mux 时 undefined（调用方回退自选插件的 HTTP 轮询）。 */
export function muxQuotesPort(): QuotesPort | undefined {
  return installedQuotes;
}

/** 预警事件订阅面（mux `alerts` kind）。 */
export interface AlertsPort {
  subscribe(key: { readonly alertId?: string }, handlers: InvestAlertsHandlers): () => void;
}

/** 用 mux 连接订阅预警事件。 */
export function createMuxAlertsPort(client: MuxClient): AlertsPort {
  return {
    subscribe(key, handlers) {
      const sub = client.subscribe({
        kind: 'alerts',
        key: key.alertId === undefined ? {} : { alertId: key.alertId },
      }, {
        onFrame(payload) {
          const record = recordOf(payload);
          if (record === undefined) return;
          const type = record['type'];
          if (type !== 'hit' && type !== 'changed' && type !== 'status') return;
          if (typeof record['alertId'] !== 'string') return;
          handlers.onAlert(record as unknown as InvestAlertEvent);
        },
        ...(handlers.onStatus === undefined ? {} : { onStatus: handlers.onStatus }),
        ...(handlers.onError === undefined ? {} : { onError: handlers.onError }),
      });
      return () => { sub.stop(); };
    },
  };
}

/** 页面级预警端口单例。 */
let installedAlerts: AlertsPort | undefined;

/**
 * 装上/卸下页面级预警端口。
 * @param port - 端口；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxAlertsPort(port: AlertsPort | undefined): () => void {
  installedAlerts = port;
  return () => {
    if (installedAlerts === port) installedAlerts = undefined;
  };
}

/** 取页面级预警端口；没有 mux 时 undefined（价格预警回退轮询）。 */
export function muxAlertsPort(): AlertsPort | undefined {
  return installedAlerts;
}

/** 一条组合帧（与 HTTP `/trading/portfolios` 的响应同形）。 */
export interface PortfoliosFrame {
  readonly portfolios: readonly PortfolioView[];
  readonly failures: readonly { readonly id: string; readonly message: string }[];
}

/** 组合帧的处理面。 */
export type PortfoliosHandlers = {
  onPortfolios(frame: PortfoliosFrame, meta: MuxFrameMeta): void;
  onDelta?(delta: PortfoliosDeltaFrame, meta: MuxFrameMeta): void;
  onStatus?(status: MuxStreamStatus): void;
  onError?(code: string, message: string): void;
};

/** 组合增量帧。 */
export interface PortfoliosDeltaFrame {
  readonly upsert: readonly PortfolioView[];
  readonly remove: readonly string[];
  readonly failures: readonly { readonly id: string; readonly message: string }[];
  readonly base: number;
  readonly seq: number;
}

/** 组合订阅面。 */
export interface PortfoliosPort {
  subscribe(
    need: { readonly refreshSec?: number; readonly workspace?: string; readonly delta?: boolean },
    handlers: PortfoliosHandlers,
  ): { stop(): void; refresh(): void };
}

function failuresOf(value: unknown): { readonly id: string; readonly message: string }[] {
  if (!Array.isArray(value)) return [];
  const rows: { id: string; message: string }[] = [];
  for (const item of value) {
    const record = recordOf(item);
    const id = record?.['id'];
    const message = record?.['message'];
    if (typeof id === 'string' && id !== '' && typeof message === 'string' && message !== '') {
      rows.push({ id, message });
    }
  }
  return rows;
}

function portfoliosFrameOf(payload: unknown): PortfoliosFrame | undefined {
  const record = recordOf(payload);
  if (record === undefined || !Array.isArray(record['portfolios'])) return undefined;
  return {
    portfolios: record['portfolios'] as readonly PortfolioView[],
    failures: failuresOf(record['failures']),
  };
}

/**
 * 用一条 mux 连接实现组合订阅。
 * @param client - mux 客户端。
 * @returns 端口。
 */
export function createMuxPortfoliosPort(client: MuxClient): PortfoliosPort {
  return {
    subscribe(need, handlers) {
      const sub = client.subscribe({
        kind: 'portfolios',
        key: {
          ...(need.refreshSec === undefined ? {} : { refreshSec: need.refreshSec }),
          ...(need.workspace === undefined ? {} : { workspace: need.workspace }),
          ...(need.delta === true ? { delta: true } : {}),
        },
      }, {
        onFrame(payload, meta) {
          const record = recordOf(payload);
          const delta = record?.['delta'];
          if (record !== undefined && delta !== undefined && handlers.onDelta !== undefined) {
            const row = recordOf(delta);
            const upsert = row?.['upsert'];
            const remove = row?.['remove'];
            const base = record['base'];
            const seq = record['seq'];
            if (Array.isArray(upsert) && Array.isArray(remove) && typeof base === 'number' && typeof seq === 'number') {
              handlers.onDelta({
                upsert: upsert as readonly PortfolioView[],
                remove: remove.filter((id): id is string => typeof id === 'string' && id !== ''),
                failures: failuresOf(record['failures']),
                base,
                seq,
              }, meta);
              return;
            }
          }
          const frame = portfoliosFrameOf(payload);
          if (frame !== undefined) handlers.onPortfolios(frame, meta);
        },
        ...(handlers.onStatus === undefined ? {} : { onStatus: handlers.onStatus }),
        ...(handlers.onError === undefined ? {} : { onError: handlers.onError }),
      });
      return {
        stop: () => { sub.stop(); },
        refresh: () => { sub.refresh(); },
      };
    },
  };
}

/** 页面级组合端口单例。 */
let installedPortfolios: PortfoliosPort | undefined;

/**
 * 装上/卸下页面级组合端口。
 * @param port - 端口；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxPortfoliosPort(port: PortfoliosPort | undefined): () => void {
  installedPortfolios = port;
  return () => {
    if (installedPortfolios === port) installedPortfolios = undefined;
  };
}

/** 取页面级组合端口；没有 mux 时 undefined。 */
export function muxPortfoliosPort(): PortfoliosPort | undefined {
  return installedPortfolios;
}

/** 自选文档帧：首帧完整，增量帧只带 delta。 */
export interface WatchlistDocumentFrame {
  readonly revision: number;
  readonly source: 'file' | 'backup' | 'default';
  readonly document?: WatchlistDocument;
  readonly delta?: WatchlistDocumentDelta;
  /** 字段目录；随首帧下发，变化时再带一次。 */
  readonly fields?: readonly WatchlistFieldDecl[];
}

/** 自选文档订阅的处理面。 */
export interface WatchlistDocumentHandlers {
  onDocument(frame: WatchlistDocumentFrame, meta: MuxFrameMeta): void;
  onStatus?(status: MuxStreamStatus): void;
  onError?(code: string, message: string): void;
}

/** 自选文档订阅面。 */
export interface WatchlistDocumentPort {
  subscribe(
    need: { readonly scope?: 'global'; readonly workspace?: string; readonly delta?: boolean },
    handlers: WatchlistDocumentHandlers,
  ): { stop(): void; refresh(): void };
}

function watchlistFrameOf(payload: unknown): WatchlistDocumentFrame | undefined {
  const record = recordOf(payload);
  if (record === undefined) return undefined;
  const revision = record['revision'];
  const source = record['source'];
  const document = record['document'];
  const delta = record['delta'];
  const fields = record['fields'];
  if (typeof revision !== 'number' || !Number.isFinite(revision)) return undefined;
  if (source !== 'file' && source !== 'backup' && source !== 'default') return undefined;
  if (document !== undefined && (typeof document !== 'object' || document === null || Array.isArray(document))) return undefined;
  if (delta !== undefined && (typeof delta !== 'object' || delta === null || Array.isArray(delta))) return undefined;
  if (fields !== undefined && !Array.isArray(fields)) return undefined;
  if (document === undefined && delta === undefined && fields === undefined) return undefined;
  return {
    revision,
    source,
    ...(document === undefined ? {} : { document: document as WatchlistDocument }),
    ...(delta === undefined ? {} : { delta: delta as WatchlistDocumentDelta }),
    ...(fields === undefined ? {} : { fields: fields as readonly WatchlistFieldDecl[] }),
  };
}

/**
 * 用一条 mux 连接实现自选文档订阅。
 * @param client - mux 客户端。
 * @returns 端口。
 */
export function createMuxWatchlistPort(client: MuxClient): WatchlistDocumentPort {
  return {
    subscribe(need, handlers) {
      const sub = client.subscribe({
        kind: 'watchlist',
        key: {
          ...(need.scope === undefined ? {} : { scope: need.scope }),
          ...(need.workspace === undefined ? {} : { workspace: need.workspace }),
          ...(need.delta === true ? { delta: true } : {}),
        },
      }, {
        onFrame(payload, meta) {
          const frame = watchlistFrameOf(payload);
          if (frame !== undefined) handlers.onDocument(frame, meta);
        },
        ...(handlers.onStatus === undefined ? {} : { onStatus: handlers.onStatus }),
        ...(handlers.onError === undefined ? {} : { onError: handlers.onError }),
      });
      return {
        stop: () => { sub.stop(); },
        refresh: () => { sub.refresh(); },
      };
    },
  };
}

/** 页面级自选文档端口单例。 */
let installedWatchlist: WatchlistDocumentPort | undefined;

/**
 * 装上/卸下页面级自选文档端口。
 * @param port - 端口；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxWatchlistPort(port: WatchlistDocumentPort | undefined): () => void {
  installedWatchlist = port;
  return () => {
    if (installedWatchlist === port) installedWatchlist = undefined;
  };
}

/** 取页面级自选文档端口；没有 mux 时 undefined。 */
export function muxWatchlistPort(): WatchlistDocumentPort | undefined {
  return installedWatchlist;
}

/** outbox 实时事件订阅面（mux `outbox` kind）。 */
export interface OutboxPort {
  subscribe(handlers: {
    readonly onEvent: (event: OutboxEvent) => void;
    readonly onStatus?: (connected: boolean) => void;
  }): () => void;
}

/** 用 mux 连接订阅消息中心事件。 */
export function createMuxOutboxPort(client: MuxClient): OutboxPort {
  return {
    subscribe(handlers) {
      const sub = client.subscribe({ kind: 'outbox', key: {} }, {
        onFrame(payload) {
          const record = recordOf(payload);
          if (record === undefined) return;
          if (record['type'] === 'message') {
            if (!isOutboxMessage(record['message'])) return;
            handlers.onEvent({ type: 'message', message: record['message'] });
            return;
          }
          if (record['type'] !== 'read') return;
          const ids = Array.isArray(record['ids'])
            ? record['ids'].filter((id): id is string => typeof id === 'string' && id !== '')
            : undefined;
          if (typeof record['readAt'] !== 'string') return;
          handlers.onEvent({
            type: 'read',
            ...(ids === undefined ? {} : { ids }),
            ...(record['all'] === true ? { all: true } : {}),
            readAt: record['readAt'],
          });
        },
        ...(handlers.onStatus === undefined ? {} : { onStatus: (status) => { handlers.onStatus?.(status === 'live'); } }),
      });
      return () => { sub.stop(); };
    },
  };
}

/** 页面级 outbox 端口单例。 */
let installedOutbox: OutboxPort | undefined;

/**
 * 装上/卸下页面级 outbox 端口。
 * @param port - 端口；undefined 表示卸下。
 * @returns 幂等撤销（只摘自己装的那一个）。
 */
export function installMuxOutboxPort(port: OutboxPort | undefined): () => void {
  installedOutbox = port;
  return () => {
    if (installedOutbox === port) installedOutbox = undefined;
  };
}

/** 取页面级 outbox 端口；没有 mux 时 undefined（列表只剩本地缓存）。 */
export function muxOutboxPort(): OutboxPort | undefined {
  return installedOutbox;
}
