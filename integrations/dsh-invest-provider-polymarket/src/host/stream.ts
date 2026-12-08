// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Polymarket CLOB 的公开行情：orderbook / trades。
 *
 * 上游是 `wss://ws-subscriptions-clob.polymarket.com/ws/market`，按 token id 订阅；
 * `book` 是完整快照，`price_change` 是增量，`last_trade_price` 是成交。
 *
 * 这里只做「频道怎么拼、帧怎么读」；连接、宽限、重连仍归 Hub。
 *
 * @module dsh-invest-provider-polymarket/host/stream
 */

import type {
  ConnectionDriver,
  ConnectionInit,
  DepthSnapshot,
  EgressPort,
  StreamFrame,
  StreamSpec,
} from 'dsh-invest';
import { MARKET_KEY, VENUE_ID } from '../shared/descriptor.ts';
import { parseTicker } from './symbol.ts';
import type { TokenResolver } from './tokens.ts';

/** CLOB 公共行情 WS；测试可覆盖。 */
export const POLYMARKET_CLOB_WS = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

const MAX_QUEUED_FRAMES = 1024;
const PING_MS = 10_000;

export interface PolymarketStreamOptions {
  readonly resolver: Pick<TokenResolver, 'resolve'>;
  /** WS origin；测试注入。 */
  readonly wsUrl?: string;
  readonly warn?: (message: string) => void;
}

interface Level {
  price: number;
  size: number;
}

interface Book {
  readonly bids: Map<string, Level>;
  readonly asks: Map<string, Level>;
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

function eventList(value: unknown): readonly Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.map(recordOf).filter((one): one is Record<string, unknown> => one !== undefined);
  }
  const one = recordOf(value);
  return one === undefined ? [] : [one];
}

function levelsOf(value: unknown): Level[] {
  if (!Array.isArray(value)) return [];
  const out: Level[] = [];
  for (const raw of value) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    const price = numberOf(row['price']);
    const size = numberOf(row['size']);
    if (price === undefined || size === undefined || size <= 0) continue;
    out.push({ price, size });
  }
  return out;
}

function timestampOf(value: unknown, now: number): number {
  const parsed = numberOf(value);
  return parsed === undefined ? now : (parsed < 10_000_000_000 ? parsed * 1_000 : parsed);
}

function snapshotOf(book: Book, spec: StreamSpec, asOf: number): DepthSnapshot {
  const limit = Math.max(1, Math.min(50, spec.depth ?? 5));
  const bids = [...book.bids.values()].sort((left, right) => right.price - left.price).slice(0, limit);
  const asks = [...book.asks.values()].sort((left, right) => left.price - right.price).slice(0, limit);
  return {
    bids: bids.map((level) => ({ price: level.price, volume: level.size })),
    asks: asks.map((level) => ({ price: level.price, volume: level.size })),
    asOf,
  };
}

function applyBook(book: Book, value: unknown): void {
  book.bids.clear();
  book.asks.clear();
  for (const level of levelsOf(recordOf(value)?.['bids'])) book.bids.set(String(level.price), level);
  for (const level of levelsOf(recordOf(value)?.['asks'])) book.asks.set(String(level.price), level);
}

function applyChanges(book: Book, value: unknown, tokenId: string): void {
  const changes = recordOf(value)?.['price_changes'];
  if (!Array.isArray(changes)) return;
  for (const raw of changes) {
    const row = recordOf(raw);
    if (row === undefined) continue;
    if (row['asset_id'] !== undefined && row['asset_id'] !== tokenId) continue;
    const price = numberOf(row['price']);
    const size = numberOf(row['size']);
    const side = row['side'];
    if (price === undefined || size === undefined) continue;
    const target = side === 'BUY' ? book.bids : side === 'SELL' ? book.asks : undefined;
    if (target === undefined) continue;
    const key = String(price);
    if (size <= 0) target.delete(key);
    else target.set(key, { price, size });
  }
}

function tradeOf(value: unknown, now: number): unknown | undefined {
  const row = recordOf(value);
  if (row === undefined) return undefined;
  const price = numberOf(row['price']);
  const amount = numberOf(row['size']);
  if (price === undefined || amount === undefined) return undefined;
  const side = row['side'] === 'BUY' ? 'buy' : row['side'] === 'SELL' ? 'sell' : undefined;
  return {
    ...(typeof row['trade_id'] === 'string' ? { id: row['trade_id'] } : {}),
    price,
    amount,
    ...(side === undefined ? {} : { side }),
    timestamp: timestampOf(row['timestamp'], now),
  };
}

