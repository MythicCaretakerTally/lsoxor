// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥的实时行情：ticker / orderbook / trades。
 *
 * 走官方 SDK 的 `QuoteContext` + `subscribe`（binary WS，SDK 自己维护重连）；
 * 这里只做「spec → SubType」「Push* → wire payload」的映射。
 *
 * @module dsh-invest-provider-longbridge/host/stream
 */

import type {
  PushDepthEvent,
  PushQuoteEvent,
  PushTradesEvent,
  QuoteContext,
  SubType,
  TradeDirection,
} from 'longbridge';
import type {
  ConnectionDriver,
  ConnectionInit,
  DepthSnapshot,
  EgressPort,
  StreamFacet,
  StreamFrame,
  StreamSpec,
} from 'dsh-invest';
import { normalizeLongbridgeSymbol } from './symbol.ts';

const MAX_QUEUED_FRAMES = 512;

export interface LongbridgeQuoteContextOptions {
  readonly credentials?: () => import('dsh-invest').CredentialSeam | undefined;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

interface QuoteState {
  readonly specs: Map<string, { readonly spec: StreamSpec; readonly subType: SubType; readonly symbol: string }>;
  readonly symbols: Set<string>;
}

function numberOf(value: { toString(): string } | number | undefined | null): number | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = typeof value === 'number' ? value : Number(value.toString());
  return Number.isFinite(parsed) ? parsed : undefined;
}

function timestampOf(date: Date | undefined, now: number): number {
  return date === undefined ? now : date.getTime();
}

function subTypeOf(channel: StreamSpec['channel']): SubType | undefined {
  if (channel === 'ticker') return 0 as SubType;
  if (channel === 'orderbook') return 1 as SubType;
  if (channel === 'trades') return 3 as SubType;
  return undefined;
}

function tickerPayload(event: PushQuoteEvent): unknown {
  const data = event.data;
  return {
    last: numberOf(data.lastDone),
    ...(numberOf(data.open) === undefined ? {} : { open: numberOf(data.open) }),
    ...(numberOf(data.high) === undefined ? {} : { high: numberOf(data.high) }),
    ...(numberOf(data.low) === undefined ? {} : { low: numberOf(data.low) }),
    ...(numberOf(data.volume) === undefined ? {} : { baseVolume: numberOf(data.volume) }),
    ...(numberOf(data.turnover) === undefined ? {} : { quoteVolume: numberOf(data.turnover) }),
    timestamp: timestampOf(data.timestamp, Date.now()),
  };
}

function orderBookPayload(event: PushDepthEvent): DepthSnapshot {
  const bids = event.data.bids.map((level) => ({
    price: numberOf(level.price) ?? 0,
    volume: level.volume,
  })).filter((level) => level.price > 0);
  const asks = event.data.asks.map((level) => ({
    price: numberOf(level.price) ?? 0,
    volume: level.volume,
  })).filter((level) => level.price > 0);
  return { bids, asks, asOf: Date.now() };
}

function tradePayloads(event: PushTradesEvent): readonly unknown[] {
  const now = Date.now();
  const frames: unknown[] = [];
  for (const trade of event.data.trades) {
    const price = numberOf(trade.price);
    if (price === undefined) continue;
    frames.push({
      price,
      amount: trade.volume,
      side: trade.direction === (2 as TradeDirection) ? 'buy' : trade.direction === (1 as TradeDirection) ? 'sell' : undefined,
      timestamp: timestampOf(trade.timestamp, now),
    });
  }
  return frames;
}

/** 凭据接缝 / 环境变量 → 一个可复用的 QuoteContext。 */
export function createLongbridgeQuoteContext(options: LongbridgeQuoteContextOptions = {}): () => Promise<QuoteContext> {
  const env = options.env ?? process.env;
  let current: { readonly key: string; readonly context: QuoteContext } | undefined;
  const read = async (ref: string): Promise<string | undefined> => {
    const seam = options.credentials?.();
    if (seam !== undefined) {
      const resolved = await seam.resolve(ref).catch(() => undefined);
      if (resolved?.value !== undefined && resolved.value !== '') return resolved.value;
    }
    const value = env[ref];
    return value === undefined || value === '' ? undefined : value;
  };
  return async () => {
    const appKey = await read('LONGBRIDGE_APP_KEY');
    const accessToken = await read('LONGBRIDGE_ACCESS_TOKEN');
    if (appKey === undefined || accessToken === undefined) {
      throw Object.assign(new Error('longbridge: 行情凭据未配置'), { code: 'forbidden' });
    }
    const appSecret = await read('LONGBRIDGE_APP_SECRET') ?? '';
    const key = `${appKey}\u0000${appSecret}\u0000${accessToken}`;
    if (current?.key !== key) {
      // 延迟到真正建连再加载 SDK:它的原生绑定按平台发布,模块加载期缺绑定会让整个
      // provider 在宿主启动时加载失败,而不是只让这条流报错。
      const { Config, QuoteContext: Context } = await import('longbridge');
      current = { key, context: Context.new(Config.fromApikey(appKey, appSecret, accessToken)) };
    }
    return current.context;
  };
}

