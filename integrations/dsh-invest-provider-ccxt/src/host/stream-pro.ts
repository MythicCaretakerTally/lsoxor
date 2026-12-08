// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * CCXT Pro 的 K 线推送 → `ConnectionDriver`。
 *
 * ccxt 自己维护 WebSocket、重连与市场表；这一层只做三件事：把 unified 周期的
 * 映射交给 ccxt、把 `watchOHLCV` 的数组折成 `FeedBar`、把「出现更晚一根」翻译成
 * 上一根的 `closed`。重连链仍归 Hub：`frames` 结束（上游抛错）后由 Hub 重新
 * `connect` 一次。
 *
 * @module dsh-invest-provider-ccxt/host/stream-pro
 */

import type {
  ConnectionDriver,
  ConnectionInit,
  DepthSnapshot,
  FeedBar,
  FetchJson,
  StreamFrame,
  StreamSpec,
} from 'dsh-invest';
import { enableSandbox } from './exchange.ts';
import { exchangeIdOfVenue } from '../shared/descriptor.ts';
import {
  ccxtProxyConfig,
  createClientCache,
  loadCcxtProExchange,
  type CcxtExchangeLike,
  type CcxtLoader,
} from './venue.ts';

/** 契约层周期 → ccxt unified 周期；拼不出来时 undefined。 */
export type CcxtTimeframeOf = (timeframe: string) => string | undefined;

/** 一个按出站面/代理复用的 Pro 客户端缓存；三个通道共用同一份。 */
export type CcxtProClients = (
  fetchJson: FetchJson,
  exchange: string,
  config?: Readonly<Record<string, unknown>>,
) => Promise<CcxtExchangeLike>;

/** 单条连接允许积压的帧数上限（与其它 provider 的驱动一致）。 */
const MAX_QUEUED_FRAMES = 1024;

/** 一根 ccxt OHLCV 行；形状不认识时 undefined。 */
function barOf(row: unknown): FeedBar | undefined {
  if (!Array.isArray(row) || row.length < 5) return undefined;
  const [time, open, high, low, close, volume] = row as readonly unknown[];
  if (typeof time !== 'number' || !Number.isFinite(time)) return undefined;
  for (const value of [open, high, low, close]) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  }
  return {
    time,
    open: open as number,
    high: high as number,
    low: low as number,
    close: close as number,
    ...(typeof volume === 'number' && Number.isFinite(volume) ? { volume } : {}),
  };
}

