/**
 * Binance 永续的私有行情：balance / orders / positions / myTrades。
 *
 * 上游是 USDⓈ-M / COIN-M 的 user data stream：
 *   POST /fapi/v1/listenKey（或 /dapi/v1/listenKey）→ wss://<origin>/private/ws/<key>（USDⓈ-M）
 *   或 wss://<origin>/ws/<key>（COIN-M / 测试网）。
 *   每 25 分钟 PUT 续期；重连由 Hub 负责，这里只在断流时结束 frames。
 *
 * 只接永续（linear / inverse）。现货 user data stream 的字段与私有通道语义不同，
 * 不在本版里假装支持。
 *
 * @module dsh-invest-provider-binance/host/private-stream
 */

import type {
  ConnectionDriver,
  ConnectionInit,
  EgressPort,
  ProviderCredentials,
  StreamFacet,
  StreamFrame,
  StreamSpec,
  TradingAccount,
} from 'dsh-invest';
import { createBinanceRest, type BinanceFetch } from './binance-rest.ts';
import { FUTURES_PREFIXES } from './binance-futures.ts';
import { INVERSE_MARKET, LINEAR_MARKET, marketOfSeries, upstreamSymbolOf } from '../shared/market.ts';

const PRIVATE_CHANNELS = ['balance', 'orders', 'positions', 'myTrades'] as const;
type PrivateChannel = (typeof PRIVATE_CHANNELS)[number];

const MAX_QUEUED_FRAMES = 512;
const KEEPALIVE_MS = 25 * 60_000;

export interface BinancePrivateStreamOptions {
  readonly credentials: ProviderCredentials;
  readonly warn?: (message: string) => void;
}

function privateChannelOf(value: unknown): value is PrivateChannel {
  return typeof value === 'string' && (PRIVATE_CHANNELS as readonly string[]).includes(value);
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

function rowsOf(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.map(recordOf).filter((one): one is Record<string, unknown> => one !== undefined)
    : [];
}

function sideOf(value: unknown): 'buy' | 'sell' | undefined {
  return value === 'BUY' ? 'buy' : value === 'SELL' ? 'sell' : undefined;
}

/** EgressPort → BinanceFetch（只保留 rest 需要的三件：ok/status/json）。 */
function fetchOf(port: EgressPort): BinanceFetch {
  return async (url, init) => {
    const response = await port.fetchJson(url, init === undefined ? undefined : {
      ...(init.method === undefined ? {} : { method: init.method }),
      ...(init.headers === undefined ? {} : { headers: init.headers }),
    });
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      json: async () => response.body,
    };
  };
}

function mergeBalance(frame: Record<string, unknown>, known: Map<string, number>): unknown | undefined {
  const account = recordOf(frame['a']);
  if (account === undefined) return undefined;
  const balances = rowsOf(account['B']);
  if (balances.length === 0) return undefined;
  for (const row of balances) {
    const asset = typeof row['a'] === 'string' ? row['a'] : undefined;
    const amount = numberOf(row['wb']) ?? numberOf(row['cw']);
    if (asset !== undefined && amount !== undefined) known.set(asset, amount);
  }
  return {
    total: Object.fromEntries(known),
    timestamp: numberOf(frame['E']) ?? Date.now(),
  };
}

function positionPayloads(frame: Record<string, unknown>): readonly unknown[] {
  const account = recordOf(frame['a']);
  const positions = rowsOf(account?.['P']);
  const frames: unknown[] = [];
  for (const row of positions) {
    const symbol = typeof row['s'] === 'string' ? row['s'] : undefined;
    const contracts = numberOf(row['pa']);
    if (symbol === undefined || contracts === undefined || contracts === 0) continue;
    const entryPrice = numberOf(row['ep']);
    const markPrice = numberOf(row['markPrice']);
    const unrealizedPnl = numberOf(row['up']);
    const leverage = numberOf(row['leverage']);
    frames.push({
      symbol,
      side: contracts > 0 ? 'long' : 'short',
      contracts: Math.abs(contracts),
      ...(entryPrice === undefined ? {} : { entryPrice }),
      ...(markPrice === undefined ? {} : { markPrice }),
      ...(unrealizedPnl === undefined ? {} : { unrealizedPnl }),
      ...(leverage === undefined ? {} : { leverage }),
      timestamp: numberOf(frame['E']) ?? Date.now(),
    });
  }
  return frames;
}

