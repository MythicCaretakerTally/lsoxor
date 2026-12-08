// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 东财的行情轮询切面：`ticker` 与 `orderbook` 各走一条按标的的连接。
 *
 * 上游只有 HTTP 快照，没有推送。两路**分开 connKey**：东财的盘口只认场内 ETF
 * （个股是 `not-covered`），共用一个连接会让一条盘口订阅把 ticker 一起拖垮。
 *
 * @module dsh-invest-provider-eastmoney/host/orderbook-stream
 */

import type {
  ConnectionDriver,
  ConnectionInit,
  DepthSnapshot,
  DetailPorts,
  StreamFacet,
  StreamFrame,
  StreamSpec,
  StreamTicker,
} from 'dsh-invest';
import { eastmoneyQuoteReader, type EastmoneyQuoteReader } from './detail.ts';
import { pacedFetch } from './pacing.ts';

const INTERVAL_MS = 3_000;
const TICKER_INTERVAL_MS = 5_000;

/** 本切面轮询的通道。 */
type PolledChannel = 'ticker' | 'orderbook';

export interface EastmoneyOrderBookOptions {
  readonly intervalMs?: number;
  /** 只有 `ticker` 在订时的间隔；缺省 5s。 */
  readonly tickerIntervalMs?: number;
  readonly warn?: (message: string) => void;
  /** 测试注入；缺省用 eastmoneyDetailProvider。 */
  readonly provider?: EastmoneyQuoteReader;
}

function channelOf(spec: StreamSpec): PolledChannel | undefined {
  return spec.channel === 'ticker' || spec.channel === 'orderbook' ? spec.channel : undefined;
}

function portOf(init: ConnectionInit, warn: (message: string) => void): DetailPorts {
  return {
    fetchJson: pacedFetch(init.port.fetchJson) as DetailPorts['fetchJson'],
    now: Date.now,
    warn,
  };
}

/**
 * 造东财的行情切面（`ticker` + `orderbook`）。
 * @param options - 轮询间隔与诊断出口。
 * @returns `stream` 切面。
 */
export function createEastmoneyOrderBookStream(options: EastmoneyOrderBookOptions = {}): StreamFacet {
  const intervalMs = options.intervalMs ?? INTERVAL_MS;
  const tickerIntervalMs = options.tickerIntervalMs ?? TICKER_INTERVAL_MS;
  const warn = options.warn ?? (() => {});
  const provider = options.provider ?? eastmoneyQuoteReader();

  return {
    caps: {
      channels: ['ticker', 'orderbook'],
      unwatch: true,
      // 一条逻辑连接只装一个标的的一个通道；Hub 的 connKey 因此按两者分开。
      connKey: (spec) => `${spec.series.venue}#${spec.channel}#${spec.series.symbol}`,
    },

    async connect(init) {
      const first = init.specs[0];
      if (first === undefined) throw Object.assign(new Error('eastmoney: 这条连接没有可用的 spec'), { code: 'bad-args' });
      const active = new Map<string, PolledChannel>();
      for (const spec of init.specs) {
        const channel = channelOf(spec);
        if (channel !== undefined) active.set(spec.key, channel);
      }
      if (active.size === 0) throw Object.assign(new Error('eastmoney: 没有 ticker/orderbook spec'), { code: 'bad-args' });
      if (!provider.accepts({ venue: first.series.venue, ticker: first.series.symbol })) {
        throw Object.assign(new Error(`eastmoney: 不提供 ${first.series.symbol} 的报价`), { code: 'not-covered' });
      }
      const ports = portOf(init, warn);
      const queue: StreamFrame[] = [];
      let wake: (() => void) | undefined;
      let ended = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      /** 一枪在读；新通道订阅撞上在飞的读取时不再另发一枪。 */
      let reading = false;
      const notify = (): void => { wake?.(); wake = undefined; };
      const intervalOf = (): number => ([...active.values()].includes('orderbook') ? intervalMs : tickerIntervalMs);

      /** 读一个通道；至少给一条帧时返回 true。 */
      const readChannel = async (channel: PolledChannel): Promise<boolean> => {
        if (ended) return false;
        const query = { venue: first.series.venue, ticker: first.series.symbol, locale: 'zh' } as const;
        try {
          const result = channel === 'orderbook'
            ? await provider.depth(query, ports)
            : await provider.ticker(query, ports);
          if (ended) return false;
          if (result.ok) {
            const payload: DepthSnapshot | StreamTicker = result.data;
            let queued = 0;
            for (const [key, one] of active) {
              if (one !== channel) continue;
              queue.push({ kind: 'frame', key, payload });
              queued += 1;
            }
            if (queued > 0) {
              notify();
              return true;
            }
          }
          if (!result.ok && (result.code === 'not-covered' || result.code === 'bad-args')) {
            ended = true;
            queue.push({ kind: 'status', state: 'retrying' });
            notify();
            return false;
          }
          queue.push({ kind: 'status', state: 'retrying' });
          notify();
          return false;
        } catch (error) {
          if (ended) return false;
          warn(`eastmoney ${channel} 读取失败:${error instanceof Error ? error.message : String(error)}`);
          queue.push({ kind: 'status', state: 'retrying' });
          notify();
          return false;
        }
      };

      const schedule = (): void => {
        if (ended) return;
        if (timer !== undefined) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = undefined;
          kick();
        }, intervalOf());
        (timer as { unref?: () => void }).unref?.();
      };

      /** 每条在订的通道读一枪；正常只有一条。 */
      const readAll = async (): Promise<void> => {
        for (const channel of new Set(active.values())) await readChannel(channel);
      };

      /** 立刻读一枪再排下一枪；新通道订阅时用它。 */
      const kick = (): void => {
        if (ended || reading) return;
        reading = true;
        void readAll().finally(() => {
          reading = false;
          schedule();
        });
      };

      const firstChannel = active.get(first.key);
      if (firstChannel === undefined) {
        throw Object.assign(new Error('eastmoney: 第一条 spec 不是 ticker/orderbook'), { code: 'bad-args' });
      }
      const firstRead = await readChannel(firstChannel);
      if (!firstRead) {
        const error = new Error(`eastmoney: ${first.series.symbol} 报价不可用`);
        throw Object.assign(error, { code: 'not-covered' });
      }
      schedule();

      const driver: ConnectionDriver = {
        ready: Promise.resolve(),
        subscribe(spec) {
          const channel = channelOf(spec);
          if (channel === undefined || active.has(spec.key)) return;
          active.set(spec.key, channel);
          kick();
        },
        unsubscribe(spec) {
          if (!active.delete(spec.key)) return;
          if (active.size === 0) {
            if (timer !== undefined) clearTimeout(timer);
            timer = undefined;
            return;
          }
          schedule();
        },
        frames: {
          async *[Symbol.asyncIterator]() {
            for (;;) {
              if (queue.length === 0) {
                if (ended) return;
                await new Promise<void>((resolve) => { wake = resolve; });
              }
              const frame = queue.shift();
              if (frame !== undefined) yield frame;
              else if (ended) return;
            }
          },
        },
        async close() {
          ended = true;
          if (timer !== undefined) clearTimeout(timer);
          timer = undefined;
          notify();
        },
      };
      return driver;
    },
  };
}
