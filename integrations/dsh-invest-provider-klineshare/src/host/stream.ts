import type { ConnectionDriver, ConnectionInit, ConnectionSocket, StreamFacet, StreamFrame, StreamSpec, StreamTicker } from 'dsh-invest';
import type { Auth } from './auth.ts';
import { providerError } from './errors.ts';

const HEARTBEAT_MS = 15_000;

function finite(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function tickerOf(raw: Record<string, unknown>): StreamTicker | undefined {
  const last = finite(raw['c']) ?? finite(raw['price']) ?? finite(raw['last']);
  const timestamp = finite(raw['t']) ?? finite(raw['timestamp']);
  if (last === undefined) return undefined;
  const open = finite(raw['o']);
  const high = finite(raw['h']);
  const low = finite(raw['l']);
  const prevClose = finite(raw['pc']);
  const volume = finite(raw['v']);
  const quoteVolume = finite(raw['to']);
  const changePct = prevClose !== undefined && prevClose > 0 ? ((last - prevClose) / prevClose) * 100 : undefined;
  return {
    last,
    ...(open === undefined ? {} : { open }),
    ...(high === undefined ? {} : { high }),
    ...(low === undefined ? {} : { low }),
    ...(prevClose === undefined ? {} : { prevClose }),
    ...(volume === undefined ? {} : { baseVolume: volume }),
    ...(quoteVolume === undefined ? {} : { quoteVolume }),
    ...(changePct === undefined ? {} : { changePct }),
    timestamp: timestamp !== undefined && timestamp > 0
      ? (timestamp < 1e12 ? Math.round(timestamp * 1000) : Math.round(timestamp))
      : Date.now(),
  };
}

function framesOf(): { frames: AsyncIterable<StreamFrame>; push(frame: StreamFrame): void; end(): void } {
  const queue: StreamFrame[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  const push = (frame: StreamFrame): void => {
    if (ended) return;
    queue.push(frame);
    wake?.();
    wake = undefined;
  };
  const end = (): void => {
    ended = true;
    wake?.();
    wake = undefined;
  };
  return {
    frames: {
      async *[Symbol.asyncIterator]() {
        while (true) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          if (ended) return;
          await new Promise<void>((resolve) => { wake = resolve; });
        }
      },
    },
    push,
    end,
  };
}

export function klineShareStream(auth: Auth): StreamFacet {
  return {
    caps: {
      channels: ['ticker'],
      markets: ['stock'],
      channelMarkets: { ticker: ['stock'] },
      unwatch: true,
      connKey: () => 'klineshare#ticker',
    },
    async connect(init: ConnectionInit): Promise<ConnectionDriver> {
      const openSocket = init.openSocket;
      if (openSocket === undefined) throw providerError('not-covered', 'KlineShare 推送需要宿主 WebSocket');
      const apiKey = await auth.resolve();
      const active = new Map<string, StreamSpec>();
      for (const spec of init.specs) {
        if (spec.channel !== 'ticker' || spec.series.family !== 'stock') continue;
        active.set(spec.key, spec);
      }
      if (active.size === 0) throw providerError('bad-args', 'KlineShare 连接没有 ticker/stock 订阅');
      const socket: ConnectionSocket = await openSocket(`wss://klineshare.cn/v1/realtime/ws?api_key=${encodeURIComponent(apiKey)}`);
      const output = framesOf();
      let opened = false;
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let resolveReady: (() => void) | undefined;
      let rejectReady: ((error: unknown) => void) | undefined;
      const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
      const send = (payload: unknown): void => {
        if (closed) return;
        try { socket.send(JSON.stringify(payload)); } catch { /* 断线由 onClose 收尾 */ }
      };
      const sub = (): void => {
        const symbols = [...new Set([...active.values()].map((spec) => spec.series.symbol))];
        if (symbols.length > 0) send({ op: 'sub', symbols, snapshot: true });
      };
      const stopHeartbeat = (): void => {
        if (heartbeat !== undefined) clearInterval(heartbeat);
        heartbeat = undefined;
      };
      const fail = (error: unknown): void => {
        if (closed) return;
        closed = true;
        stopHeartbeat();
        if (!opened) rejectReady?.(error);
        output.push({ kind: 'status', state: 'retrying' });
        output.end();
      };
      socket.onOpen(() => {
        opened = true;
        sub();
        heartbeat = setInterval(() => send({ op: 'ping' }), HEARTBEAT_MS);
        (heartbeat as { unref?: () => void }).unref?.();
      });
      socket.onMessage((data) => {
        let parsed: unknown;
        try { parsed = JSON.parse(data); } catch { return; }
        if (typeof parsed !== 'object' || parsed === null) return;
        const frame = parsed as { readonly type?: unknown; readonly evicted?: unknown; readonly symbol?: unknown };
        if (frame.type === 'ready') {
          resolveReady?.();
          return;
        }
        if (frame.type === 'error' || frame.type === 'evicted') {
          fail(providerError('upstream-error', `KlineShare 推送${String(frame.type)}`));
          return;
        }
        if (frame.type !== 'tick') return;
        const raw = parsed as Record<string, unknown>;
        const symbol = typeof raw['symbol'] === 'string' ? raw['symbol'] : undefined;
        if (symbol === undefined) return;
        const ticker = tickerOf(raw);
        if (ticker === undefined) return;
        for (const [key, spec] of active) {
          if (spec.series.symbol !== symbol) continue;
          output.push({ kind: 'frame', key, payload: ticker });
        }
      });
      socket.onClose(() => { fail(providerError('upstream-error', 'KlineShare 推送已断开')); });
      socket.onError((error) => { fail(error); });
      const driver: ConnectionDriver = {
        ready,
        subscribe(spec) {
          if (closed || spec.channel !== 'ticker' || active.has(spec.key)) return;
          active.set(spec.key, spec);
          sub();
        },
        unsubscribe(spec) {
          if (closed || !active.delete(spec.key)) return;
          const symbol = spec.series.symbol;
          const still = [...active.values()].some((one) => one.series.symbol === symbol);
          if (!still) send({ op: 'unsub', symbols: [symbol] });
        },
        frames: output.frames,
        async close() {
          if (closed) return;
          closed = true;
          stopHeartbeat();
          output.end();
          try { socket.close(); } catch { /* 已断 */ }
        },
      };
      return driver;
    },
  };
}