/** 造一个 CCXT Pro K 线驱动。 */
export function connectCcxtProBars(
  velaOf: CcxtTimeframeOf,
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  // 一个出站面（工作区）一个交易所一份 Pro 客户端；同一客户端的 watchOHLCV 可多路复用。
  return async (init) => {
    const first = init.specs[0];
    if (first === undefined) throw new Error('ccxt: 这条连接没有可用的 spec');
    const timeframe = velaOf(first.series.timeframe);
    if (timeframe === undefined) throw new Error(`ccxt: 不支持的周期 ${first.series.timeframe}`);
    const ticker = first.series.symbol;
    const exchangeId = exchangeIdOfVenue(first.series.venue) ?? first.series.venue;

    const exchange: CcxtExchangeLike = await clients(
      init.port.fetchJson,
      exchangeId,
      ccxtProxyConfig(init.proxyUrl),
    );
    if (typeof exchange.watchOHLCV !== 'function' || exchange.has?.['watchOHLCV'] !== true) {
      throw new Error(`ccxt: ${exchangeId} 没有 watchOHLCV`);
    }

    const queue: StreamFrame[] = [];
    let wake: (() => void) | undefined;
    let ended = false;
    let last: FeedBar | undefined;
    let lastTime = 0;
    let lastClosedTime = 0;

    const notify = (): void => { wake?.(); wake = undefined; };
    const push = (bar: FeedBar, closedBar = false): void => {
      if (ended) return;
      if (closedBar && bar.time <= lastClosedTime) return;
      queue.push({
        kind: 'frame',
        key: first.key,
        payload: bar,
        ...(closedBar ? { closed: true } : {}),
      });
      if (closedBar) lastClosedTime = bar.time;
      if (queue.length > MAX_QUEUED_FRAMES) queue.shift();
      notify();
    };
    const emitRow = (row: unknown): void => {
      const bar = barOf(row);
      if (bar === undefined) return;
      if (bar.time < lastTime) return;
      if (last !== undefined && bar.time > lastTime) push(last, true);
      last = bar;
      lastTime = bar.time;
      push(bar);
    };

    /*
     * `ready` 由第一帧兑现，而不是在 `connect` 里 await：Hub 的 `readyTimeoutMs`
     * 只覆盖 `driver.ready`，在 connect 里等首帧会让握手超时永远不生效。
     */
    let resolveReady: (() => void) | undefined;
    let rejectReady: ((error: unknown) => void) | undefined;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    const pump = async (): Promise<void> => {
      const rows = await exchange.watchOHLCV!(ticker, timeframe);
      if (ended) return;
      resolveReady?.();
      resolveReady = undefined;
      for (const row of rows) emitRow(row);
      while (!ended) {
        const next = await exchange.watchOHLCV!(ticker, timeframe);
        if (ended) return;
        for (const row of next) emitRow(row);
      }
    };

    void pump().catch((error: unknown) => {
      // 首帧失败 = 这次订阅失败（调用方回退轮询）；之后的失败 = 帧流结束，
      // Hub 的 slot 会按退避重连。
      ended = true;
      rejectReady?.(error);
      rejectReady = undefined;
      notify();
    });

    return {
      ready,
      subscribe(spec: StreamSpec) {
        if (spec.key === first.key) return;
      },
      unsubscribe(spec: StreamSpec) {
        if (spec.key === first.key) return;
      },
      frames: {
        async *[Symbol.asyncIterator]() {
          while (!ended) {
            const frame = queue.shift();
            if (frame !== undefined) {
              yield frame;
              continue;
            }
            await new Promise<void>((resolve) => { wake = resolve; });
          }
          while (queue.length > 0) yield queue.shift()!;
        },
      },
      async close() {
        ended = true;
        try {
          const result = exchange.unwatchOHLCV?.(ticker, timeframe);
          if (result !== undefined) void Promise.resolve(result).catch(() => {});
        } catch {
          // 上游已经断了；关闭路径不能反过来打断释放。
        }
        notify();
      },
    };
  };
}

/** 一个数值字段；只认有限数。 */
function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 一个对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** ccxt 的 side 只有 buy/sell；其它值不带。 */
function sideOf(value: unknown): 'buy' | 'sell' | undefined {
  return value === 'buy' || value === 'sell' ? value : undefined;
}

/** ccxt 的盘口档位：`[price, amount]`，两段都必须是有限数。 */
function depthLevelsOf(value: unknown): readonly { readonly price: number; readonly volume: number }[] {
  if (!Array.isArray(value)) return [];
  const levels: { price: number; volume: number }[] = [];
  for (const raw of value) {
    if (!Array.isArray(raw) || raw.length < 2) continue;
    const price = numberOf(raw[0]);
    const volume = numberOf(raw[1]);
    if (price === undefined || volume === undefined) continue;
    levels.push({ price, volume });
  }
  return levels;
}

/** ccxt `watchOrderBook` → `DepthSnapshot`；只保留前 N 档（N 由 spec.depth 决定）。 */
function orderBookPayload(result: unknown, spec: StreamSpec, now: number): unknown {
  const row = recordOf(result);
  if (row === undefined) return undefined;
  const limit = Math.max(1, Math.min(20, spec.depth ?? 5));
  const bids = depthLevelsOf(row['bids']).slice(0, limit);
  const asks = depthLevelsOf(row['asks']).slice(0, limit);
  if (bids.length === 0 && asks.length === 0) return undefined;
  return {
    bids,
    asks,
    asOf: numberOf(row['timestamp']) ?? now,
  } satisfies DepthSnapshot;
}

