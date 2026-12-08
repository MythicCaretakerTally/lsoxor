// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥的私有推送：orders / myTrades。
 *
 * SDK 的 `TradeContext` 只有 `TopicType.Private` 推送；`balance` / `positions`
 * 是快照接口，没有推送，所以本切面不声明它们（由 Binance / CCXT 覆盖另一套）。
 *
 * @module dsh-invest-provider-longbridge/host/private-stream
 */

import type { AccountBalance, PushOrderChanged, StockPositionsResponse, TradeContext } from 'longbridge';
import { tradingCredentials } from './credentials.ts';
import { normalizeLongbridgeSymbol } from './symbol.ts';
import type {
  ConnectionDriver,
  ConnectionInit,
  ProviderCredentials,
  StreamFacet,
  StreamFrame,
  StreamSpec,
} from 'dsh-invest';

const MAX_QUEUED_FRAMES = 256;
const TOPIC_PRIVATE = 0; // TopicType.Private
const SNAPSHOT_MS = 30_000;

export interface LongbridgePrivateStreamOptions {
  /** `credentialRef` → SDK TradeContext（生产用凭据工厂，测试注入替身）。 */
  readonly context: (credentialRef: string) => Promise<TradeContext>;
  readonly warn?: (message: string) => void;
}

/** 凭据存储 → TradeContext 工厂。 */
export function createLongbridgeTradeContext(options: {
  readonly credentials: ProviderCredentials;
}): (credentialRef: string) => Promise<TradeContext> {
  return async (credentialRef) => {
    const testnet = credentialRef.startsWith('testnet:');
    const id = testnet ? credentialRef.slice('testnet:'.length) : credentialRef;
    const values = await options.credentials.read({ id, mode: testnet ? 'testnet' : 'live' });
    const credentials = tradingCredentials(testnet ? 'testnet' : 'live', values);
    if (credentials === undefined || credentials.appSecret === '') {
      throw Object.assign(new Error('longbridge: 私有流需要对应环境的 API Key 凭据'), { code: 'forbidden' });
    }
    const { appKey, appSecret, accessToken } = credentials;
    const { Config, TradeContext: Context } = await import('longbridge');
    const config = testnet
      ? Config.fromApikey(appKey, appSecret, accessToken, { enablePapertrading: true })
      : Config.fromApikey(appKey, appSecret, accessToken);
    return Context.new(config);
  };
}

function numberOf(value: { toString(): string } | number | undefined | null): number | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = typeof value === 'number' ? value : Number(value.toString());
  return Number.isFinite(parsed) ? parsed : undefined;
}

function timestampOf(date: Date | undefined, now: number): number {
  return date === undefined ? now : date.getTime();
}

function sideOf(value: number): 'buy' | 'sell' | undefined {
  return value === 1 ? 'buy' : value === 2 ? 'sell' : undefined;
}

function orderTypeOf(value: number): string | undefined {
  if (value === 1) return 'limit';
  if (value === 3) return 'market';
  return undefined;
}

function statusOf(value: number): string {
  if (value === 5) return 'filled';
  if (value === 11) return 'partial';
  if (value === 7) return 'open';
  if (value === 14) return 'rejected';
  if (value === 15) return 'canceled';
  if (value === 16) return 'expired';
  return 'unknown';
}

function orderPayload(event: PushOrderChanged): unknown {
  const amount = numberOf(event.submittedQuantity) ?? 0;
  const filled = numberOf(event.executedQuantity) ?? 0;
  const price = numberOf(event.submittedPrice);
  return {
    id: event.orderId,
    symbol: event.symbol,
    ...(sideOf(event.side) === undefined ? {} : { side: sideOf(event.side) }),
    ...(orderTypeOf(event.orderType) === undefined ? {} : { type: orderTypeOf(event.orderType) }),
    ...(price === undefined ? {} : { price }),
    amount,
    filled,
    remaining: Math.max(0, amount - filled),
    status: statusOf(event.status),
    timestamp: timestampOf(event.updatedAt, Date.now()),
  };
}

function balancePayload(rows: readonly AccountBalance[]): unknown {
  const total: Record<string, number> = {};
  for (const row of rows) {
    const amount = numberOf(row.totalCash);
    if (amount !== undefined) total[row.currency] = amount;
  }
  return { total, timestamp: Date.now() };
}

function positionPayloads(response: StockPositionsResponse): readonly unknown[] {
  const frames: unknown[] = [];
  for (const channel of response.channels) {
    for (const position of channel.positions) {
      const contracts = numberOf(position.quantity) ?? 0;
      if (contracts === 0) continue;
      const entryPrice = numberOf(position.costPrice);
      frames.push({
        symbol: position.symbol,
        side: 'long',
        contracts,
        ...(entryPrice === undefined ? {} : { entryPrice }),
        timestamp: Date.now(),
      });
    }
  }
  return frames;
}

