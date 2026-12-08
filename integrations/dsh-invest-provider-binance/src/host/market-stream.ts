// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 的公开行情通道：ticker / trades / orderbook / markPrice / fundingRate /
 * liquidations / bidsAsks，和原有的 bars 共用一条合并流。
 *
 * 这里不碰 Hub 的 slot/宽限；provider 只描述「频道怎么拼、帧怎么读」。重连仍归 Hub。
 *
 * @module dsh-invest-provider-binance/host/market-stream
 */

import type {
  ConnectionDriver,
  ConnectionInit,
  DepthSnapshot,
  StreamFrame,
  StreamSpec,
} from 'dsh-invest';
import type { BinanceStream } from './channels.ts';
import { binanceIntervalOf, parseBinanceFrame, type StreamBar } from './channels.ts';
import { SPOT_MARKET, marketOfSeries, upstreamSymbolOf } from '../shared/market.ts';

export const MAX_QUEUED_FRAMES = 1024;

export type VelaTimeframeOf = (timeframe: string) => string | undefined;

export interface BinanceMarketOptions {
  readonly warn?: (message: string) => void;
  readonly maxQueued?: number;
  /**
   * 币本位合约的每张面值（DAPI 符号大写 → USD）。
   *
   * dapi 的深度与最优买卖档给的是「张」；给了这张表就把数量折成「币」，
   * 没给（现货 / U 本位）原样透传。
   */
  readonly contractSizes?: ReadonlyMap<string, number>;
}

