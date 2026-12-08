// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ConnectionDriver, ConnectionInit, ConnectionSocket, StreamFacet, StreamFrame, StreamSpec, StreamTicker } from 'dsh-invest';
import type { Auth } from './auth.ts';
import { providerError } from './errors.ts';

const HEARTBEAT_MS = 30_000;

function finite(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function tickerOf(raw: Record<string, unknown>): StreamTicker | undefined {
  const last = finite(raw['last_price']);
  const timestamp = finite(raw['timestamp']);
  if (last === undefined) return undefined;
  const open = finite(raw['open']);
  const high = finite(raw['high_24h']);
  const low = finite(raw['low_24h']);
  const prevClose = finite(raw['prev_close']);
  const changePct = finite(raw['price_change_percent_24h']);
  const bid = finite(raw['bid_price']);
  const ask = finite(raw['ask_price']);
  const baseVolume = finite(raw['volume_24h']);
  const quoteVolume = finite(raw['quote_volume_24h']);
  return {
    last,
    ...(bid === undefined ? {} : { bid }),
    ...(ask === undefined ? {} : { ask }),
    ...(open === undefined ? {} : { open }),
    ...(high === undefined ? {} : { high }),
    ...(low === undefined ? {} : { low }),
    ...(prevClose === undefined ? {} : { prevClose }),
    ...(changePct === undefined ? {} : { changePct }),
    ...(baseVolume === undefined ? {} : { baseVolume }),
    ...(quoteVolume === undefined ? {} : { quoteVolume }),
    timestamp: timestamp !== undefined && timestamp > 0 ? Math.round(timestamp) : Date.now(),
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
  return {
    frames: {
      async *[Symbol.asyncIterator]() {
        while (true) {
          const next = queue.shift();
          if (next !== undefined) { yield next; continue; }
          if (ended) return;
          await new Promise<void>((resolve) => { wake = resolve; });
        }
      },
    },
    push,
    end: () => { ended = true; wake?.(); wake = undefined; },
  };
}

export function tickDbStream(auth: Auth): StreamFacet {
  return {
    caps: {
      channels: ['ticker'],
      markets: ['stock'],
      channelMarkets: { ticker: ['stock'] },
      unwatch: false,
      connKey: () => 'tickdb#cn-stock-ticker',
    },
    async connect(init: ConnectionInit): Promise<ConnectionDriver> {
      const openSocket = init.openSocket;
      if (openSocket === undefined) throw providerError('not-covered', 'TickDB 推送需要宿主 WebSocket');
      const apiKey = await auth.resolve();
      const active = new Map<string, StreamSpec>();
      for (const spec of init.specs) {
        if (spec.channel === 'ticker' && spec.series.family === 'stock') active.set(spec.key, spec);
      }
      if (active.size === 0) throw providerError('bad-args', 'TickDB 连接没有 ticker/stock 订阅');
      const socket: ConnectionSocket = await openSocket(`wss://api.tickdb.ai/v1/realtime?api_key=${encodeURIComponent(apiKey)}`);
      const output = framesOf();
      let opened = false;
      let closed = false;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      const subscribeSymbols = (): void => {
        const symbols = [...new Set([...active.values()].map((spec) => spec.series.symbol))];
        if (symbols.length === 0) return;
        send({ cmd: 'subscribe', data: { channel: 'ticker', symbols } });
      };
      let resolveReady: (() => void) | undefined;
      let rejectReady: ((error: unknown) => void) | undefined;
      const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
      const send = (payload: unknown): void => { if (!closed) { try { socket.send(JSON.stringify(payload)); } catch { /* onClose */ } } };
      const stop = (): void => { if (heartbeat !== undefined) clearInterval(heartbeat); heartbeat = undefined; };
      const fail = (error: unknown): void => {
        if (closed) return;
        closed = true;
        stop();
        if (!opened) rejectReady?.(error);
        output.push({ kind: 'status', state: 'retrying' });
        output.end();
      };
      socket.onOpen(() => {
        opened = true;
        subscribeSymbols();
        resolveReady?.();
        heartbeat = setInterval(() => send({ cmd: 'ping' }), HEARTBEAT_MS);
        (heartbeat as { unref?: () => void }).unref?.();
      });
      socket.onMessage((data) => {
        let parsed: unknown;
        try { parsed = JSON.parse(data); } catch { return; }
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of list) {
          if (typeof item !== 'object' || item === null) continue;
          const frame = item as { readonly cmd?: unknown; readonly code?: unknown; readonly message?: unknown; readonly data?: unknown };
          if (frame.cmd === 'error') {
            fail(providerError('upstream-error', `TickDB 推送错误 ${String(frame.code ?? '')}`));
            return;
          }
          if (frame.cmd !== 'ticker') continue;
          const raw = frame.data;
          if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
          const record = raw as Record<string, unknown>;
          const symbol = typeof record['symbol'] === 'string' ? record['symbol'] : undefined;
          const ticker = tickerOf(record);
          if (symbol === undefined || ticker === undefined) continue;
          for (const [key, spec] of active) {
            if (spec.series.symbol === symbol) output.push({ kind: 'frame', key, payload: ticker });
          }
        }
      });
      socket.onClose(() => fail(providerError('upstream-error', 'TickDB 推送已断开')));
      socket.onError((error) => fail(error));
      return {
        ready,
        subscribe(spec) {
          if (closed || spec.channel !== 'ticker' || active.has(spec.key)) return;
          active.set(spec.key, spec);
          subscribeSymbols();
        },
        frames: output.frames,
        async close() {
          if (closed) return;
          closed = true;
          stop();
          output.end();
          try { socket.close(); } catch { /* 已断 */ }
        },
      };
    },
  };
}
