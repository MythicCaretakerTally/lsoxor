// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 腾讯 A 股的行情轮询切面：`ticker`、`orderbook`、`trades` 各自一条按标的的连接。
 *
 * 三个通道分开连接：盘口的读取要拿名称/五档（失败会回退），ticker 只读报价，
 * 逐笔只读成交明细；一条出问题时不该连累另一条。上游没有推送，都按 HTTP 轮询：
 * ticker 5s、盘口与逐笔 3s，行情时间不再前进（休市/停牌）时降到 60s。
 * 连接/宽限/重连仍归 Hub。
 *
 * 逐笔的翻页与「最新一屏」在 `ticks.ts` 里；这里只管把新成交变成帧。
 *
 * @module dsh-invest-provider-tencent-finance/host/orderbook-stream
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
  StreamTrade,
} from 'dsh-invest';
import { symbolOf, tencentQuoteReader, type TencentQuoteReader } from './detail.ts';
import {
  afterTick,
  tencentTickReader,
  tickKey,
  tickTimeOf,
  type TencentTick,
  type TencentTickBatch,
  type TencentTickReader,
} from './ticks.ts';

const ORDERBOOK_INTERVAL_MS = 3_000;
const TICKER_INTERVAL_MS = 5_000;
/** 逐笔是约 3 秒一笔的分笔，轮询跟上游粒度对齐。 */
const TRADES_INTERVAL_MS = 3_000;
/** 休市/停牌时行情时间不再前进，60s 一枪足够；行情一动就回到正常间隔。 */
const IDLE_INTERVAL_MS = 60_000;
/** 报价/成交时间落后这么久就按「没在动」处理。 */
const IDLE_AFTER_MS = 5 * 60_000;
/**
 * 冷启动回填多少笔。
 *
 * 客户端只留 60 笔，而 `trades` 的 journal 窗口是 64 帧 —— 整日几千笔一次性灌进去
 * 只会溢出重来，所以只发最新一屏。
 */
const TRADE_TAIL = 60;
/** 增量的上一笔在新一批里找不到时，最多往前翻几批（每批 100 笔）。 */
const TRADE_BACKFILL_PAGES = 5;

/** 本切面轮询的通道。 */
type PolledChannel = 'ticker' | 'orderbook' | 'trades';

export interface TencentOrderBookOptions {
  readonly intervalMs?: number;
  /** 只有 `ticker` 在订时的间隔；缺省 5s。 */
  readonly tickerIntervalMs?: number;
  readonly warn?: (message: string) => void;
  /** 测试注入；缺省用 tencentQuoteReader。 */
  readonly provider?: TencentQuoteReader;
  /** 测试注入；缺省用 tencentTickReader。 */
  readonly ticks?: TencentTickReader;
}

function channelOf(spec: StreamSpec): PolledChannel | undefined {
  return spec.channel === 'ticker' || spec.channel === 'orderbook' || spec.channel === 'trades'
    ? spec.channel
    : undefined;
}

function portOf(init: ConnectionInit, warn: (message: string) => void): DetailPorts {
  return {
    fetchJson: init.port.fetchJson as DetailPorts['fetchJson'],
    now: Date.now,
    warn,
  };
}

/**
 * 造腾讯的行情切面（`ticker` + `orderbook` + `trades`，各一条独立连接）。
 * @param options - 轮询间隔与诊断出口。
 * @returns `stream` 切面。
 */
