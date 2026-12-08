// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 把 Router 的 `open` 接成服务端盯盘用的 `LiveBars`。
 *
 * 浏览器已经走 `/stream`，但盯盘循环还在用旧的 `VENUE_STREAMS`；迁移到 manifest 的
 * provider 在旧表里没有流，于是盯盘静默降级成轮询。这里让盯盘优先用 Router ——
 * 与图表、Agent 走同一条选源/身份/错误码路径，而不是自己再拼一份 `StreamRequest`。
 *
 * @module dsh-invest/host/invest/live
 */

import type { FeedBar } from '../feed/index.ts';
import type { LiveBarEvent, LiveBars, LiveTransport } from '../feed/live.ts';
import { timeframeOfVela } from '../../shared/invest/timeframe.ts';
import type { TopicSink } from './hub/topics.ts';
import type { DataResult, InvestRouter, OpenData } from './router.ts';

/** 构造参数。 */
export interface ManifestLiveOptions {
  /** Router 的订阅面；`open` 负责选源、市场身份与错误码。 */
  readonly open: InvestRouter['open'];
  /*
   * 这里**没有** `hasStream`：要不要走 Hub 由调用方（`liveForRoot` 的
   * `investRuntime.streamOf(venue) !== undefined`）决定，这一层只用 `open`。
   * 曾经声明过它但没有读者，已删除。
   */
  /** 订阅所属工作区；Hub 用它选代理。 */
  readonly workspace?: string;
  /**
   * Hub 明确拒绝时退回的轮询源。
   *
   * `connect` 失败（交易所没有 WS、代理不可用、首帧就报错）不能把 bars 变成
   * 永久空白；这里退到宿主已有的 `createLiveBars` 轮询，消费者只看到 transport
   * 从 websocket 变成 polling。
   */
  readonly fallback?: Pick<LiveBars, 'subscribe'>;
  readonly warn?: (message: string) => void;
}

/**
 * 判断一个帧是不是 Hub 的行情信封。
 *
 * Hub 在 `pump` 里已经把驱动的 `StreamFrame` 剥成 `{ payload, closed? }`（`kind`
 * 属于驱动层，不属于 topic 层）；这里不能再要求 `kind === 'frame'` —— 那会让服务端
 * 盯盘把每一帧都当成坏帧丢掉，而浏览器侧因为直接透传 `payload` 看不出问题。
 */
function frameOf(payload: unknown): { bar?: FeedBar; closed?: boolean } | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const value = payload as { kind?: unknown; payload?: unknown; closed?: unknown };
  if (typeof value.payload !== 'object' || value.payload === null) return undefined;
  return { bar: value.payload as FeedBar, ...(value.closed === true ? { closed: true } : {}) };
}

/**
 * 造一个走 Router 的 `LiveBars`。
 * @param options - Router 订阅面与能力探测。
 * @returns 只处理有流切面的 venue；其余 venue 由调用方回退旧实现。
 */
export function createManifestLive(options: ManifestLiveOptions): LiveBars {
  const { open, warn } = options;
  const subs = new Map<string, { query: { venue: string; ticker: string; timeframe: string; market?: string }; transport: () => LiveTransport; stop: () => void }>();

  return {
    subscribe(query, onBar) {
      // 时段也是订阅身份的一部分：同一标的的 regular 与 extended 是两条不同的流。
      const key = `${query.venue}|${query.market ?? ''}|${query.ticker}|${query.timeframe}|${query.session ?? 'regular'}`;
      let transport: LiveTransport = 'connecting';
      let stopped = false;
      let subscription: OpenData | undefined;
      let fallbackSub: { stop(): void } | undefined;
      const controller = new AbortController();
      const sink: TopicSink<unknown> = {
        push: (payload) => {
          const frame = frameOf(payload);
          if (frame?.bar === undefined) return;
          const event: LiveBarEvent = {
            bar: frame.bar,
            closed: frame.closed === true,
            transport,
          };
          onBar(event);
        },
        status: (state) => {
          // retrying 不是「已连上」：报 websocket 会让盯盘以为自己有推送而不再回退。
          transport = state === 'live' ? 'websocket' : state === 'down' ? 'polling' : 'connecting';
        },
      };
      void open({
        venue: query.venue,
        ticker: query.ticker,
        /*
         * LiveBars 的周期写法来自 feed（Vela 的 `1` / `60` / `D`）。Router 的契约
         * 字段也收 Vela 写法，但这里先折成 N+单位，避免同一条订阅因两种等价写法
         * 被当成两档频率。
         */
        timeframe: timeframeOfVela(query.timeframe) ?? query.timeframe,
        ...(query.market === undefined ? {} : { market: query.market }),
        ...(options.workspace === undefined ? {} : { workspace: options.workspace }),
        ...(query.session === undefined ? {} : { session: query.session }),
      }, sink, controller.signal).then((result: DataResult<OpenData>) => {
        if (stopped) {
          if (result.ok) result.data.stop();
          return;
        }
        if (!result.ok) {
          transport = 'polling';
          warn?.(`${query.venue}/${query.ticker} 的 Hub 流不可用(${result.code}: ${result.message}),改走轮询`);
          // 没有 fallback 时只能保持「空轮询」；生产装配总会给一个。
          fallbackSub = options.fallback?.subscribe(query, onBar);
          return;
        }
        subscription = result.data;
        transport = 'websocket';
      }).catch((error: unknown) => {
        if (stopped) return;
        transport = 'polling';
        fallbackSub = options.fallback?.subscribe(query, onBar);
        warn?.(`${query.venue}/${query.ticker} 的 Hub 流不可用(${String(error)}),改走轮询`);
      });
      const handle = {
        query,
        transport: () => transport,
        stop: () => {
          if (stopped) return;
          stopped = true;
          subs.delete(key);
          // 先取消「还在路上的订阅」，再停已经建好的那条：否则 open 晚到时会留下
          // 一个没人持有的 Hub 订阅。
          controller.abort();
          void subscription?.stop();
          fallbackSub?.stop();
        },
      };
      subs.set(key, { query: { venue: query.venue, ticker: query.ticker, timeframe: query.timeframe, ...(query.market === undefined ? {} : { market: query.market }) }, transport: () => transport, stop: handle.stop });
      return handle;
    },
    transports() {
      return [...subs.values()].map((one) => ({ ...one.query, transport: one.transport() }));
    },
    stopAll() {
      for (const one of [...subs.values()]) one.stop();
    },
  };
}