/** ccxt ticker → StreamTicker；字段缺失就不写，不补 0。 */
function tickerPayload(result: unknown, now: number): unknown {
  const row = recordOf(result);
  if (row === undefined) return undefined;
  const timestamp = numberOf(row['timestamp']) ?? now;
  const last = numberOf(row['last']) ?? numberOf(row['close']);
  const bid = numberOf(row['bid']);
  const ask = numberOf(row['ask']);
  const open = numberOf(row['open']);
  const high = numberOf(row['high']);
  const low = numberOf(row['low']);
  const prevClose = numberOf(row['previousClose']);
  const changePct = numberOf(row['percentage']);
  const baseVolume = numberOf(row['baseVolume']);
  const quoteVolume = numberOf(row['quoteVolume']);
  if (last === undefined && bid === undefined && ask === undefined) return undefined;
  return {
    ...(last === undefined ? {} : { last }),
    ...(bid === undefined ? {} : { bid }),
    ...(ask === undefined ? {} : { ask }),
    ...(open === undefined ? {} : { open }),
    ...(high === undefined ? {} : { high }),
    ...(low === undefined ? {} : { low }),
    ...(prevClose === undefined ? {} : { prevClose }),
    ...(changePct === undefined ? {} : { changePct }),
    ...(baseVolume === undefined ? {} : { baseVolume }),
    ...(quoteVolume === undefined ? {} : { quoteVolume }),
    timestamp,
  };
}

/** 一条待入队帧。 */
interface PayloadFrame {
  readonly payload: unknown;
  readonly closed?: boolean;
}

/**
 * 一支 CCXT Pro 的 `watch*` 循环 → `ConnectionDriver`。
 *
 * 与 bars 驱动分开：bars 要判断「上一根是否收盘」，ticker/trades 只需要把每次
 * resolve 的结果折成帧。共同的账（Pro 客户端、ready 超时、队列、退订）在这里。
 */
