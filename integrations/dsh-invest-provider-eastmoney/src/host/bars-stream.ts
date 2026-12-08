// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 东财 K 线的轮询推送：`bars` 通道。
 *
 * 上游没有 K 线推送，只能按周期节奏读「最后两根」：最后一根在形成、前一根等
 * 它定稿。内容变了的那些才发帧；一圈没变就按休市降频。
 *
 * @module dsh-invest-provider-eastmoney/host/bars-stream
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
import { eastmoneyHistoryFacet } from './facets.ts';

/**
 * 每个周期多久读一枪。
 *
 * 分钟线在形成中会变，按周期放大间隔；日/周/月只在收盘后定稿，60s–120s 足够。
 */
const BAR_INTERVALS: Readonly<Record<string, number>> = Object.freeze({
  '1m': 5_000,
  '5m': 10_000,
  '15m': 20_000,
  '30m': 30_000,
  '1h': 30_000,
  '1d': 60_000,
  '1w': 120_000,
  '1M': 120_000,
});
/** 连续这么久没有变化就按休市处理。 */
const IDLE_AFTER_MS = 5 * 60_000;
/** 休市后的读间隔。 */
const IDLE_INTERVAL_MS = 5 * 60_000;
/** 一枪读最后几根。 */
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
export interface EastmoneyBarsOptions {
  /** 这个切面属于哪个 venue（东财按 venue 拆了历史切面）。 */
  readonly venue?: string;
  /** 测试注入；缺省按 `venue` 造一份 `eastmoneyHistoryFacet`。 */
  readonly history?: HistoryFacet;
  /** 测试注入的节奏。 */
  readonly intervals?: Readonly<Record<string, number>>;
  readonly idleIntervalMs?: number;
  readonly warn?: (message: string) => void;
}

/**
 * 造东财的 K 线推送切面。
 * @param options - 读取面与节奏。
 * @returns `stream` 切面（只有 `bars` 通道）。
 */
export function createEastmoneyBarsStream(options: EastmoneyBarsOptions = {}): StreamFacet {
  const history = options.history ?? eastmoneyHistoryFacet(options.venue ?? 'eastmoney.sh.stock');
  const intervals = options.intervals ?? BAR_INTERVALS;
  const idleInterval = options.idleIntervalMs ?? IDLE_INTERVAL_MS;
  const warn = options.warn ?? (() => {});

  return {
    caps: {
      channels: ['bars'],
      timeframes: history.caps.timeframes,
      unwatch: true,
      // 一条逻辑连接只装一个标的、一个周期；Hub 的 connKey 因此按它们分开。
      connKey: (spec) => `${spec.series.venue}#bars#${spec.series.symbol}#${spec.series.timeframe}`,
    },

    async connect(init: ConnectionInit) {
      const first = init.specs[0];
      if (first === undefined) throw Object.assign(new Error('eastmoney: 这条连接没有可用的 spec'), { code: 'bad-args' });
      const active = new Map<string, StreamSpec>();
      for (const spec of init.specs) {
        if (spec.channel === 'bars') active.set(spec.key, spec);
      }
      if (active.size === 0) throw Object.assign(new Error('eastmoney: 没有 bars spec'), { code: 'bad-args' });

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

      const interval = (): number => {
        if (Date.now() - changedAt > IDLE_AFTER_MS) return idleInterval;
        return intervals[first.series.timeframe] ?? 60_000;
      };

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
          // 游标只留最近几根：下一次读到的仍会是尾部。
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
          warn(`eastmoney bars 读取失败:${error instanceof Error ? error.message : String(error)}`);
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
        throw Object.assign(new Error(`eastmoney: ${first.series.symbol} ${first.series.timeframe} 没有可推送的 K 线`), { code: 'not-covered' });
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