function tradePayload(event: PushOrderChanged, amount: number, price: number): unknown {
  return {
    id: `${event.orderId}:${String(numberOf(event.executedQuantity) ?? 0)}`,
    orderId: event.orderId,
    symbol: event.symbol,
    ...(sideOf(event.side) === undefined ? {} : { side: sideOf(event.side) }),
    price,
    amount,
    timestamp: timestampOf(event.updatedAt, Date.now()),
  };
}

function recordSymbol(value: unknown): string | undefined {
  return typeof value === 'object' && value !== null && typeof (value as { symbol?: unknown }).symbol === 'string'
    ? (value as { symbol: string }).symbol
    : undefined;
}

/**
 * 造长桥私有流切面。
 * @param options - TradeContext 工厂与诊断出口。
 * @returns `stream` 切面。
 */
export function createLongbridgePrivateStream(options: LongbridgePrivateStreamOptions): StreamFacet {
  const warn = options.warn ?? (() => {});

  return {
    caps: {
      channels: ['balance', 'orders', 'positions', 'myTrades'],
      markets: ['stock'],
      channelMarkets: {
        balance: ['stock'],
        orders: ['stock'],
        positions: ['stock'],
        myTrades: ['stock'],
      },
      unwatch: true,
      connKey: (spec) => `longbridge#private#${spec.credentialRef ?? ''}`,
    },

    async connect(init: ConnectionInit): Promise<ConnectionDriver> {
      const ref = init.specs[0]?.credentialRef?.trim() ?? '';
      if (ref === '') throw Object.assign(new Error('longbridge: 私有流缺少 credentialRef'), { code: 'bad-args' });
      if (init.specs.some((spec) => spec.credentialRef?.trim() !== ref)) {
        throw Object.assign(new Error('longbridge: 私有流连接不能混用账户'), { code: 'bad-args' });
      }
      const context = await options.context(ref);
      const queue: StreamFrame[] = [];
      const executed = new Map<string, number>();
      let wake: (() => void) | undefined;
      let ended = false;
      const notify = (): void => { wake?.(); wake = undefined; };
      const enqueue = (frame: StreamFrame): void => {
        if (ended) return;
        if (queue.length >= MAX_QUEUED_FRAMES) queue.shift();
        queue.push(frame);
        notify();
      };
      const byChannel = new Map<'balance' | 'orders' | 'positions' | 'myTrades', StreamSpec[]>();
      for (const spec of init.specs) {
        if (spec.channel !== 'balance' && spec.channel !== 'orders' && spec.channel !== 'positions' && spec.channel !== 'myTrades') {
          throw Object.assign(new Error(`longbridge: ${spec.channel} 不是私有流通道`), { code: 'bad-args' });
        }
        const list = byChannel.get(spec.channel) ?? [];
        list.push(spec);
        byChannel.set(spec.channel, list);
      }
      const emit = (channel: 'balance' | 'orders' | 'positions' | 'myTrades', payload: unknown, symbol?: string): void => {
        for (const spec of byChannel.get(channel) ?? []) {
          if (symbol !== undefined && normalizeLongbridgeSymbol(spec.series.symbol) !== symbol) continue;
          enqueue({ kind: 'frame', key: spec.key, payload });
        }
      };

      context.setOnOrderChanged((error, event) => {
        if (error !== null) {
          warn(`longbridge private: ${error.message}`);
          return;
        }
        const order = orderPayload(event);
        emit('orders', order, event.symbol);
        const total = numberOf(event.executedQuantity) ?? 0;
        const previous = executed.get(event.orderId) ?? 0;
        if (total <= previous) return;
        const price = numberOf(event.executedPrice) ?? numberOf(event.submittedPrice);
        if (price === undefined || price <= 0) return;
        executed.set(event.orderId, total);
        emit('myTrades', tradePayload(event, total - previous, price), event.symbol);
      });
      await context.subscribe([TOPIC_PRIVATE]);

      let snapshotTimer: ReturnType<typeof setInterval> | undefined;
      const refreshSnapshots = async (): Promise<void> => {
        if (byChannel.has('balance')) {
          try {
            emit('balance', balancePayload(await context.accountBalance()));
          } catch (error) {
            warn(`longbridge private balance: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        if (byChannel.has('positions')) {
          try {
            for (const position of positionPayloads(await context.stockPositions())) {
              const symbol = recordSymbol(position);
              emit('positions', position, symbol);
            }
          } catch (error) {
            warn(`longbridge private positions: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      };
      await refreshSnapshots();
      if (byChannel.has('balance') || byChannel.has('positions')) {
        snapshotTimer = setInterval(() => { void refreshSnapshots(); }, SNAPSHOT_MS);
        (snapshotTimer as { unref?: () => void }).unref?.();
      }

      return {
        ready: Promise.resolve(),
        subscribe() { /* 一条私有连接按 credential 复用 */ },
        unsubscribe() { /* 关闭连接即停 */ },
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
          if (snapshotTimer !== undefined) clearInterval(snapshotTimer);
          snapshotTimer = undefined;
          await context.unsubscribe([TOPIC_PRIVATE]).catch(() => {});
          notify();
        },
      };
    },
  };
}