function connectCcxtProWatch<S>(
  options: {
    readonly channel: 'ticker' | 'trades' | 'orderbook';
    readonly flag:
      | 'watchTicker' | 'watchTrades' | 'watchOrderBook' | 'watchMarkPrice' | 'watchFundingRate'
      | 'watchLiquidations' | 'watchBidsAsks'
      | 'watchBalance' | 'watchOrders' | 'watchPositions' | 'watchMyTrades';
    /** 私有流的凭据解析；返回 undefined 表示没有配置。 */
    auth?(spec: StreamSpec): Promise<Readonly<Record<string, string>> | undefined>;
    watch(exchange: CcxtExchangeLike, spec: StreamSpec): Promise<unknown>;
    unwatch?(exchange: CcxtExchangeLike, spec: StreamSpec): void;
    state(): S;
    frames(result: unknown, spec: StreamSpec, state: S, now: number): readonly PayloadFrame[];
  },
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return async (init) => {
    const first = init.specs[0];
    if (first === undefined) throw new Error('ccxt: 这条连接没有可用的 spec');
    const exchangeId = exchangeIdOfVenue(first.series.venue) ?? first.series.venue;
    const credentials = options.auth === undefined ? undefined : await options.auth(first);
    if (options.auth !== undefined && credentials === undefined) {
      throw new Error(`ccxt: ${exchangeId} 缺少私有流凭据`);
    }
    // 私有连接独占 SDK 实例，避免重连时复用旧密钥或旧环境。
    const privateStream = options.auth !== undefined;
    const sandbox = privateStream && first.credentialRef?.startsWith('testnet:');
    const acquire = privateStream ? createClientCache(load) : clients;
    const exchange = await acquire(
      init.port.fetchJson,
      exchangeId,
      {
        ...ccxtProxyConfig(init.proxyUrl),
        ...(credentials ?? {}),
        ...(sandbox ? { sandbox: true } : {}),
        ...(first.credentialRef === undefined ? {} : { credentialRef: first.credentialRef }),
      },
    ).catch((error: unknown) => {
      throw privateStream ? new Error('ccxt-private-stream-unavailable') : error;
    });
    if (sandbox) await enableSandbox(exchange);
    if (exchange.has?.[options.flag] !== true) {
      if (privateStream) await exchange.close?.();
      throw new Error(`ccxt: ${exchangeId} 没有 ${options.flag}`);
    }

    const queue: StreamFrame[] = [];
    const state = options.state();
    let wake: (() => void) | undefined;
    let ended = false;
    let resolveReady: (() => void) | undefined;
    let rejectReady: ((error: unknown) => void) | undefined;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    const notify = (): void => { wake?.(); wake = undefined; };
    const push = (frame: PayloadFrame): void => {
      if (ended || frame.payload === undefined) return;
      queue.push({ kind: 'frame', key: first.key, payload: frame.payload, ...(frame.closed === true ? { closed: true } : {}) });
      if (queue.length > MAX_QUEUED_FRAMES) queue.shift();
      notify();
    };
    const pump = async (): Promise<void> => {
      let firstResult = true;
      while (!ended) {
        const result = await options.watch(exchange, first);
        if (ended) return;
        if (firstResult) {
          firstResult = false;
          resolveReady?.();
          resolveReady = undefined;
        }
        for (const frame of options.frames(result, first, state, Date.now())) push(frame);
      }
    };
    void pump().catch((error: unknown) => {
      ended = true;
      rejectReady?.(privateStream ? new Error('ccxt-private-stream-failed') : error);
      rejectReady = undefined;
      notify();
    });

    return {
      ready,
      subscribe(spec: StreamSpec) {
        if (spec.key === first.key) return;
      },
      unsubscribe(spec: StreamSpec) {
        if (spec.key === first.key) return;
      },
      frames: {
        async *[Symbol.asyncIterator]() {
          while (!ended) {
            const frame = queue.shift();
            if (frame !== undefined) {
              yield frame;
              continue;
            }
            await new Promise<void>((resolve) => { wake = resolve; });
          }
          while (queue.length > 0) yield queue.shift()!;
        },
      },
      async close() {
        ended = true;
        try {
          if (privateStream) await exchange.close?.();
          else options.unwatch?.(exchange, first);
        } catch {
          // 关闭路径不能反过来打断释放。
        }
        notify();
      },
    };
  };
}

/** CCXT Pro 的实时报价驱动。 */
export function connectCcxtProTicker(
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch({
    channel: 'ticker',
    flag: 'watchTicker',
    watch: (exchange, spec) => exchange.watchTicker!(spec.series.symbol),
    unwatch: (exchange, spec) => { void exchange.unwatchTicker?.(spec.series.symbol)?.catch(() => {}); },
    state: () => undefined,
    frames: (result, _spec, _state, now) => {
      const payload = tickerPayload(result, now);
      return payload === undefined ? [] : [{ payload }];
    },
  }, load, clients);
}