export function createTencentOrderBookStream(options: TencentOrderBookOptions = {}): StreamFacet {
  const orderbookInterval = options.intervalMs ?? ORDERBOOK_INTERVAL_MS;
  const tickerInterval = options.tickerIntervalMs ?? TICKER_INTERVAL_MS;
  const warn = options.warn ?? (() => {});
  const provider = options.provider ?? tencentQuoteReader();
  const ticks = options.ticks ?? tencentTickReader;

  return {
    caps: {
      channels: ['ticker', 'orderbook', 'trades'],
      unwatch: true,
      // 一条逻辑连接只装一个标的的一个通道；Hub 的 connKey 因此按两者分开。
      connKey: (spec) => `tencent#${spec.channel}#${spec.series.symbol}`,
    },

    async connect(init) {
      const first = init.specs[0];
      if (first === undefined) throw Object.assign(new Error('tencent: 这条连接没有可用的 spec'), { code: 'bad-args' });
      const active = new Map<string, PolledChannel>();
      for (const spec of init.specs) {
        const channel = channelOf(spec);
        if (channel !== undefined) active.set(spec.key, channel);
      }
      if (active.size === 0) throw Object.assign(new Error('tencent: 没有 ticker/orderbook/trades spec'), { code: 'bad-args' });
      if (!provider.accepts({ venue: first.series.venue, ticker: first.series.symbol })) {
        throw Object.assign(new Error(`tencent: 不提供 ${first.series.symbol} 的报价`), { code: 'not-covered' });
      }
      const ports = portOf(init, warn);
      const queue: StreamFrame[] = [];
      let wake: (() => void) | undefined;
      let ended = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      /** 一枪在读；新通道订阅撞上在飞的读取时不再另发一枪。 */
      let reading = false;
      /** 盘口快照说休市。 */
      let marketClosed = false;
      /** 最近一条报价的上游时间；行情不动时用它降频。 */
      let quoteAt: number | undefined;
      /**
       * 逐笔的交易日：上游只给 `HH:MM:SS`，日期必须取自报价快照。
       * 开盘前上游可能还挂着上一交易日的明细，用本地时钟会让整屏成交标错日。
       */
      let tickDay: string | undefined;
      /** 已发出的最后一笔的内容键；跨批对齐用它，不用序号（序号随明细副本差几笔）。 */
      let lastKey: string | undefined;
      /**
       * 已发出的最新一笔的 `HH:MM:SS`。
       *
       * 认「换日」不能看序号：新一天从 0 重来，很可能比昨天的游标还小、也可能正好撞上，
       * 两种都不保险。时刻反而干净 —— 新一天最早的一笔（09:25）一定早于昨天收盘那笔。
       */
      let lastClock: string | undefined;
      /** 最近一次**收到新成交**的时刻；成交停了（休市/停牌）就降频。 */
      let lastTickAt: number | undefined;
      /**
       * 逐笔通道可用。
       *
       * 「当日还没有成交」不是「这个源不支持」：开盘前连上一整天都没有明细，
       * 把它报成 `not-covered` 会让界面把逐笔列永久隐藏（客户端只认一次）。
       */
      let tradesUsable = true;
      const notify = (): void => { wake?.(); wake = undefined; };
      const hasChannel = (channel: PolledChannel): boolean => [...active.values()].includes(channel);
      const hasOrderBook = (): boolean => hasChannel('orderbook');
      const idle = (): boolean => {
        if (hasOrderBook()) return marketClosed;
        if (hasChannel('trades')) return lastTickAt !== undefined && Date.now() - lastTickAt > IDLE_AFTER_MS;
        return quoteAt !== undefined && Date.now() - quoteAt > IDLE_AFTER_MS;
      };
      const intervalOf = (): number => {
        if (idle()) return IDLE_INTERVAL_MS;
        if (hasOrderBook()) return orderbookInterval;
        return hasChannel('trades') ? TRADES_INTERVAL_MS : tickerInterval;
      };

      const emitEach = (channel: PolledChannel, payloads: readonly unknown[]): number => {
        let queued = 0;
        for (const payload of payloads) {
          for (const [key, one] of active) {
            if (one !== channel) continue;
            queue.push({ kind: 'frame', key, payload });
            queued += 1;
          }
        }
        return queued;
      };

      const emit = (channel: PolledChannel, payload: unknown): number => emitEach(channel, [payload]);

      /**
       * 读逐笔：上游只能从最新一屏往前翻，所以增量按**内容**对齐 ——
       * 在新的一批里找到上一笔，它之后的才是新的；找不到就往前翻几批把它找回来。
       * @returns 这一枪是否给了帧。
       */
      const readTrades = async (): Promise<boolean> => {
        const symbol = symbolOf(first.series.symbol);
        if (symbol === undefined) {
          tradesUsable = false;
          ended = true;
          queue.push({ kind: 'status', state: 'retrying' });
          notify();
          return false;
        }

        let latest: TencentTickBatch | undefined;
        try {
          latest = await ticks.readLatest(ports, symbol);
        } catch {
          if (ended) return false;
          queue.push({ kind: 'status', state: 'retrying' });
          notify();
          return false;
        }
        if (ended) return false;
        if (latest === undefined || latest.ticks.length === 0) return false;

        const day = latest.day;
        let fresh: readonly TencentTick[] | undefined;
        if (tickDay !== day || lastKey === undefined) {
          // 首次或换日：只发最新一屏，客户端也只留 60 笔。
          tickDay = day;
          fresh = latest.ticks.slice(-TRADE_TAIL);
        } else {
          fresh = afterTick(latest.ticks, lastKey);
        }

        if (fresh === undefined) {
          // 两批之间超过 100 笔成交，或上游换了一份明细：往前翻，直到把上一笔找回来。
          const anchor = lastKey;
          let merged = latest.ticks;
          let cursor = (merged[0]?.seq ?? 0) - 1;
          for (let page = 0; page < TRADE_BACKFILL_PAGES && cursor >= 0; page += 1) {
            let older: TencentTickBatch | undefined;
            try {
              older = await ticks.readBefore(ports, symbol, cursor);
            } catch {
              break;
            }
            const first = older?.ticks[0];
            if (older === undefined || first === undefined || older.day !== day) break;
            merged = [...older.ticks, ...merged];
            fresh = anchor === undefined ? undefined : afterTick(merged, anchor);
            if (fresh !== undefined) break;
            if (first.seq >= cursor) break;
            cursor = first.seq - 1;
          }
          if (fresh === undefined) {
            // 界面仍可显示最新一批。先通知订阅方重置，避免模拟盘跨缺口沿用原排位。
            queue.push({ kind: 'status', state: 'retrying' }, { kind: 'status', state: 'live' });
            notify();
            fresh = latest.ticks.filter((tick) => lastClock === undefined || tick.clock > lastClock);
            warn(`腾讯逐笔 ${symbol} 在 ${lastClock ?? '?'} 之后接不上，可能缺笔`);
          }
        }

        const payloads: StreamTrade[] = [];
        // 首屏在上面截断，稳态增量必须完整发给模拟撮合。
        for (const tick of fresh) {
          payloads.push({
            id: `${tick.clock}-${tick.seq}`,
            price: tick.price,
            // 逐笔的量是手（科创板在这一路也是手，与 K 线不同），`amount` 要股。
            amount: tick.volume * 100,
            ...(tick.side === undefined ? {} : { side: tick.side }),
            timestamp: tickTimeOf(day, tick.clock),
          });
        }
        if (payloads.length === 0) return false;
        const last = fresh[fresh.length - 1];
        if (last !== undefined) {
          lastKey = tickKey(last);
          lastClock = last.clock;
          lastTickAt = Date.now();
        }
        if (emitEach('trades', payloads) === 0) return false;
        notify();
        return true;
      };

      /** 读一个通道；至少给一条帧时返回 true。 */
      const readChannel = async (channel: PolledChannel): Promise<boolean> => {
        if (ended) return false;
        const query = { venue: first.series.venue, ticker: first.series.symbol, locale: 'zh' } as const;
        try {
          if (channel === 'trades') return await readTrades();
          if (channel === 'orderbook') {
            const result = await provider.depth(query, ports);
            if (ended) return false;
            if (result.ok) {
              marketClosed = result.data.marketClosed === true;
              if (emit('orderbook', result.data) > 0) {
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
          }

          const result = await provider.ticker(query, ports);
          if (ended) return false;
          if (result.ok) {
            quoteAt = result.data.timestamp;
            if (emit('ticker', result.data) > 0) {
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
          warn(`tencent ${channel} 读取失败:${error instanceof Error ? error.message : String(error)}`);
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

      /** 立刻读一枪再排下一枪；新通道订阅时用它，别让用户等一个轮询周期。 */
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
        throw Object.assign(new Error('tencent: 第一条 spec 不是 ticker/orderbook/trades'), { code: 'bad-args' });
      }
      const firstRead = await readChannel(firstChannel);
      // 逐笔空屏是正常状态（还没成交、开盘前），只有上游明确拒绝才算不覆盖。
      if (!firstRead && !(firstChannel === 'trades' && tradesUsable)) {
        const error = new Error(`tencent: ${first.series.symbol} 报价不可用`);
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
