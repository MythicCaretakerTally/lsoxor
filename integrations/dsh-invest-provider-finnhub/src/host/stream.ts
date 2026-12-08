// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `trades` 推送：一条 `wss://ws.finnhub.io` 连接，按 symbol 订阅/退订。
 *
 * 上游要求 token 在 query 里，且空闲连接会被断开；驱动负责 30 秒心跳。
 * 重连、宽限与引用计数都在 Hub，这里只描述一条连接怎么收发。
 *
 * @module dsh-invest-provider-finnhub/host/stream
 */

import type {
  ConnectionDriver,
  MarketKey,
  StreamFacet,
  StreamFrame,
  StreamSpec,
} from 'dsh-invest';
import { resolveKey, type FinnhubAuthOptions } from './auth.ts';
import { tokenlessError } from './http.ts';
import { numberOf, recordOf, textOf } from './parse.ts';

const WS = 'wss://ws.finnhub.io';
const HEARTBEAT_MS = 30_000;

/** 一条 trade → StreamTrade 的载荷。 */
function tradePayload(value: unknown): { price: number; amount: number; timestamp: number } | undefined {
  const record = recordOf(value);
  if (record === undefined) return undefined;
  const price = numberOf(record['p']);
  const amount = numberOf(record['v']);
  const timestamp = numberOf(record['t']);
  if (price === undefined || amount === undefined || timestamp === undefined) return undefined;
  return { price, amount, timestamp };
}

/**
 * 造 `trades` 切面。
 * @param options - 认证面与市场范围。
 * @returns 推送切面。
 */
export function finnhubTradesFacet(options: {
  readonly auth: FinnhubAuthOptions;
  readonly markets: readonly MarketKey[];
  readonly base?: string;
}): StreamFacet {
  return {
    caps: {
      channels: ['trades'],
      markets: [...options.markets],
      push: true,
      unwatch: true,
      connKey: () => 'finnhub#trades',
    },
    async connect(init) {
      const key = await resolveKey(options.auth);
      if (key === undefined) throw tokenlessError();
      const socket = await init.openSocket?.(`${options.base ?? WS}?token=${encodeURIComponent(key)}`);
      if (socket === undefined) throw new Error('宿主没有提供 WebSocket 面');

      /** symbol → 订阅它的 spec key 集合。 */
      const subscribers = new Map<string, Set<string>>();
      const queue: StreamFrame[] = [];
      let wake: (() => void) | undefined;
      let closed = false;
      let opened = false;
      let readySettled = false;

      const push = (frame: StreamFrame): void => {
        if (closed) return;
        queue.push(frame);
        wake?.();
        wake = undefined;
      };
      const send = (payload: unknown): void => {
        if (!closed) socket.send(JSON.stringify(payload));
      };
      const addSpec = (spec: StreamSpec): void => {
        const keys = subscribers.get(spec.series.symbol) ?? new Set<string>();
        keys.add(spec.key);
        subscribers.set(spec.series.symbol, keys);
        if (opened) send({ type: 'subscribe', symbol: spec.series.symbol });
      };

      for (const spec of init.specs) addSpec(spec);

      let resolveReady: () => void = () => undefined;
      let rejectReady: (error: unknown) => void = () => undefined;
      const ready = new Promise<void>((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
      });
      const settle = (): void => {
        readySettled = true;
      };

      const heartbeat = setInterval(() => send({ type: 'ping' }), HEARTBEAT_MS);
      const end = (): void => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        wake?.();
        wake = undefined;
      };

      socket.onOpen(() => {
        opened = true;
        for (const symbol of subscribers.keys()) send({ type: 'subscribe', symbol });
        push({ kind: 'status', state: 'live' });
        settle();
        resolveReady();
      });
      socket.onMessage((data) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(data);
        } catch {
          return;
        }
        const record = recordOf(parsed);
        if (record === undefined || record['type'] !== 'trade') return;
        const rows = Array.isArray(record['data']) ? record['data'] : [];
        for (const row of rows) {
          const symbol = textOf(recordOf(row)?.['s']);
          if (symbol === undefined) continue;
          const keys = subscribers.get(symbol);
          if (keys === undefined) continue;
          const payload = tradePayload(row);
          if (payload === undefined) continue;
          for (const specKey of keys) push({ kind: 'frame', key: specKey, payload });
        }
      });
      socket.onError((error) => {
        if (!readySettled) {
          readySettled = true;
          rejectReady(error);
        }
        end();
      });
      socket.onClose(() => end());

      async function* frames(): AsyncGenerator<StreamFrame> {
        while (!closed) {
          const frame = queue.shift();
          if (frame !== undefined) {
            yield frame;
            continue;
          }
          await new Promise<void>((resolve) => { wake = resolve; });
        }
      }

      const driver: ConnectionDriver = {
        ready,
        frames: frames(),
        subscribe(spec) {
          if (!closed) addSpec(spec);
        },
        unsubscribe(spec) {
          const keys = subscribers.get(spec.series.symbol);
          if (keys === undefined) return;
          keys.delete(spec.key);
          if (keys.size > 0) return;
          subscribers.delete(spec.series.symbol);
          if (opened && !closed) send({ type: 'unsubscribe', symbol: spec.series.symbol });
        },
        async close() {
          end();
          socket.close();
        },
      };
      return driver;
    },
  };
}