function orderPayload(frame: Record<string, unknown>): unknown | undefined {
  const order = recordOf(frame['o']);
  if (order === undefined) return undefined;
  const symbol = typeof order['s'] === 'string' ? order['s'] : undefined;
  if (symbol === undefined) return undefined;
  const amount = numberOf(order['q']);
  const filled = numberOf(order['z']);
  return {
    ...(typeof order['i'] === 'number' ? { id: String(order['i']) } : {}),
    ...(typeof order['c'] === 'string' ? { clientOrderId: order['c'] } : {}),
    symbol,
    ...(typeof order['o'] === 'string' ? { type: order['o'] } : {}),
    ...(sideOf(order['S']) === undefined ? {} : { side: sideOf(order['S']) }),
    ...(numberOf(order['p']) === undefined ? {} : { price: numberOf(order['p']) }),
    ...(amount === undefined ? {} : { amount }),
    ...(filled === undefined ? {} : { filled }),
    ...(amount === undefined || filled === undefined ? {} : { remaining: Math.max(0, amount - filled) }),
    ...(typeof order['X'] === 'string' ? { status: order['X'] } : {}),
    timestamp: numberOf(order['T']) ?? numberOf(frame['E']) ?? Date.now(),
  };
}

function tradePayload(frame: Record<string, unknown>): unknown | undefined {
  const order = recordOf(frame['o']);
  if (order === undefined) return undefined;
  const symbol = typeof order['s'] === 'string' ? order['s'] : undefined;
  const amount = numberOf(order['l']) ?? numberOf(order['z']);
  const price = numberOf(order['L']) ?? numberOf(order['ap']);
  if (symbol === undefined || amount === undefined || price === undefined) return undefined;
  return {
    ...(typeof order['t'] === 'number' ? { id: String(order['t']) } : {}),
    ...(typeof order['i'] === 'number' ? { orderId: String(order['i']) } : {}),
    symbol,
    ...(sideOf(order['S']) === undefined ? {} : { side: sideOf(order['S']) }),
    price,
    amount,
    timestamp: numberOf(order['T']) ?? numberOf(frame['E']) ?? Date.now(),
  };
}

/**
 * 造 Binance 永续私有流切面。
 * @param options - 凭据读写面与诊断出口。
 * @returns `stream` 切面。
 */
