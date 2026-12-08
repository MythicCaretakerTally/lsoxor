// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股实时：ticker 走上游 WS（`w.sinajs.cn/wskt?list=sh600519`），bars 走 1m 轮询。
 *
 * 两条逻辑连接分开（`connKey` 带通道）：ticker 是真推送；bars 是 provider 自己的
 * 定时器（`caps.push` 保守为 false）。HTTP 在宿主这一侧，浏览器只收 Hub 帧。
 *
 * 分时的 1m bar 由后端 `intraday-watch` 落盘；客户端只展示 Hub 的服务端 bar。
 *
 * @module dsh-invest-provider-sina/host/stock-stream
 */

import type {
  ConnectionDriver,
  ConnectionInit,
  HistoryFacet,
  StreamFacet,
  StreamFrame,
  StreamSpec,
  StreamTicker,
} from 'dsh-invest';
import { SINA_WS_HEADERS } from '../shared/datasets.ts';
import { sinaStockAccepts } from '../shared/stock.ts';
import { sinaStockHistoryFacet } from './stock-history.ts';
import { stockTickerOf } from './stock-quote.ts';

const VENUE = 'sina.cn';
const WS_BASE = 'wss://w.sinajs.cn/wskt?list=';
const BARS_INTERVAL_MS = 5_000;
const TAIL_BARS = 4;
const MAX_QUEUED_FRAMES = 256;

/** 一根 bar 的线上形状（与东财/Eastmoney 的 bars 帧一致）。 */
function frameBarOf(bar: { eventTime: number; open: number; high: number; low: number; close: number; volume?: number; amount?: number }): Record<string, number> {
  return {
    time: bar.eventTime,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.amount === undefined ? {} : { quoteVolume: bar.amount }),
  };
}

/** 帧队列 + 唤醒；ticker 与 bars 共用。 */
function queueOf(): {
  queue: StreamFrame[];
  enqueue: (frame: StreamFrame) => void;
  wake: () => Promise<void>;
  end: () => void;
  ended: () => boolean;
} {
  const queue: StreamFrame[] = [];
  let wakeUp: (() => void) | undefined;
  let ended = false;
  return {
    queue,
    enqueue(frame) {
      if (ended) return;
      if (queue.length >= MAX_QUEUED_FRAMES) queue.shift();
      queue.push(frame);
      wakeUp?.();
      wakeUp = undefined;
    },
    async wake() {
      if (queue.length > 0 || ended) return;
      await new Promise<void>((resolve) => { wakeUp = resolve; });
    },
    end() {
      ended = true;
      wakeUp?.();
      wakeUp = undefined;
    },
    ended: () => ended,
  };
}

/**
 * 造 `sina.cn` 的 stream 切面。
 * @param options - WS origin / 轮询间隔 / 可选 history 注入（测试）。
 * @returns stream 切面。
 */
export function createSinaStockStream(options: {
  readonly wsUrl?: string;
  readonly barsIntervalMs?: number;
  readonly history?: HistoryFacet;
  readonly venue?: string;
  readonly markets?: readonly string[];
} = {}): StreamFacet {
  const base = options.wsUrl ?? WS_BASE;
  const history = options.history ?? sinaStockHistoryFacet();
  const interval = options.barsIntervalMs ?? BARS_INTERVAL_MS;
  const venue = options.venue ?? VENUE;

  return {
    caps: {
      channels: ['bars', 'ticker'],
      markets: options.markets ?? ['stock'],
      timeframes: ['1m'],
      unwatch: true,
      channelPush: { ticker: true, bars: false },
      connKey: (spec: StreamSpec) => `${venue}#${spec.channel}#${spec.series.symbol}`,
    },
    async connect(init: ConnectionInit): Promise<ConnectionDriver> {
      const first = init.specs[0];
      if (first === undefined) throw Object.assign(new Error('sina.cn: 这条连接没有可用 spec'), { code: 'bad-args' });
      const symbol = first.series.symbol.trim().toLowerCase();
      if (!sinaStockAccepts(symbol)) {
        throw Object.assign(new Error(`${venue}: 不认识 ${first.series.symbol}`), { code: 'not-covered' });
      }
      if (first.channel === 'ticker') return connectTicker(init, first, symbol, base);
      if (first.channel === 'bars') return connectBars(init, first, history, interval);
      throw Object.assign(new Error(`${venue}: 没有通道 ${first.channel}`), { code: 'not-covered' });
    },
  };
}