/** CCXT Pro 的逐笔成交驱动；按 id/时间+价+量去重，源一次可能回整批缓存。 */
export function connectCcxtProTrades(
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch<Set<string>>({
    channel: 'trades',
    flag: 'watchTrades',
    watch: (exchange, spec) => exchange.watchTrades!(spec.series.symbol),
    unwatch: (exchange, spec) => { void exchange.unwatchTrades?.(spec.series.symbol)?.catch(() => {}); },
    state: () => new Set<string>(),
    frames: (result, _spec, seen, now) => {
      const all = Array.isArray(result) ? result : (result === undefined || result === null ? [] : [result]);
      // 有些交易所首帧回整本成交缓存；只发最近的 100 笔，避免新订阅被历史刷屏。
      const rows = all.length > 100 ? all.slice(-100) : all;
      const frames: PayloadFrame[] = [];
      for (const raw of rows) {
        const row = recordOf(raw);
        if (row === undefined) continue;
        const price = numberOf(row['price']);
        const amount = numberOf(row['amount']);
        if (price === undefined || amount === undefined) continue;
        const timestamp = numberOf(row['timestamp']) ?? now;
        const id = typeof row['id'] === 'string' ? row['id'] : undefined;
        const key = id ?? `${timestamp}:${price}:${amount}`;
        if (seen.has(key)) continue;
        // 防止长连接把整本成交缓存留在内存里；清掉后最坏重发一轮，由客户端按 id 去重。
        if (seen.size >= 2048) seen.clear();
        seen.add(key);
        frames.push({
          payload: {
            ...(id === undefined ? {} : { id }),
            price,
            amount,
            ...(sideOf(row['side']) === undefined ? {} : { side: sideOf(row['side'])! }),
            timestamp,
          },
        });
      }
      return frames;
    },
  }, load, clients);
}

/** CCXT Pro 的原生盘口驱动；有 `watchOrderBook` 的交易所直接走推送。 */
export function connectCcxtProOrderBook(
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch({
    channel: 'orderbook',
    flag: 'watchOrderBook',
    watch: (exchange, spec) => exchange.watchOrderBook!(spec.series.symbol, spec.depth),
    unwatch: (exchange, spec) => { void exchange.unwatchOrderBook?.(spec.series.symbol)?.catch(() => {}); },
    state: () => undefined,
    frames: (result, spec, _state, now) => {
      const payload = orderBookPayload(result, spec, now);
      return payload === undefined ? [] : [{ payload }];
    },
  }, load, clients);
}

/** 标记价：`watchMarkPrice` 的返回值。 */
function markPricePayload(result: unknown, now: number): unknown {
  const row = recordOf(result);
  if (row === undefined) return undefined;
  const markPrice = numberOf(row['markPrice']);
  if (markPrice === undefined) return undefined;
  const indexPrice = numberOf(row['indexPrice']);
  return {
    markPrice,
    ...(indexPrice === undefined ? {} : { indexPrice }),
    timestamp: numberOf(row['timestamp']) ?? now,
  };
}

/** 资金费率：`watchFundingRate` 的返回值。 */
function fundingRatePayload(result: unknown, now: number): unknown {
  const row = recordOf(result);
  if (row === undefined) return undefined;
  const fundingRate = numberOf(row['fundingRate']);
  if (fundingRate === undefined) return undefined;
  const next = numberOf(row['nextFundingTimestamp']) ?? numberOf(row['nextFundingTime']);
  return {
    fundingRate,
    ...(next === undefined ? {} : { nextFundingTime: next }),
    timestamp: numberOf(row['timestamp']) ?? now,
  };
}

/** 强平方向：ccxt 可能给 buy/sell，也可能给 long/short（持仓方向）。 */
function liquidationSideOf(value: unknown): 'buy' | 'sell' | undefined {
  if (value === 'buy' || value === 'sell') return value;
  // long 被强平 = 卖出；short 被强平 = 买入。
  if (value === 'long') return 'sell';
  if (value === 'short') return 'buy';
  return undefined;
}