export function createBinancePrivateStream(options: BinancePrivateStreamOptions): StreamFacet {
  const warn = options.warn ?? (() => {});

  return {
    caps: {
      channels: [...PRIVATE_CHANNELS],
      markets: [LINEAR_MARKET, INVERSE_MARKET],
      channelMarkets: {
        balance: [LINEAR_MARKET, INVERSE_MARKET],
        orders: [LINEAR_MARKET, INVERSE_MARKET],
        positions: [LINEAR_MARKET, INVERSE_MARKET],
        myTrades: [LINEAR_MARKET, INVERSE_MARKET],
      },
      unwatch: true,
      connKey: (spec) => `binance#private#${spec.credentialRef ?? ''}#${marketOfSeries(spec.series)}`,
    },

    async connect(init) {
      if (init.openSocket === undefined) throw new Error('binance: 宿主没有提供 WebSocket 端口');
      const first = init.specs[0];
      if (first === undefined) throw new Error('binance: 这条私有连接没有 spec');
      const market = marketOfSeries(first.series);
      if (market !== LINEAR_MARKET && market !== INVERSE_MARKET) {
        throw Object.assign(new Error(`binance: 私有流只支持永续（收到 ${market}）`), { code: 'not-covered' });
      }
      for (const spec of init.specs) {
        if (!privateChannelOf(spec.channel)) {
          throw Object.assign(new Error(`binance: ${spec.channel} 不是私有流通道`), { code: 'bad-args' });
        }
      }
      const ref = first.credentialRef?.trim() ?? '';
      if (ref === '') throw Object.assign(new Error('binance: 私有流缺少 credentialRef'), { code: 'bad-args' });
      const testnet = ref.startsWith('testnet:');
      const id = testnet ? ref.slice('testnet:'.length) : ref;
      const values = await options.credentials.read({ id, mode: testnet ? 'testnet' : 'live' });
      const key = values?.['apiKey'];
      const secret = values?.['apiSecret'];
      if (key === undefined || secret === undefined || key === '' || secret === '') {
        throw Object.assign(new Error('binance: 私有流凭据未配置'), { code: 'forbidden' });
      }

      const base = testnet
        ? 'https://testnet.binancefuture.com'
        : market === INVERSE_MARKET ? 'https://dapi.binance.com' : 'https://fapi.binance.com';
      const rest = createBinanceRest({
        fetch: fetchOf(init.port),
        baseUrlOf: () => base,
        credentialPrefixOf: () => FUTURES_PREFIXES.live,
        now: Date.now,
      });
      const account: TradingAccount = {
        id,
        label: id,
        executorId: market === INVERSE_MARKET ? 'binance-coinm' : 'binance-usdm',
        mode: testnet ? 'testnet' : 'live',
        defaultRiskRuleId: '',
        createdAt: 0,
        updatedAt: 0,
      };
      const listenPath = market === INVERSE_MARKET ? '/dapi/v1/listenKey' : '/fapi/v1/listenKey';
      const created = await rest.request(account, 'POST', listenPath, {}, { key, secret });
      const listenKey = recordOf(created)?.['listenKey'];
      if (typeof listenKey !== 'string' || listenKey === '') {
        throw new Error('binance: 私有流没有拿到 listenKey');
      }
      const wsOrigin = testnet
        ? 'wss://stream.binancefuture.com'
        : market === INVERSE_MARKET ? 'wss://dstream.binance.com' : 'wss://fstream.binance.com';
      /*
       * USDⓈ-M 的 2026-04 分流迁移：未指定 /private 的连接只收 Public 类数据，
       * 用户数据流会静默无帧。COIN-M 与测试网仍是旧的 `/ws`。
       */
      const wsPath = market === INVERSE_MARKET || testnet ? '/ws' : '/private/ws';
      const socket = await init.openSocket(`${wsOrigin}${wsPath}/${encodeURIComponent(listenKey)}`);

      const balances = new Map<string, number>();
      const byChannel = new Map<PrivateChannel, StreamSpec[]>();
      for (const spec of init.specs) {
        const channel = spec.channel as PrivateChannel;
        const list = byChannel.get(channel) ?? [];
        list.push(spec);
        byChannel.set(channel, list);
      }
      const queue: StreamFrame[] = [];
      let wake: (() => void) | undefined;
      let ended = false;
      let opened = false;
      let keepalive: ReturnType<typeof setInterval> | undefined;
      let rejectReady: ((error: unknown) => void) | undefined;
      const notify = (): void => { wake?.(); wake = undefined; };
      const enqueue = (frame: StreamFrame): void => {
        if (ended) return;
        if (queue.length >= MAX_QUEUED_FRAMES) queue.shift();
        queue.push(frame);
        notify();
      };
      const emit = (channel: PrivateChannel, payload: unknown, symbol?: string): void => {
        for (const spec of byChannel.get(channel) ?? []) {
          // 一条私有连接可以同时挂多个标的；成交/订单只能投给对得上的 spec。
          if (symbol !== undefined && upstreamSymbolOf(spec.series) !== symbol) continue;
          enqueue({ kind: 'frame', key: spec.key, payload });
        }
      };
      const end = (): void => {
        if (ended) return;
        ended = true;
        if (keepalive !== undefined) clearInterval(keepalive);
        keepalive = undefined;
        notify();
      };

      const ready = new Promise<void>((resolve, reject) => {
        rejectReady = reject;
        socket.onOpen(() => {
          opened = true;
          keepalive = setInterval(() => {
            void rest.request(account, 'PUT', listenPath, {}, { key, secret }).catch(() => {
              warn('binance: 私有流 listenKey 续期失败');
            });
          }, KEEPALIVE_MS);
          (keepalive as { unref?: () => void }).unref?.();
          resolve();
        });
      });
      socket.onError((error) => {
        if (!opened) rejectReady?.(error);
        end();
      });
      socket.onClose(() => {
        if (!opened) rejectReady?.(new Error('binance: 私有流在 ready 之前关闭'));
        end();
      });
      socket.onMessage((text) => {
        let frame: Record<string, unknown>;
        try {
          const parsed = JSON.parse(text) as unknown;
          const record = recordOf(parsed);
          if (record === undefined) return;
          frame = record;
        } catch {
          return;
        }
        const event = frame['e'];
        if (event === 'listenKeyExpired') {
          end();
          try { socket.close(); } catch { /* 已关闭 */ }
          return;
        }
        if (event === 'ACCOUNT_UPDATE') {
          const balance = mergeBalance(frame, balances);
          if (balance !== undefined) emit('balance', balance);
          for (const position of positionPayloads(frame)) {
            const symbol = recordOf(position)?.['symbol'];
            emit('positions', position, typeof symbol === 'string' ? symbol : undefined);
          }
          return;
        }
        if (event === 'ORDER_TRADE_UPDATE') {
          const order = orderPayload(frame);
          if (order !== undefined) {
            const symbol = recordOf(order)?.['symbol'];
            emit('orders', order, typeof symbol === 'string' ? symbol : undefined);
          }
          // 只有真正成交的 execution type 才有成交帧；NEW/CANCELED 的 l 是 0。
          const execution = recordOf(frame['o'])?.['x'];
          if (execution === 'TRADE') {
            const trade = tradePayload(frame);
            if (trade !== undefined) {
              const symbol = recordOf(trade)?.['symbol'];
              emit('myTrades', trade, typeof symbol === 'string' ? symbol : undefined);
            }
          }
          return;
        }
        if (event === 'outboundAccountPosition' || event === 'executionReport') {
          // 现货 user data stream 不在本版；收到也不假装解析成永续字段。
          warn(`binance: 私有流忽略现货事件 ${String(event)}`);
        }
      });

      return {
        ready,
        subscribe() { /* 一条私有连接按 credential + market 复用 */ },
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
          end();
          try { socket.close(); } catch { /* 已关闭 */ }
        },
      };
    },
  };
}