/** 一个 Binance 频道：一个上游 stream 名 + 一个 spec。 */
interface ChannelEntry {
  readonly channel: string;
  readonly specs: Set<StreamSpec>;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function levelsOf(value: unknown): readonly { readonly price: number; readonly volume: number }[] {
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

function symbolOf(stream: BinanceStream, spec: StreamSpec): string {
  return upstreamSymbolOf(spec.series).toLowerCase();
}

function supports(stream: BinanceStream, channel: StreamSpec['channel']): boolean {
  if (channel === 'markPrice' || channel === 'fundingRate' || channel === 'liquidations') {
    return stream.id !== 'binance' && stream.id !== 'binance-testnet';
  }
  return true;
}

function orderBookDepth(depth: number | undefined): 5 | 10 | 20 {
  if (depth === undefined || depth <= 5) return 5;
  if (depth <= 10) return 10;
  return 20;
}

/**
 * 部分档位流的更新速度。
 *
 * 现货认 `1000ms`；U 本位 / 币本位只认 `100ms` / `500ms`。`@1000ms` 在期货上游
 * 不会报错，只是**永远不发帧** —— 盘口停在空态而同一张图上的 K 线/报价是通的
 * （2026-11 实测：`btcusdt@depth5@1000ms` 无帧，`@500ms` 有帧）。
 */
function orderBookSpeed(spec: StreamSpec): '1000ms' | '500ms' {
  return marketOfSeries(spec.series) === SPOT_MARKET ? '1000ms' : '500ms';
}

function channelOf(stream: BinanceStream, spec: StreamSpec, velaOf: VelaTimeframeOf): string | undefined {
  if (!supports(stream, spec.channel)) return undefined;
  const symbol = symbolOf(stream, spec);
  switch (spec.channel) {
    case 'bars': {
      const timeframe = binanceIntervalOf(velaOf(spec.series.timeframe) ?? '');
      return timeframe === undefined ? undefined : `${symbol}@kline_${timeframe}`;
    }
    case 'ticker':
      return `${symbol}@ticker`;
    case 'trades':
      return `${symbol}@aggTrade`;
    case 'orderbook':
      return `${symbol}@depth${orderBookDepth(spec.depth)}@${orderBookSpeed(spec)}`;
    case 'markPrice':
    case 'fundingRate':
      return `${symbol}@markPrice@1s`;
    case 'liquidations':
      return spec.series.symbol.trim() === '*' ? '!forceOrder@arr' : `${symbol}@forceOrder`;
    case 'bidsAsks':
      return `${symbol}@bookTicker`;
    default:
      return undefined;
  }
}

function tickerPayload(data: Record<string, unknown>, now: number): unknown {
  const last = numberOf(data['c']);
  const bid = numberOf(data['b']);
  const ask = numberOf(data['a']);
  if (last === undefined && bid === undefined && ask === undefined) return undefined;
  return {
    ...(last === undefined ? {} : { last }),
    ...(bid === undefined ? {} : { bid }),
    ...(ask === undefined ? {} : { ask }),
    ...(numberOf(data['o']) === undefined ? {} : { open: numberOf(data['o']) }),
    ...(numberOf(data['h']) === undefined ? {} : { high: numberOf(data['h']) }),
    ...(numberOf(data['l']) === undefined ? {} : { low: numberOf(data['l']) }),
    ...(numberOf(data['P']) === undefined ? {} : { changePct: numberOf(data['P']) }),
    ...(numberOf(data['v']) === undefined ? {} : { baseVolume: numberOf(data['v']) }),
    ...(numberOf(data['q']) === undefined ? {} : { quoteVolume: numberOf(data['q']) }),
    timestamp: numberOf(data['E']) ?? now,
  };
}

function tradePayload(data: Record<string, unknown>, now: number): unknown {
  const price = numberOf(data['p']);
  const amount = numberOf(data['q']);
  if (price === undefined || amount === undefined) return undefined;
  return {
    ...(numberOf(data['a']) === undefined ? {} : { id: String(data['a']) }),
    price,
    amount,
    ...(typeof data['m'] === 'boolean' ? { side: data['m'] ? 'sell' : 'buy' } : {}),
    timestamp: numberOf(data['T']) ?? now,
  };
}

function orderBookPayload(data: Record<string, unknown>, spec: StreamSpec, now: number, contractSize?: number): unknown {
  const limit = Math.max(1, Math.min(20, spec.depth ?? orderBookDepth(spec.depth)));
  /*
   * 现货部分档位流用 `bids`/`asks`；U 本位 / 币本位与增量流同形，用 `b`/`a`
   * （2026-11 实测 `antusdt@depth5@500ms` 的帧就是 `b`/`a`）。只认一种写法会让
   * 另一个市场永远回空档位。
   */
  const fold = (rows: readonly { readonly price: number; readonly volume: number }[]): { readonly price: number; readonly volume: number }[] =>
    contractSize === undefined
      ? [...rows]
      : rows.flatMap((level) => {
        const volume = coinVolume(level.volume, level.price, contractSize);
        return volume === undefined ? [] : [{ price: level.price, volume }];
      });
  const bids = fold(levelsOf(data['bids'] ?? data['b'])).slice(0, limit);
  const asks = fold(levelsOf(data['asks'] ?? data['a'])).slice(0, limit);
  return {
    bids,
    asks,
    asOf: numberOf(data['E']) ?? numberOf(data['T']) ?? now,
  } satisfies DepthSnapshot;
}

function markPricePayload(data: Record<string, unknown>, now: number): unknown {
  const markPrice = numberOf(data['p']);
  if (markPrice === undefined) return undefined;
  return {
    markPrice,
    ...(numberOf(data['i']) === undefined ? {} : { indexPrice: numberOf(data['i']) }),
    timestamp: numberOf(data['E']) ?? now,
  };
}

function fundingRatePayload(data: Record<string, unknown>, now: number): unknown {
  const fundingRate = numberOf(data['r']);
  if (fundingRate === undefined) return undefined;
  return {
    fundingRate,
    ...(numberOf(data['T']) === undefined ? {} : { nextFundingTime: numberOf(data['T']) }),
    timestamp: numberOf(data['E']) ?? now,
  };
}

function liquidationPayload(data: Record<string, unknown>, now: number): unknown {
  const order = recordOf(data['o']);
  if (order === undefined) return undefined;
  const price = numberOf(order['p']);
  const amount = numberOf(order['q']);
  if (price === undefined || amount === undefined) return undefined;
  return {
    ...(typeof order['s'] === 'string' ? { symbol: order['s'] } : {}),
    side: order['S'] === 'SELL' ? 'sell' : 'buy',
    price,
    amount,
    timestamp: numberOf(order['T']) ?? numberOf(data['E']) ?? now,
  };
}

/** 张 → 币：`张数 × 每张 USD / 价格`；价格非正时这个数量不可信，丢掉。 */
function coinVolume(contracts: number, price: number, contractSize: number): number | undefined {
  if (!(price > 0) || !(contractSize > 0)) return undefined;
  const volume = (contracts * contractSize) / price;
  return Number.isFinite(volume) && volume > 0 ? volume : undefined;
}

/** 这条 spec 的币本位面值；不是币本位（或没给表）时 undefined。 */
function contractSizeOf(spec: StreamSpec, options: BinanceMarketOptions): number | undefined {
  if (options.contractSizes === undefined) return undefined;
  return options.contractSizes.get(upstreamSymbolOf(spec.series).toUpperCase());
}

function bidsAsksPayload(data: Record<string, unknown>, now: number, contractSize?: number): unknown {
  const bid = numberOf(data['b']);
  const ask = numberOf(data['a']);
  if (bid === undefined && ask === undefined) return undefined;
  const bidQty = numberOf(data['B']);
  const askQty = numberOf(data['A']);
  const bidVolume = bidQty === undefined
    ? undefined
    : contractSize === undefined ? bidQty : bid === undefined ? undefined : coinVolume(bidQty, bid, contractSize);
  const askVolume = askQty === undefined
    ? undefined
    : contractSize === undefined ? askQty : ask === undefined ? undefined : coinVolume(askQty, ask, contractSize);
  return {
    ...(bid === undefined ? {} : { bid }),
    ...(bidVolume === undefined ? {} : { bidVolume }),
    ...(ask === undefined ? {} : { ask }),
    ...(askVolume === undefined ? {} : { askVolume }),
    timestamp: now,
  };
}

/** 按 spec 的 channel 把上游 data 折成一帧；读不懂时 undefined。 */
function frameOf(
  spec: StreamSpec,
  data: Record<string, unknown>,
  stream: BinanceStream,
  now: number,
  options: BinanceMarketOptions,
): { readonly payload: unknown; readonly closed?: true } | undefined {
  switch (spec.channel) {
    case 'bars': {
      const bar: StreamBar | undefined = parseBinanceFrame(data, stream.volumeField)[0];
      return bar === undefined
        ? undefined
        : { payload: bar.bar, ...(bar.closed === true ? { closed: true as const } : {}) };
    }
    case 'ticker': {
      const payload = tickerPayload(data, now);
      return payload === undefined ? undefined : { payload };
    }
    case 'trades': {
      const payload = tradePayload(data, now);
      return payload === undefined ? undefined : { payload };
    }
    case 'orderbook':
      return { payload: orderBookPayload(data, spec, now, contractSizeOf(spec, options)) };
    case 'markPrice': {
      const payload = markPricePayload(data, now);
      return payload === undefined ? undefined : { payload };
    }
    case 'fundingRate': {
      const payload = fundingRatePayload(data, now);
      return payload === undefined ? undefined : { payload };
    }
    case 'liquidations': {
      const payload = liquidationPayload(data, now);
      return payload === undefined ? undefined : { payload };
    }
    case 'bidsAsks': {
      const payload = bidsAsksPayload(data, now, contractSizeOf(spec, options));
      return payload === undefined ? undefined : { payload };
    }
    default:
      return undefined;
  }
}

/**
 * 把 Binance 一个市场的合并流折成 `ConnectionDriver`。
 * @param stream - 现有 `binanceStream()` 描述（origin/path/id/volumeField）。
 * @param velaOf - 契约周期 → Binance interval。
 * @param options - 积压上限与诊断出口。
 * @returns `connect(init)`。
 */
export function connectBinanceMarketStream(
  stream: BinanceStream,
  velaOf: VelaTimeframeOf,
  options: BinanceMarketOptions = {},
): (init: ConnectionInit) => Promise<ConnectionDriver> {
  const maxQueued = options.maxQueued ?? MAX_QUEUED_FRAMES;
  const warn = options.warn ?? ((message: string) => console.warn(message));

  return async (init) => {
    if (init.openSocket === undefined) {
      throw new Error('binance: 宿主没有提供 WebSocket 端口（ConnectionInit.openSocket）');
    }
    if (init.specs.length === 0) throw new Error('binance: 这条连接没有可用的 spec');
    const market = marketOfSeries(init.specs[0]!.series);

    const byChannel = new Map<string, ChannelEntry>();
    const byKey = new Map<string, string>();
    for (const spec of init.specs) {
      const channel = channelOf(stream, spec, velaOf);
      if (channel === undefined) {
        throw Object.assign(new Error(`binance: ${market} 不支持 ${spec.channel} 通道`), { code: 'not-covered' });
      }
      const entry = byChannel.get(channel) ?? { channel, specs: new Set<StreamSpec>() };
      entry.specs.add(spec);
      byChannel.set(channel, entry);
      byKey.set(spec.key, channel);
    }

    const channels = [...byChannel.keys()];
    const url = `${stream.origin}${stream.route}/stream?streams=${channels.join('/')}`;
    const socket = await init.openSocket(url);

    const queue: StreamFrame[] = [];
    let wake: (() => void) | undefined;
    let controlId = 1;
    let overflowWarned = false;
    let ended = false;
    let opened = false;
    let rejectReady: ((error: unknown) => void) | undefined;
    const notify = (): void => { wake?.(); wake = undefined; };
    const enqueue = (frame: StreamFrame): void => {
      if (ended) return;
      if (queue.length >= maxQueued) {
        queue.shift();
        if (!overflowWarned) {
          overflowWarned = true;
          warn(`binance: ${stream.id} 的推送积压超过 ${maxQueued} 帧，开始丢弃最旧的帧`);
        }
      }
      queue.push(frame);
      notify();
    };

    const ready = new Promise<void>((resolve, reject) => {
      rejectReady = reject;
      socket.onOpen(() => {
        opened = true;
        resolve();
      });
    });
    socket.onError((error) => {
      ended = true;
      if (!opened) rejectReady?.(error);
      notify();
    });
    socket.onClose(() => {
      ended = true;
      if (!opened) rejectReady?.(new Error('binance: 连接在 ready 之前关闭'));
      notify();
    });
    socket.onMessage((text) => {
      let payload: unknown;
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        return;
      }
      const outer = recordOf(payload);
      if (outer === undefined) return;
      const name = typeof outer['stream'] === 'string' ? outer['stream'] : undefined;
      if (name === undefined) return;
      const entry = byChannel.get(name);
      const data = recordOf(outer['data']);
      if (entry === undefined || data === undefined) return;
      const now = Date.now();
      for (const spec of entry.specs) {
        const frame = frameOf(spec, data, stream, now, options);
        if (frame === undefined) continue;
        enqueue({
          kind: 'frame',
          key: spec.key,
          payload: frame.payload,
          ...(frame.closed === true ? { closed: true } : {}),
        });
      }
    });

    return {
      ready,
      subscribe(spec) {
        if (ended) return;
        const channel = channelOf(stream, spec, velaOf);
        if (channel === undefined) return;
        byKey.set(spec.key, channel);
        const existing = byChannel.get(channel);
        if (existing === undefined) {
          byChannel.set(channel, { channel, specs: new Set([spec]) });
          socket.send(JSON.stringify({ method: 'SUBSCRIBE', params: [channel], id: controlId++ }));
          return;
        }
        existing.specs.add(spec);
      },
      unsubscribe(spec) {
        if (ended) return;
        const channel = byKey.get(spec.key);
        if (channel === undefined) return;
        byKey.delete(spec.key);
        const entry = byChannel.get(channel);
        if (entry === undefined) return;
        for (const current of entry.specs) if (current.key === spec.key) entry.specs.delete(current);
        if (entry.specs.size === 0) {
          byChannel.delete(channel);
          socket.send(JSON.stringify({ method: 'UNSUBSCRIBE', params: [channel], id: controlId++ }));
        }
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
        try { socket.close(); } catch { /* 已关闭 */ }
        notify();
      },
    };
  };
}
