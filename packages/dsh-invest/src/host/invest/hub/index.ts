// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Hub 的门面：把 venue 的 `stream` 切面接到 topic 账本与 slot 表上。
 *
 * 调用方（HTTP/WS/Remote，后续计划）只面对 `subscribe(venue, spec, sink)`；
 * 连接复用、宽限、帧泵都在这里组合，provider 只提供 `connect()` 驱动。
 *
 * @module dsh-invest/host/invest/hub
 */

import { FeedError } from '../../feed/index.ts';
import { marketKey } from '../../../shared/invest/identity.ts';
import type { EgressPort, StreamFacet } from '../../../shared/invest/manifest.ts';
import { isPrivateStreamChannel, streamTopicKey } from '../../../shared/invest/stream.ts';
import type { ConnectionSocket, StreamRequest, StreamSpec } from '../../../shared/invest/stream.ts';
import { createBroadcastPool, type BroadcastPool, type TopicSink, type TopicSpec, type TopicStats } from './topics.ts';
import { createSlotTable, type SlotStats } from './slots.ts';
import { pumpDriver } from './pump.ts';

/** 构造参数。 */
export interface InvestHubOptions {
  /** 按 venue 取 stream 切面；没有切面返回 undefined。 */
  streamOf(venue: string): StreamFacet | undefined;
  port: EgressPort;
  /**
   * 按工作区取带 HTTP 的出站端口；轮询型 stream 切面（`init.port.fetchJson`）
   * 需要它。缺席时退回 `port`（装配侧可以只给 WebSocket）。
   */
  portFor?: (workspace?: string) => Promise<EgressPort> | EgressPort;
  schedule(fn: () => void, ms: number): () => void;
  readonly graceMs?: number;
  /** `driver.ready` 的上限；缺省 10 秒。 */
  readonly readyTimeoutMs?: number;
  /**
   * 最后一个订阅者离开后，topic 与它的 `last` 还保留多久；缺省 30 秒。
   *
   * 保留是为了让「断线重连/翻页回来」的迟到者还能拿到最后一帧；但没人再要的 topic
   * 不该永久占着内存（key 里含标的与区间，长时间开着的页面会攒出很多个）。0 = 永不清理。
   */
  readonly lastTtlMs?: number;
  /** 核心的 WebSocket 工厂；缺席时 provider 的 connect 只能回 not-covered。 */
  readonly openSocket?: (url: string, opts?: { readonly workspace?: string }) => Promise<ConnectionSocket> | ConnectionSocket;
  /** 按工作区解析代理 URL；给不走 `openSocket` 的驱动（CCXT Pro）用。 */
  readonly proxyFor?: (workspace?: string) => Promise<string | undefined> | string | undefined;
}

/** 一个订阅句柄。 */
export interface HubSubscription {
  /** Hub 分配的 topic 键（== `streamTopicKey(request)`）。 */
  readonly key: string;
  stop(): void;
}

/** Hub 面。 */
export interface InvestHub {
  subscribe(
    venue: string,
    request: StreamRequest,
    sink: TopicSink<unknown>,
    topic?: Partial<Pick<TopicSpec, 'delivery' | 'maxQueue' | 'overflow' | 'coalesceMs'>>,
  ): Promise<HubSubscription>;
  stats(): {
    readonly topics: readonly TopicStats[];
    readonly slots: readonly SlotStats[];
    /** 逻辑订阅（还有 sink 的 slot）与物理连接数分开报。 */
    readonly upstreams: number;
    readonly retrying: number;
    readonly reconnects: number;
    readonly coalesced: number;
    readonly dropped: number;
  };
  /** venue 卸载：关它的 slot、停帧泵，并把状态告诉它的订阅者。 */
  releaseVenue(venue: string): Promise<void>;
  dispose(): Promise<void>;
}

/**
 * 造一个 Hub。
 * @param options - 切面解析、出站端口、定时器与宽限。
 * @returns Hub 面。
 */
