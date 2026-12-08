// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 新浪期货的公开行情推送（`wss://w.sinajs.cn/wskt?list=nf_AU0`）。
 *
 * 只做 **ticker**：上游一行是逗号分隔的字段，内盘商品、中金所股指与外盘的列序
 * 不同，按资产类型分派；没有可靠的盘口列，所以不伪造 orderbook。
 *
 * @module dsh-invest-provider-sina/host/stream
 */

import type { ConnectionDriver, ConnectionInit, StreamFrame, StreamSpec, StreamTicker } from 'dsh-invest';
import { sinaFuturesHistoryOf } from '../shared/futures.ts';
import { SINA_WS_HEADERS } from '../shared/datasets.ts';

const VENUE = 'sina.futures';
const WS_BASE = 'wss://w.sinajs.cn/wskt?list=';
const MAX_QUEUED_FRAMES = 256;

function numberOf(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function positiveOf(value: string | undefined): number | undefined {
  const parsed = numberOf(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

function timeOf(date: string | undefined, time: string | undefined): number {
  const cleaned = (time ?? '').replace(/:/g, '');
  const day = (date ?? '').trim();
  if (!/^\d{8}$/.test(day) || !/^\d{6}$/.test(cleaned)) return Date.now();
  const stamp = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T${cleaned.slice(0, 2)}:${cleaned.slice(2, 4)}:${cleaned.slice(4, 6)}+08:00`;
  const parsed = Date.parse(stamp);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

/** 开盘/最高/最低；缺一档就不写。 */
function dayPrices(
  fields: readonly string[],
  openAt: number,
  highAt: number,
  lowAt: number,
): Pick<StreamTicker, 'open' | 'high' | 'low'> {
  const open = positiveOf(fields[openAt]);
  const high = positiveOf(fields[highAt]);
  const low = positiveOf(fields[lowAt]);
  return {
    ...(open === undefined ? {} : { open }),
    ...(high === undefined ? {} : { high }),
    ...(low === undefined ? {} : { low }),
  };
}

/** 内盘商品：价格 8、昨收 10、开 2、高 3、低 4、时间 1、日期 17。 */
function innerCommodityTicker(fields: readonly string[]): unknown | undefined {
  const last = positiveOf(fields[8]);
  const prevClose = positiveOf(fields[10]);
  if (last === undefined || prevClose === undefined) return undefined;
  return {
    last,
    ...dayPrices(fields, 2, 3, 4),
    prevClose,
    changePct: ((last - prevClose) / prevClose) * 100,
    timestamp: timeOf(fields[17], fields[1]),
  };
}

/** 中金所股指：价格 3、昨收 14、开 0、高 1、低 2、日期 36、时间 37。 */
function innerIndexTicker(fields: readonly string[]): unknown | undefined {
  const last = positiveOf(fields[3]);
  const prevClose = positiveOf(fields[14]);
  if (last === undefined || prevClose === undefined) return undefined;
  return {
    last,
    ...dayPrices(fields, 0, 1, 2),
    prevClose,
    changePct: ((last - prevClose) / prevClose) * 100,
    timestamp: timeOf(fields[36], fields[37]),
  };
}

/** 外盘：价格 0、昨收 7、日期 12、时间 6；开高低列序不可靠，不给。 */
function globalTicker(fields: readonly string[]): unknown | undefined {
  const last = positiveOf(fields[0]);
  const prevClose = positiveOf(fields[7]);
  if (last === undefined || prevClose === undefined) return undefined;
  // 外盘给的是交易所本地时间且没有时区；用收到时刻，避免按 +08:00 误判新鲜度。
  return {
    last,
    prevClose,
    changePct: ((last - prevClose) / prevClose) * 100,
    timestamp: Date.now(),
  };
}

function tickerOf(service: 'inner' | 'global', fields: readonly string[]): unknown | undefined {
  if (service === 'global') return globalTicker(fields);
  // 中金所 nf_ 的字段 0 是数字；商品 nf_ 的字段 0 是中文名。
  return numberOf(fields[0]) === undefined ? innerCommodityTicker(fields) : innerIndexTicker(fields);
}

/**
 * 造新浪期货的行情切面。
 * @param options - WS origin 与诊断出口。
 * @returns `stream` 切面（只有 ticker）。
 */
export function createSinaStream(options: {
  readonly wsUrl?: string;
} = {}): {
  readonly caps: {
    readonly channels: readonly ['ticker'];
    readonly unwatch: true;
    readonly push: true;
    readonly connKey: (spec: StreamSpec) => string;
  };
  connect(init: ConnectionInit): Promise<ConnectionDriver>;
} {
  const base = options.wsUrl ?? WS_BASE;

  return {
    caps: {
      channels: ['ticker'] as const,
      unwatch: true as const,
      push: true as const,
      connKey: (spec) => `${VENUE}#${spec.channel}#${spec.series.symbol}`,
    },
    async connect(init) {
      if (init.openSocket === undefined) throw new Error('sina: 宿主没有提供 WebSocket 端口');
      const first = init.specs[0];
      if (first === undefined) throw new Error('sina: 这条连接没有可用的 spec');
      const identity = sinaFuturesHistoryOf(first.series.symbol);
      if (identity === undefined) {
        throw Object.assign(new Error(`sina: 不认识期货标的 ${first.series.symbol}`), { code: 'not-covered' });
      }
      const code = `${identity.service === 'inner' ? 'nf' : 'hf'}_${identity.symbol}`;
      const socket = await init.openSocket(`${base}${encodeURIComponent(code)}`, { headers: SINA_WS_HEADERS });
      const queue: StreamFrame[] = [];
      let wake: (() => void) | undefined;
      let ended = false;
      let opened = false;
      let rejectReady: ((error: unknown) => void) | undefined;
      const notify = (): void => { wake?.(); wake = undefined; };
      const enqueue = (frame: StreamFrame): void => {
        if (ended) return;
        if (queue.length >= MAX_QUEUED_FRAMES) queue.shift();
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
        if (!opened) rejectReady?.(new Error('sina: 连接在 ready 之前关闭'));
        notify();
      });
      socket.onMessage((text) => {
        const equals = text.indexOf('=');
        if (equals <= 0) return;
        const name = text.slice(0, equals).trim();
        if (name !== code) return;
        const fields = text.slice(equals + 1).split(',');
        const payload = tickerOf(identity.service, fields);
        if (payload !== undefined) enqueue({ kind: 'frame', key: first.key, payload });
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
          try { socket.close(); } catch { /* 已关闭 */ }
          notify();
        },
      };
    },
  };
}