/** 最优买卖档：`watchBidsAsks` 可能回单条 ticker，也可能回 `{symbol: ticker}`。 */
function bidsAsksPayload(result: unknown, spec: StreamSpec, now: number): unknown {
  const outer = recordOf(result);
  if (outer === undefined) return undefined;
  const row = (() => {
    if (outer['bid'] !== undefined || outer['ask'] !== undefined) return outer;
    const direct = recordOf(outer[spec.series.symbol]);
    if (direct !== undefined) return direct;
    const first = Object.values(outer).find((value) => recordOf(value) !== undefined);
    return first === undefined ? undefined : recordOf(first);
  })();
  if (row === undefined) return undefined;
  const bid = numberOf(row['bid']);
  const ask = numberOf(row['ask']);
  if (bid === undefined && ask === undefined) return undefined;
  const bidVolume = numberOf(row['bidVolume']);
  const askVolume = numberOf(row['askVolume']);
  return {
    ...(bid === undefined ? {} : { bid }),
    ...(bidVolume === undefined ? {} : { bidVolume }),
    ...(ask === undefined ? {} : { ask }),
    ...(askVolume === undefined ? {} : { askVolume }),
    timestamp: numberOf(row['timestamp']) ?? now,
  };
}

/** 标记价驱动。 */
export function connectCcxtProMarkPrice(
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch({
    channel: 'ticker',
    flag: 'watchMarkPrice',
    watch: (exchange, spec) => exchange.watchMarkPrice!(spec.series.symbol),
    unwatch: (exchange, spec) => { void exchange.unwatchMarkPrice?.(spec.series.symbol)?.catch(() => {}); },
    state: () => undefined,
    frames: (result, _spec, _state, now) => {
      const payload = markPricePayload(result, now);
      return payload === undefined ? [] : [{ payload }];
    },
  }, load, clients);
}

/** 资金费率驱动。 */
export function connectCcxtProFundingRate(
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch({
    channel: 'ticker',
    flag: 'watchFundingRate',
    watch: (exchange, spec) => exchange.watchFundingRate!(spec.series.symbol),
    unwatch: (exchange, spec) => { void exchange.unwatchFundingRate?.(spec.series.symbol)?.catch(() => {}); },
    state: () => undefined,
    frames: (result, _spec, _state, now) => {
      const payload = fundingRatePayload(result, now);
      return payload === undefined ? [] : [{ payload }];
    },
  }, load, clients);
}

/** 最优买卖档驱动。 */
export function connectCcxtProBidsAsks(
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch({
    channel: 'ticker',
    flag: 'watchBidsAsks',
    watch: (exchange, spec) => exchange.watchBidsAsks!(spec.series.symbol === '*' ? [] : [spec.series.symbol]),
    unwatch: (exchange, spec) => {
      void exchange.unwatchBidsAsks?.(spec.series.symbol === '*' ? [] : [spec.series.symbol])?.catch(() => {});
    },
    state: () => undefined,
    frames: (result, spec, _state, now) => {
      const payload = bidsAsksPayload(result, spec, now);
      return payload === undefined ? [] : [{ payload }];
    },
  }, load, clients);
}

/** 强平驱动：`watchLiquidations` 没有 symbol 参数，一条连接收全市场。 */
export function connectCcxtProLiquidations(
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch({
    channel: 'trades',
    flag: 'watchLiquidations',
    watch: (exchange) => exchange.watchLiquidations!(),
    unwatch: (exchange) => { void exchange.unwatchLiquidations?.()?.catch(() => {}); },
    state: () => undefined,
    frames: (result, _spec, _state, now) => {
      const rows = Array.isArray(result) ? result : (result === undefined || result === null ? [] : [result]);
      const frames: PayloadFrame[] = [];
      for (const raw of rows) {
        const row = recordOf(raw);
        if (row === undefined) continue;
        const price = numberOf(row['price']);
        const amount = numberOf(row['amount']);
        const side = liquidationSideOf(row['side']);
        if (price === undefined || amount === undefined || side === undefined) continue;
        const id = typeof row['id'] === 'string' ? row['id'] : undefined;
        const symbol = typeof row['symbol'] === 'string' ? row['symbol'] : undefined;
        frames.push({
          payload: {
            ...(id === undefined ? {} : { id }),
            ...(symbol === undefined ? {} : { symbol }),
            side,
            price,
            amount,
            timestamp: numberOf(row['timestamp']) ?? now,
          },
        });
      }
      return frames;
    },
  }, load, clients);
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 币种 → 数值；坏值丢弃，不补 0。 */
function numberMapOf(value: unknown): Record<string, number> {
  const row = recordOf(value);
  if (row === undefined) return {};
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(row)) {
    const number = numberOf(raw);
    if (number !== undefined) out[key] = number;
  }
  return out;
}