/**
 * 造长桥的实时行情切面。
 * @param options - QuoteContext 工厂（生产用 SDK，测试可注入替身）。
 * @returns `stream` 切面。
 */
export function createLongbridgeStream(options: {
  readonly context: () => Promise<QuoteContext>;
  readonly warn?: (message: string) => void;
}): StreamFacet {
  const warn = options.warn ?? (() => {});

  return {
    caps: {
      channels: ['ticker', 'orderbook', 'trades'],
      markets: ['stock'],
      unwatch: true,
      push: true,
      connKey: () => 'longbridge#quote',
    },

    async connect(init: ConnectionInit): Promise<ConnectionDriver> {
      const context = await options.context();
      const state: QuoteState = { specs: new Map(), symbols: new Set() };
      const queue: StreamFrame[] = [];
      let wake: (() => void) | undefined;
      let ended = false;
      const notify = (): void => { wake?.(); wake = undefined; };
      const enqueue = (frame: StreamFrame): void => {
        if (ended) return;
        if (queue.length >= MAX_QUEUED_FRAMES) queue.shift();
        queue.push(frame);
        notify();
      };
      const emit = (symbol: string, channel: StreamSpec['channel'], payload: unknown): void => {
        for (const entry of state.specs.values()) {
          if (entry.symbol !== symbol) continue;
          if (entry.spec.channel !== channel) continue;
          enqueue({ kind: 'frame', key: entry.spec.key, payload });
        }
      };

      context.setOnQuote((error, event) => {
        if (error !== null) {
          warn(`longbridge quote: ${error.message}`);
          return;
        }
        emit(event.symbol, 'ticker', tickerPayload(event));
      });
      context.setOnDepth((error, event) => {
        if (error !== null) {
          warn(`longbridge depth: ${error.message}`);
          return;
        }
        emit(event.symbol, 'orderbook', orderBookPayload(event));
      });
      context.setOnTrades((error, event) => {
        if (error !== null) {
          warn(`longbridge trades: ${error.message}`);
          return;
        }
        for (const payload of tradePayloads(event)) emit(event.symbol, 'trades', payload);
      });

      const subscribe = async (specs: readonly StreamSpec[]): Promise<void> => {
        const additions: { symbol: string; subType: SubType; spec: StreamSpec }[] = [];
        for (const spec of specs) {
          const subType = subTypeOf(spec.channel);
          if (subType === undefined) continue;
          const symbol = normalizeLongbridgeSymbol(spec.series.symbol);
          if (state.specs.has(spec.key)) continue;
          state.specs.set(spec.key, { spec, subType, symbol });
          state.symbols.add(symbol);
          additions.push({ symbol, subType, spec });
        }
        const bySubType = new Map<SubType, string[]>();
        for (const addition of additions) {
          const list = bySubType.get(addition.subType) ?? [];
          list.push(addition.symbol);
          bySubType.set(addition.subType, list);
        }
        for (const [subType, symbols] of bySubType) await context.subscribe(symbols, [subType]);
      };
      await subscribe(init.specs);

      return {
        ready: Promise.resolve(),
        subscribe(spec) {
          void subscribe([spec]).catch((error: unknown) => {
            warn(`longbridge: 订阅 ${spec.series.symbol} 失败:${error instanceof Error ? error.message : String(error)}`);
          });
        },
        unsubscribe(spec) {
          const entry = state.specs.get(spec.key);
          if (entry === undefined) return;
          state.specs.delete(spec.key);
          const stillUsed = [...state.specs.values()].some((one) =>
            one.spec.series.symbol === spec.series.symbol && one.subType === entry.subType);
          if (stillUsed) return;
          const symbol = normalizeLongbridgeSymbol(spec.series.symbol);
          state.symbols.delete(symbol);
          void context.unsubscribe([symbol], [entry.subType]).catch(() => {});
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
          for (const subType of new Set([...state.specs.values()].map((entry) => entry.subType))) {
            const symbols = [...state.specs.values()]
              .filter((entry) => entry.subType === subType)
              .map((entry) => normalizeLongbridgeSymbol(entry.spec.series.symbol));
            if (symbols.length > 0) {
              void context.unsubscribe([...new Set(symbols)], [subType]).catch(() => {});
            }
          }
          state.specs.clear();
          notify();
        },
      };
    },
  };
}