/** ticker：上游 WS。 */
async function connectTicker(init: ConnectionInit, first: StreamSpec, symbol: string, base: string): Promise<ConnectionDriver> {
  if (init.openSocket === undefined) throw new Error('sina.cn: 宿主没有提供 WebSocket 端口');
  const socket = await init.openSocket(`${base}${symbol}`, { headers: SINA_WS_HEADERS });
  const queue = queueOf();
  let opened = false;
  let rejectReady: ((error: unknown) => void) | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    rejectReady = reject;
    socket.onOpen(() => { opened = true; resolve(); });
  });
  const close = (): void => { queue.end(); try { socket.close(); } catch { /* 已关闭 */ } };
  socket.onError((error) => {
    if (!opened) rejectReady?.(error);
    queue.end();
  });
  socket.onClose(() => {
    if (!opened) rejectReady?.(new Error('sina.cn: 连接在 ready 之前关闭'));
    queue.end();
  });
  socket.onMessage((text) => {
    const equals = text.indexOf('=');
    if (equals <= 0) return;
    const raw = text.slice(0, equals).trim().toLowerCase();
    const name = raw.startsWith('var hq_str_') ? raw.slice('var hq_str_'.length).replace(/[^a-z0-9]/gu, '') : raw;
    if (name !== symbol) return;
    const fields = text.slice(equals + 1).split(',');
    const ticker: StreamTicker | undefined = stockTickerOf(fields);
    if (ticker !== undefined) queue.enqueue({ kind: 'frame', key: first.key, payload: ticker });
  });
  const abort = (): void => { close(); };
  init.signal.addEventListener('abort', abort);
  return {
    ready,
    subscribe() { /* 单标的连接，订阅在 connect 时已带上 */ },
    unsubscribe() { /* 同上；Hub 的 connKey 按标的拆分 */ },
    frames: {
      async *[Symbol.asyncIterator]() {
        while (!queue.ended()) {
          const frame = queue.queue.shift();
          if (frame !== undefined) { yield frame; continue; }
          await queue.wake();
        }
        while (queue.queue.length > 0) yield queue.queue.shift()!;
      },
    },
    async close() {
      init.signal.removeEventListener('abort', abort);
      close();
    },
  };
}

/** bars：1m 轮询；只发内容变化的 bar。 */
async function connectBars(
  init: ConnectionInit,
  first: StreamSpec,
  history: HistoryFacet,
  interval: number,
): Promise<ConnectionDriver> {
  const queue = queueOf();
  const pushed = new Map<number, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reading = false;
  // Hub 可能把 Vela 的 `1` 原样带进来；history 切面只认契约的 `1m`。
  const timeframe = String(first.series.timeframe) === '1' ? '1m' : first.series.timeframe;

  const read = async (): Promise<void> => {
    if (queue.ended()) return;
    try {
      const page = await history.fetch({ series: { ...first.series, timeframe }, limit: TAIL_BARS, to: Date.now() }, init.port);
      for (const bar of page.bars) {
        const payload = frameBarOf(bar);
        const signature = JSON.stringify(payload);
        if (pushed.get(bar.eventTime) === signature) continue;
        pushed.set(bar.eventTime, signature);
        queue.enqueue({ kind: 'frame', key: first.key, payload });
      }
      if (pushed.size > 8) {
        const keep = [...pushed.keys()].sort((left, right) => right - left).slice(0, 4);
        for (const at of [...pushed.keys()]) if (!keep.includes(at)) pushed.delete(at);
      }
    } catch (error) {
      queue.enqueue({ kind: 'status', state: 'retrying' });
      void error;
    }
  };

  const schedule = (): void => {
    if (queue.ended()) return;
    timer = setTimeout(() => { timer = undefined; void kick(); }, interval);
    (timer as { unref?: () => void }).unref?.();
  };
  const kick = async (): Promise<void> => {
    if (queue.ended() || reading) return;
    reading = true;
    try { await read(); } finally { reading = false; schedule(); }
  };

  await read();
  schedule();
  const abort = (): void => { queue.end(); if (timer !== undefined) clearTimeout(timer); };
  init.signal.addEventListener('abort', abort);
  return {
    ready: Promise.resolve(),
    subscribe() { /* 单标的连接 */ },
    unsubscribe() { /* 同上 */ },
    frames: {
      async *[Symbol.asyncIterator]() {
        while (!queue.ended()) {
          const frame = queue.queue.shift();
          if (frame !== undefined) { yield frame; continue; }
          await queue.wake();
        }
        while (queue.queue.length > 0) yield queue.queue.shift()!;
      },
    },
    async close() {
      init.signal.removeEventListener('abort', abort);
      queue.end();
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