export function createInvestHub(options: InvestHubOptions): InvestHub {
  const pool: BroadcastPool = createBroadcastPool({
    schedule: options.schedule,
    lastTtlMs: options.lastTtlMs ?? 30_000,
  });
  let disposed = false;
  /** slotKey → 退避状态；一条物理连接只允许一条待重连链。 */
  const retries = new Map<string, { cancel?: () => void; attempt: number }>();
  let reconnects = 0;
  /** `venue\0connKey` → facet；slot 的 connect 只拿到 init，需要从这里反查。 */
  const facets = new Map<string, StreamFacet>();
  const facetKeyOf = (venue: string, connKey: string): string => `${venue}\u0000${connKey}`;

  const slots = createSlotTable({
    port: options.port,
    ...(options.portFor === undefined ? {} : { portFor: options.portFor }),
    schedule: options.schedule,
    ...(options.graceMs === undefined ? {} : { graceMs: options.graceMs }),
    ...(options.readyTimeoutMs === undefined ? {} : { readyTimeoutMs: options.readyTimeoutMs }),
    ...(options.openSocket === undefined ? {} : { openSocket: options.openSocket }),
    ...(options.proxyFor === undefined ? {} : { proxyFor: options.proxyFor }),
    connect: async (init) => {
      const facet = facets.get(facetKeyOf(init.venue ?? '', init.connKey));
      if (facet === undefined) {
        throw new FeedError('not-covered', `没有为 connKey '${init.connKey}' 注册 stream 切面`);
      }
      return facet.connect(init);
    },
    onDriver: (slotKey, driver) => {
      // 帧泵结束时进入该 slot 的退避链；不在这里直接重连，保证一条连接一条链。
      void pumpDriver(driver, pool, () => new Set(slots.topicKeys(slotKey)))
        .then(() => retryLater(slotKey))
        .catch(() => retryLater(slotKey));
    },
  });

  /** 帧泵结束后的退避；同一 slotKey 已有待执行的链就直接返回。 */
  const retryLater = (slotKey: string): void => {
    if (disposed || slots.refs(slotKey) <= 0) {
      // 放弃重连：没有人再要这条连接，retrying 不能永远留在账上。
      retries.delete(slotKey);
      return;
    }
    pool.status('retrying', new Set(slots.topicKeys(slotKey)));
    const state = retries.get(slotKey) ?? { attempt: 0 };
    if (state.cancel !== undefined) return;
    const delay = Math.min(30_000, 1_000 * 2 ** state.attempt);
    state.cancel = options.schedule(() => {
      state.cancel = undefined;
      if (disposed || slots.refs(slotKey) <= 0) {
        retries.delete(slotKey);
        return;
      }
      void slots.reconnect(slotKey).then((driver) => {
        // 成功或「slot 已经不在了」都意味着这条退避链结束。
        retries.delete(slotKey);
        if (driver === undefined) return;
        reconnects += 1;
        state.attempt = 0;
        pool.status('live', new Set(slots.topicKeys(slotKey)));
      }).catch(() => {
        state.attempt += 1;
        if (disposed || slots.refs(slotKey) <= 0) {
          retries.delete(slotKey);
          return;
        }
        retryLater(slotKey);
      });
    }, delay);
    retries.set(slotKey, state);
  };

  /** venue 卸载时清掉它的全部待重连链；定时器也要取消。 */
  const dropRetriesFor = (venue: string): void => {
    for (const [slotKey, state] of [...retries]) {
      // slotKey = `<workspace>\0<venue>\0<connKey>`。
      if (slotKey.split('\u0000')[1] !== venue) continue;
      state.cancel?.();
      retries.delete(slotKey);
    }
  };

  return {
    async subscribe(venue, request, sink, topic = {}) {
      const facet = options.streamOf(venue);
      if (facet === undefined) {
        throw new FeedError('not-covered', `venue ${venue} 没有 stream 切面`);
      }
      /*
       * 市场轴已经是 `series.family/contract` 的结构字段；ticker 只放源侧写法。
       * 不再从 ticker 前缀反推市场（那是订阅方已经知道的声明）。
       */
      const normalized: StreamRequest = request;
      /*
       * 周期只属于 bars。盘口/成交的订阅帧仍带 timeframe（协议形状统一），但它
       * 不该进 topic 键：同一标的在 1m 与 5m 图表上打开盘口必须命中同一个 topic
       * 与同一条上游，而不是各建一份轮询/连接。非 bars 统一折成 `1`。
       */
      const topicRequest: StreamRequest = normalized.channel === 'bars'
        ? normalized
        : { ...normalized, series: { ...normalized.series, timeframe: '1m' } };
      const key = streamTopicKey(topicRequest);
      const spec: StreamSpec = { ...topicRequest, key };
      /*
       * 能力是注册期数据（I-03）：订阅前先按 caps 判一次。少了这一步，一个只声明
       * `bars` 的源也能收到 `orderbook` 订阅，错误会推迟到「上游不认这条订阅」才出现，
       * 而且降级变成了失败驱动而不是能力驱动。
       */
      if (!facet.caps.channels.includes(spec.channel)) {
        throw new FeedError('not-covered', `venue ${venue} 没有 ${spec.channel} 通道`);
      }
      if (isPrivateStreamChannel(spec.channel) && (spec.credentialRef ?? '').trim() === '') {
        throw new FeedError('bad-args', `${spec.channel} 是私有流，credentialRef 不能为空`);
      }
      let market: string;
      try {
        market = marketKey(spec.series.family, spec.series.contract);
      } catch (error) {
        /*
         * `marketKey` 对缺 expiry/strike/right 的合约抛原始 TypeError。那是**订阅
         * 参数**的问题，不是上游坏了：折成 bad-args，浏览器才拿得到稳定错误码
         * （mux 的 codeOf 只认 FeedError）。
         */
        throw new FeedError('bad-args', error instanceof Error ? error.message : String(error));
      }
      if (facet.caps.markets !== undefined && !facet.caps.markets.includes(market)) {
        throw new FeedError('not-covered', `venue ${venue} 的 stream 不覆盖市场 ${market}`);
      }
      const channelMarkets = facet.caps.channelMarkets?.[spec.channel];
      if (channelMarkets !== undefined && !channelMarkets.includes(market)) {
        throw new FeedError('not-covered', `venue ${venue} 的 ${spec.channel} 不覆盖市场 ${market}`);
      }
      if (spec.channel === 'bars' && facet.caps.timeframes !== undefined && !facet.caps.timeframes.includes(spec.series.timeframe)) {
        throw new FeedError('not-covered', `venue ${venue} 的 stream 不覆盖周期 ${spec.series.timeframe}`);
      }
      const connKey = facet.caps.connKey(spec);
      if (connKey.trim() === '') {
        throw new FeedError('not-covered', `venue ${venue} 没有为 ${spec.channel} 提供 connKey`);
      }
      facets.set(facetKeyOf(venue, connKey), facet);
      // 不同工作区的代理不同、不同 venue 的 connKey 可能同字，物理连接都不能复用。
      const slotKey = `${spec.workspace ?? ''}\u0000${venue}\u0000${connKey}`;
      const slotSub = await slots.subscribe(connKey, [spec], slotKey, venue, facet.caps.unwatch !== false);
      let topicSub: { stop(): void };
      try {
        // 先挂 slot 再挂 topic：两步之间到达的帧会以 `last` 留在账本里，
        // `subscribe` 立刻回放，不会出现「订阅已 ack 却等下一拍」的空窗。
        topicSub = pool.subscribe({ key, delivery: 'latest', ...topic }, sink);
      } catch (error) {
        slotSub.stop();
        throw error;
      }
      let active = true;
      return {
        key,
        stop() {
          if (!active) return;
          active = false;
          topicSub.stop();
          slotSub.stop();
        },
      };
    },

    stats() {
      const topics = pool.stats();
      const list = slots.stats();
      const counters = pool.counters();
      return {
        topics,
        slots: list,
        upstreams: list.filter((slot) => slot.refs > 0).length,
        retrying: retries.size,
        reconnects,
        coalesced: counters.coalesced,
        dropped: counters.dropped,
      };
    },

    async releaseVenue(venue) {
      const keys = await slots.closeVenue(venue);
      // 先摘 topic（发 down、清 sink）再清退避链：顺序反过来会让释放期间新排的
      // 一条重连在「已卸载」之后仍然活着。
      if (keys.length > 0) pool.drop(keys);
      dropRetriesFor(venue);
      const prefix = `${venue}\u0000`;
      for (const key of [...facets.keys()]) {
        if (key.startsWith(prefix)) facets.delete(key);
      }
    },

    dispose() {
      disposed = true;
      pool.dispose();
      for (const state of retries.values()) state.cancel?.();
      retries.clear();
      return slots.closeAll();
    },
  };
}