function orderFrames(result: unknown, now: number): readonly PayloadFrame[] {
  const rows = Array.isArray(result) ? result : (result === undefined || result === null ? [] : [result]);
  const frames: PayloadFrame[] = [];
  for (const raw of rows) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const symbol = textOf(row['symbol']);
    if (symbol === undefined) continue;
    const price = numberOf(row['price']);
    const amount = numberOf(row['amount']);
    const filled = numberOf(row['filled']);
    const remaining = numberOf(row['remaining']);
    frames.push({
      payload: {
        ...(textOf(row['id']) === undefined ? {} : { id: textOf(row['id'])! }),
        ...(textOf(row['clientOrderId']) === undefined ? {} : { clientOrderId: textOf(row['clientOrderId'])! }),
        symbol,
        ...(textOf(row['type']) === undefined ? {} : { type: textOf(row['type'])! }),
        ...(row['side'] === 'buy' || row['side'] === 'sell' ? { side: row['side'] } : {}),
        ...(price === undefined ? {} : { price }),
        ...(amount === undefined ? {} : { amount }),
        ...(filled === undefined ? {} : { filled }),
        ...(remaining === undefined ? {} : { remaining }),
        ...(textOf(row['status']) === undefined ? {} : { status: textOf(row['status'])! }),
        ...(numberOf(row['timestamp']) === undefined ? { timestamp: now } : { timestamp: numberOf(row['timestamp'])! }),
      },
    });
  }
  return frames;
}

function positionFrames(result: unknown, now: number): readonly PayloadFrame[] {
  const rows = Array.isArray(result) ? result : (result === undefined || result === null ? [] : [result]);
  const frames: PayloadFrame[] = [];
  for (const raw of rows) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const symbol = textOf(row['symbol']);
    if (symbol === undefined) continue;
    const contracts = numberOf(row['contracts']);
    const contractSize = numberOf(row['contractSize']);
    const entryPrice = numberOf(row['entryPrice']);
    const markPrice = numberOf(row['markPrice']);
    const liquidationPrice = numberOf(row['liquidationPrice']);
    const unrealizedPnl = numberOf(row['unrealizedPnl']);
    const leverage = numberOf(row['leverage']);
    const side = row['side'] === 'long' || row['side'] === 'short' ? row['side'] : undefined;
    frames.push({
      payload: {
        symbol,
        ...(side === undefined ? {} : { side }),
        ...(contracts === undefined ? {} : { contracts }),
        ...(contractSize === undefined ? {} : { contractSize }),
        ...(entryPrice === undefined ? {} : { entryPrice }),
        ...(markPrice === undefined ? {} : { markPrice }),
        ...(liquidationPrice === undefined ? {} : { liquidationPrice }),
        ...(unrealizedPnl === undefined ? {} : { unrealizedPnl }),
        ...(leverage === undefined ? {} : { leverage }),
        ...(numberOf(row['timestamp']) === undefined ? { timestamp: now } : { timestamp: numberOf(row['timestamp'])! }),
      },
    });
  }
  return frames;
}

