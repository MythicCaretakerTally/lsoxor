// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 深交所日线的轮询推送：`bars` 通道。
 *
 * 上游是「一天一版」的日线文件，周/月由同一条 history 切面聚合，没有推送可接。
 * 读最后一根、内容变了才发帧；连续一圈没变化就按休市降频 —— 交易所假日表只到
 * 2023，按数据是否还在动来判断比按日历更可靠。
 *
 * @module dsh-invest-provider-szse/host/stream
 */

import type {
  Bar,
  ConnectionDriver,
  ConnectionInit,
  HistoryFacet,
  StreamFacet,
  StreamFrame,
  StreamSpec,
} from 'dsh-invest';
import { szseHistoryFacet } from './facets.ts';

/** 交易时段内多久读一枪。上游一天只更一次，10 分钟已经富余。 */
const ACTIVE_INTERVAL_MS = 10 * 60_000;
/** 连续这么久没有变化就按休市处理。 */
const IDLE_AFTER_MS = 30 * 60_000;
/** 休市后的读间隔。 */
const IDLE_INTERVAL_MS = 30 * 60_000;
/** 一枪读最后几根：最后一根在形成，前一根等它定稿。 */
const TAIL = 2;

/** 契约 `Bar` → 图表订阅的 `FeedBar` 形态（`time` 而不是 `eventTime`）。 */
function frameBarOf(bar: Bar): Record<string, number> {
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

/** 构造参数。 */
export interface SzseStreamOptions {
  /** 测试注入；缺省用 `szseHistoryFacet()`。 */
  readonly history?: HistoryFacet;
  /** 测试注入的间隔。 */
  readonly activeIntervalMs?: number;
  readonly idleIntervalMs?: number;
  readonly idleAfterMs?: number;
  readonly warn?: (message: string) => void;
}

/**
 * 造深交所的 K 线推送切面。
 * @param options - 读取面与节奏。
 * @returns `stream` 切面。
 */
export function createSzseStream(options: SzseStreamOptions = {}): StreamFacet {
  const history = options.history ?? szseHistoryFacet();
  const activeInterval = options.activeIntervalMs ?? ACTIVE_INTERVAL_MS;
  const idleInterval = options.idleIntervalMs ?? IDLE_INTERVAL_MS;
  const idleAfter = options.idleAfterMs ?? IDLE_AFTER_MS;
  const warn = options.warn ?? (() => {});

  return {
    caps: {
      channels: ['bars'],
      timeframes: history.caps.timeframes,
      unwatch: true,
      connKey: (spec) => `szse#bars#${spec.series.symbol}#${spec.series.timeframe}`,
    },

    async connect(init: ConnectionInit) {
      const first = init.specs[0];
      if (first === undefined) throw Object.assign(new Error('szse: 这条连接没有可用的 spec'), { code: 'bad-args' });
      const active = new Map<string, StreamSpec>();
      for (const spec of init.specs) {
        if (spec.channel === 'bars') active.set(spec.key, spec);
      }
      if (active.size === 0) throw Object.assign(new Error('szse: 没有 bars spec'), { code: 'bad-args' });

      const queue: StreamFrame[] = [];
      let wake: (() => void) | undefined;
      let ended = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let reading = false;
      /** 已经发出去的 bar 签名（按起始时刻）；值没变就不再发。 */
      const pushed = new Map<number, string>();
      /** 最近一次内容变化的时刻；不变就按休市降频。 */
      let changedAt = Date.now();
      /** 上游明确说没有这条 K 线；第一枪之后要把它折成订阅失败。 */
      let notCovered = false;
      const notify = (): void => { wake?.(); wake = undefined; };

      const interval = (): number => (
        Date.now() - changedAt > idleAfter ? idleInterval : activeInterval
      );

      /** 读一枪；至少发出一条帧时返回 true。 */
      const read = async (): Promise<boolean> => {
        if (ended) return false;
        try {
          const page = await history.fetch({
            series: first.series,
            limit: TAIL,
            to: Date.now(),
          }, init.port);
          if (ended) return false;
          let changed = false;
          for (const bar of page.bars) {
            const payload = frameBarOf(bar);
            const signature = JSON.stringify(payload);
            if (pushed.get(bar.eventTime) === signature) continue;
            pushed.set(bar.eventTime, signature);
            for (const key of active.keys()) {
              queue.push({ kind: 'frame', key, payload });
              changed = true;
            }
          }
          if (!changed) return false;
          changedAt = Date.now();
          if (pushed.size > 8) {
            const keep = [...pushed.keys()].sort((a, b) => b - a).slice(0, 4);
            for (const at of [...pushed.keys()]) if (!keep.includes(at)) pushed.delete(at);
          }
          notify();
          return true;
        } catch (error) {
          if (ended) return false;
          const code = (error as { code?: unknown } | null)?.code;
          notCovered = code === 'not-covered' || history.classifyError?.(error) === 'not-covered';
          warn(`szse bars 读取失败:${error instanceof Error ? error.message : String(error)}`);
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
        }, interval());
        (timer as { unref?: () => void }).unref?.();
      };

      const kick = (): void => {
        if (ended || reading) return;
        reading = true;
        void read().finally(() => {
          reading = false;
          schedule();
        });
      };

      // 第一枪失败要能落到订阅结果上（not-covered 让图表回退它自己的轮询）。
      await read();
      if (notCovered) {
        throw Object.assign(new Error(`szse: ${first.series.symbol} 没有可推送的 K 线`), { code: 'not-covered' });
      }
      schedule();

      const driver: ConnectionDriver = {
        ready: Promise.resolve(),
        subscribe(spec) {
          if (spec.channel !== 'bars' || active.has(spec.key)) return;
          active.set(spec.key, spec);
          kick();
        },
        unsubscribe(spec) {
          if (!active.delete(spec.key)) return;
          if (active.size === 0 && timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
          }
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