/**
 * 造 Polymarket 的公开行情切面。
 * @param options - token 回查、WS origin 与诊断出口。
 * @returns `stream` 切面。
 */
export function createPolymarketStream(options: PolymarketStreamOptions): {
  readonly caps: {
    readonly channels: readonly ['orderbook', 'trades'];
    readonly markets: readonly [typeof MARKET_KEY];
    readonly unwatch: true;
    readonly connKey: (spec: StreamSpec) => string;
  };
  connect(init: ConnectionInit): Promise<ConnectionDriver>;
} {
  const wsUrl = options.wsUrl ?? POLYMARKET_CLOB_WS;
  const warn = options.warn ?? (() => {});

  return {
    caps: {
      channels: ['orderbook', 'trades'] as const,
      markets: [MARKET_KEY] as const,
      unwatch: true as const,
      connKey: (spec) => [VENUE_ID, spec.channel, spec.series.symbol, spec.series.timeframe, spec.session ?? 'regular', spec.depth, spec.limit].join('#'),
    },
    async connect(init) {
      if (init.openSocket === undefined) {
        throw new Error('polymarket: 宿主没有提供 WebSocket 端口');
      }
      const first = init.specs[0];
      if (first === undefined) throw new Error('polymarket: 这条连接没有可用的 spec');
      const ticker = parseTicker(first.series.symbol);
      if (ticker === undefined) {
        throw Object.assign(new Error(`polymarket: 不是合法 ticker ${first.series.symbol}`), { code: 'not-covered' });
      }
      const resolved = await options.resolver.resolve(
        ticker.marketId,
        ticker.outcomeIndex,
        init.port as EgressPort,
      );
      if (resolved === undefined) {
        throw Object.assign(new Error(`polymarket: 找不到市场 ${ticker.marketId}`), { code: 'not-covered' });
      }
      const tokenId = resolved.tokenId;
      const socket = await init.openSocket(wsUrl);
      const book: Book = { bids: new Map(), asks: new Map() };
      const queue: StreamFrame[] = [];
      let wake: (() => void) | undefined;
      let ended = false;
      let ping: ReturnType<typeof setInterval> | undefined;
      const notify = (): void => { wake?.(); wake = undefined; };
      const enqueue = (frame: StreamFrame): void => {
        if (ended) return;
        if (queue.length >= MAX_QUEUED_FRAMES) queue.shift();
        queue.push(frame);
        notify();
      };

      let opened = false;
      let rejectReady: ((error: unknown) => void) | undefined;
      const ready = new Promise<void>((resolve, reject) => {
        rejectReady = reject;
        socket.onOpen(() => {
          opened = true;
          try {
            socket.send(JSON.stringify({ type: 'market', assets_ids: [tokenId], custom_feature_enabled: true }));
            ping = setInterval(() => {
              try { socket.send('PING'); } catch { /* 已断 */ }
            }, PING_MS);
            (ping as { unref?: () => void }).unref?.();
          } catch (error) {
            rejectReady?.(error);
            return;
          }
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
        if (ping !== undefined) clearInterval(ping);
        ping = undefined;
        if (!opened) rejectReady?.(new Error('polymarket: 连接在 ready 之前关闭'));
        notify();
      });
      socket.onMessage((text) => {
        let payload: unknown;
        try {
          payload = JSON.parse(text) as unknown;
        } catch {
          return;
        }
        const now = Date.now();
        for (const event of eventList(payload)) {
          if (event['asset_id'] !== undefined && event['asset_id'] !== tokenId) continue;
          const type = event['event_type'];
          if (type === 'book') {
            applyBook(book, event);
            if (first.channel === 'orderbook') {
              enqueue({ kind: 'frame', key: first.key, payload: snapshotOf(book, first, timestampOf(event['timestamp'], now)) });
            }
            continue;
          }
          if (type === 'price_change') {
            applyChanges(book, event, tokenId);
            if (first.channel === 'orderbook') {
              enqueue({ kind: 'frame', key: first.key, payload: snapshotOf(book, first, timestampOf(event['timestamp'], now)) });
            }
            continue;
          }
          if (type === 'last_trade_price' && first.channel === 'trades') {
            const payloadOfTrade = tradeOf(event, now);
            if (payloadOfTrade !== undefined) {
              enqueue({ kind: 'frame', key: first.key, payload: payloadOfTrade });
            }
          }
        }
      });

      return {
        ready,
        subscribe() {},
        unsubscribe() {},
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
          if (ping !== undefined) clearInterval(ping);
          ping = undefined;
          try { socket.close(); } catch { /* 已关闭 */ }
          notify();
        },
      };
    },
  };
}