function myTradeFrames(result: unknown, state: Set<string>, now: number): readonly PayloadFrame[] {
  const rows = Array.isArray(result) ? result : (result === undefined || result === null ? [] : [result]);
  const frames: PayloadFrame[] = [];
  for (const raw of rows) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const symbol = textOf(row['symbol']);
    const price = numberOf(row['price']);
    const amount = numberOf(row['amount']);
    if (symbol === undefined || price === undefined || amount === undefined) continue;
    const id = textOf(row['id']);
    const key = id ?? `${numberOf(row['timestamp']) ?? now}:${price}:${amount}`;
    if (state.has(key)) continue;
    if (state.size >= 2048) state.clear();
    state.add(key);
    const feeRow = recordOf(row['fee']);
    const fee = numberOf(feeRow?.['cost']) ?? numberOf(row['fee']);
    frames.push({
      payload: {
        ...(id === undefined ? {} : { id }),
        ...(textOf(row['orderId']) === undefined ? {} : { orderId: textOf(row['orderId'])! }),
        symbol,
        ...(row['side'] === 'buy' || row['side'] === 'sell' ? { side: row['side'] } : {}),
        price,
        amount,
        ...(fee === undefined ? {} : { fee }),
        ...(numberOf(row['timestamp']) === undefined ? { timestamp: now } : { timestamp: numberOf(row['timestamp'])! }),
      },
    });
  }
  return frames;
}

/** 私有流：余额。 */
export function connectCcxtProBalance(
  auth: (spec: StreamSpec) => Promise<Readonly<Record<string, string>> | undefined>,
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch({
    channel: 'trades',
    flag: 'watchBalance',
    auth,
    watch: (exchange) => exchange.watchBalance!(),
    unwatch: (exchange) => { void exchange.unwatchBalance?.()?.catch(() => {}); },
    state: () => undefined,
    frames: (result, _spec, _state, now) => {
      const row = recordOf(result);
      if (row === undefined) return [];
      return [{
        payload: {
          total: numberMapOf(row['total']),
          free: numberMapOf(row['free']),
          used: numberMapOf(row['used']),
          timestamp: numberOf(row['timestamp']) ?? now,
        },
      }];
    },
  }, load, clients);
}

/** 私有流：订单。 */
export function connectCcxtProOrders(
  auth: (spec: StreamSpec) => Promise<Readonly<Record<string, string>> | undefined>,
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch({
    channel: 'trades',
    flag: 'watchOrders',
    auth,
    watch: (exchange, spec) => exchange.watchOrders!(spec.series.symbol === '*' ? undefined : spec.series.symbol),
    unwatch: (exchange, spec) => { void exchange.unwatchOrders?.(spec.series.symbol === '*' ? undefined : spec.series.symbol)?.catch(() => {}); },
    state: () => undefined,
    frames: (result, _spec, _state, now) => orderFrames(result, now),
  }, load, clients);
}

/** 私有流：持仓。 */
export function connectCcxtProPositions(
  auth: (spec: StreamSpec) => Promise<Readonly<Record<string, string>> | undefined>,
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch({
    channel: 'trades',
    flag: 'watchPositions',
    auth,
    watch: (exchange, spec) => exchange.watchPositions!(spec.series.symbol === '*' ? undefined : [spec.series.symbol]),
    unwatch: (exchange, spec) => {
      void exchange.unwatchPositions?.(spec.series.symbol === '*' ? undefined : [spec.series.symbol])?.catch(() => {});
    },
    state: () => undefined,
    frames: (result, _spec, _state, now) => positionFrames(result, now),
  }, load, clients);
}

/** 私有流：我的成交。 */
export function connectCcxtProMyTrades(
  auth: (spec: StreamSpec) => Promise<Readonly<Record<string, string>> | undefined>,
  load: CcxtLoader = loadCcxtProExchange,
  clients: CcxtProClients = createClientCache(load),
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  return connectCcxtProWatch<Set<string>>({
    channel: 'trades',
    flag: 'watchMyTrades',
    auth,
    watch: (exchange, spec) => exchange.watchMyTrades!(spec.series.symbol === '*' ? undefined : spec.series.symbol),
    unwatch: (exchange, spec) => { void exchange.unwatchMyTrades?.(spec.series.symbol === '*' ? undefined : spec.series.symbol)?.catch(() => {}); },
    state: () => new Set<string>(),
    frames: (result, _spec, seen, now) => myTradeFrames(result, seen, now),
  }, load, clients);
}
