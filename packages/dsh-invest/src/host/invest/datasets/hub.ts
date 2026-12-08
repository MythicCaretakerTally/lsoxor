// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * dataset hub：一个 topic 一条上游、N 个 sink，介于流通道（Task 4）与 reader 之间。
 *
 * 这一层只做**扇出策略**，不碰平台出站：缓存、单飞、超时、载荷上限全在 reader 里。
 * 它负责五件通道不能各自做的事：
 *
 * 1. **同 key 只有一条上游。** 同一张卡片被画两次（或两个标签页订阅同一份数据）
 *    时，上游读取必须一次。key 是 `datasetTopicKey(workspace, dataset, params)`。
 * 2. **数据有 5s 地板，control 没有。** 地板一律从 `datasetMinIntervalMs` 取，
 *    这里不再算第二份。首帧立即给：卡片打开时不该先白等 5 秒。
 * 3. **1→0 等宽限再停。** 页面切换/重连会先关后开，立刻停上游等于每翻一次页都
 *    重建连接。宽限期里上游继续跑，回来的 sink 直接复用。
 * 4. **refresh 遵守数据地板。** 用户点刷新是对**上游**的重试，不能因此打穿上游限速：
 *    强制读取至少等到上一次读取之后 provider 的地板（`datasetMinIntervalMs`，≥5s；
 *    1s 去抖只是下界）。只有 push 源无操作 ——
 *    它们的数据本来就是活的，拿一次 stub `read` 覆盖反而会让数据倒退。
 * 5. **冷 topic 先回放落盘快照。** 内存 `last` 只留 30s，进程重启/新浏览器/上游
 *    退避时页面本来没有任何旧值可画。注入 `snapshots` 后，新 topic 的第一个 sink
 *    先拿到上一次成功投递的那一帧（标 `stale`），再由上游首帧覆盖。
 *
 * `control: true` 的 provider 只有 `subscribe` 一条路（布局由它自己的写路径驱动）：
 * 注册时立即 emit 当前快照，之后每次 emit 都放行；不轮询、不读缓存。
 *
 * @module dsh-invest/host/invest/datasets/hub
 */

import { describeError } from '../../../shared/errors.ts';
import {
  canonicalParams,
  datasetTopicKey,
  type DatasetEvent,
  type DatasetProvider,
  type DatasetSubscribeContext,
  type DatasetDelivery,
  type DatasetSubscription,
  type DatasetVia,
} from '../../../shared/invest/dataset.ts';
import type { EgressPort } from '../../../shared/invest/manifest.ts';
import { FeedError } from '../../feed/index.ts';
import {
  createBroadcastPool,
  type BroadcastPool,
  type TopicSink,
  type TopicSpec,
} from '../hub/topics.ts';
import { datasetMinIntervalMs } from './registry.ts';
import type { DatasetReadResult, DatasetReader } from './read.ts';
import type { DatasetSnapshotStore } from './snapshot-store.ts';
import type { SceneReadPort } from '../scenes/port.ts';

/** 1→0 后的宽限；与市场 hub 的 slot 宽限同值。 */
const DEFAULT_GRACE_MS = 5_000;
/** 空 topic 的 `last` 保留时长：迟到者（翻页回来/断线重连）还能拿到最后一帧。 */
const DEFAULT_LAST_TTL_MS = 30_000;
/** 同时存在的 topic 上限。 */
const DEFAULT_MAX_TOPICS = 64;
/** 轮询上游上限（provider 自己 push 的不算轮询）。 */
const DEFAULT_MAX_POLLERS = 32;
/** 用户刷新的去抖窗口。 */
const REFRESH_DEBOUNCE_MS = 1_000;

/**
 * 没有出站端口时的替身。
 *
 * 轮询走 reader（端口在 reader 里），但 provider 的 `subscribe` 需要 `ctx.port`。
 * 装配时应当把建 reader 用的同一个端口传进来；缺席时宁可让订阅式 provider 明确
 * 失败，也不要给它一个能「成功」返回空响应的假端口 —— 那会把配置错误藏起来。
 */
const NO_PORT: EgressPort = {
  async fetchJson(): Promise<never> {
    throw new Error('dataset hub 没有出站端口');
  },
};

/** hub 的构造参数。 */
export interface DatasetHubOptions {
  /** 按 dataset id 取 provider；provider 被撤销后返回 undefined。 */
  providerOf(id: string): DatasetProvider | undefined;
  /**
   * 场景读端口。订阅方声明 `via: 'scene'` 时，整条 source 由场景层供数
   * （选择/回退/记账）；dataset 订阅不查这张表。
   */
  readonly scenes?: SceneReadPort;
  /** 宿主读路径（缓存/单飞/超时/载荷上限都在它里面）。 */
  reader: DatasetReader;
  /**
   * 某个 dataset 的 current 载荷校验器（注册期的 schema 投影）。
   *
   * 在 **publish 之前**调用一次，而不是每个 sink 各验一次：一份上游只该验一份。
   * 场景 id 没有 provider，返回 undefined 即不校验（场景的 validate 在读路径里）。
   */
  readonly validateOf?: (dataset: string) => ((data: unknown) => true | string) | undefined;
  /** 定时器。宽限、地板与 refresh 去抖都只用它，测试才能注入假钟。 */
  schedule(fn: () => void, ms: number): () => void;
  /** `provider.subscribe` 的出站端口；缺省时订阅式 provider 会拿到一个必失败的端口。 */
  readonly port?: EgressPort;
  /**
   * 帧的落盘快照。新 topic 的第一个 sink 会先收到盘上那一帧（标 `stale`），
   * 之后正常读上游；缺省不落盘。
   */
  readonly snapshots?: DatasetSnapshotStore;
  /** 1→0 后多久停上游；缺省 5s，0 = 立即停。 */
  readonly graceMs?: number;
  /** 空 topic 的 `last` 保留多久；缺省 30s，0 = 永不清理（只给测试用）。 */
  readonly lastTtlMs?: number;
  /** 同时存在的 topic 上限；缺省 64。 */
  readonly maxTopics?: number;
  /** 轮询上游上限；缺省 32。 */
  readonly maxPollers?: number;
  /** 诊断出口。**不写 console**：核心的日志面由调用方注入。 */
  readonly warn?: (message: string) => void;
  /** 时钟；测试注入假时间。 */
  readonly now?: () => number;
}

/** `/health` 的 dataset 段。 */
export interface DatasetHubStats {
  /** 当前还有 sink 的 topic 数（宽限期内、没人订阅的 source 不算）。 */
  readonly topics: number;
  /** 挂在 hub 上的 sink 总数。 */
  readonly sinks: number;
  /** 还没停的 source 数，含宽限期里的。 */
  readonly upstreams: number;
  /**
   * hub 记得的 key 数（活 source + 只剩 `last` 的 key）。
   *
   * `maxTopics` 约束的是它：只数活 source 的话，1→0 与 last 到期之间的 key 不会
   * 出现在账上，上限就管不住「关掉又打开」刷出来的 topic。
   */
  readonly retained: number;
  /** 当前在跑的 poll source 数（push/control 不算）。 */
  readonly pollers: number;
  /** pool 级累计：被最新的值合并掉的帧数。 */
  readonly coalesced: number;
  /** hub 累计：因为还没到地板而被留在待发位上的帧数。 */
  readonly floorHolds: number;
  /** pool 级累计：sink 抛错/溢出丢弃的帧数。 */
  readonly dropped: number;
}

/** 一个数据集订阅的句柄。 */
export interface DatasetHubSubscription {
  /** topic 键（== `datasetTopicKey(workspace, dataset, params)`），`refresh` 也用它。 */
  readonly key: string;
  stop(): void;
}

/** dataset hub 面。 */
export interface DatasetHub {
  /**
   * 订阅一份 dataset 或场景。
   *
   * 首个 sink 会触发首帧读取；之后同 key 的 sink 只挂到已有的 topic 上，不再打上游。
   * @param dataset - dataset id（`via: 'dataset'`）或场景 id（`via: 'scene'`）。
   * @param params - 参数；缺省/null 按 `{}` 处理，非法（非普通 JSON 对象）回 `bad-args`。
   * @param workspace - 按工作区取设置；缺省 = 全局。
   * @param sink - 投递目标；帧是 {@link DatasetEvent}。
   * @param via - 这一条订阅的是 provider 还是场景；缺省 dataset。
   * @returns topic 键与停止句柄；句柄幂等。
   */
  subscribe(
    dataset: string,
    params: unknown,
    workspace: string | undefined,
    sink: TopicSink<DatasetEvent>,
    via?: DatasetVia,
  ): Promise<DatasetHubSubscription>;
  /** 用户重试：丢掉该 dataset 的读缓存，并在数据地板之后重读一次（control/push 无操作）。 */
  refresh(key: string): void;
  /** 配置变化后重读所有活着的场景 topic；普通 dataset 不动。 */
  refreshScenes(): void;
  /** provider/场景撤销：停掉该 id 的全部 source（含只剩 last 的 key），并给 sink 发 `down`。 */
  drop(dataset: string, via?: DatasetVia): void;
  /** 当前统计。 */
  stats(): DatasetHubStats;
  /** 释放全部 source 与定时器。 */
  dispose(): void;
}

/** source 的驱动方式：control 与 push 都走 provider.subscribe，poll 走 reader。 */
type SourceMode = 'poll' | 'push' | 'control' | 'scene';

/** 一个 topic 的上游账本。 */
interface Source {
  readonly key: string;
  readonly dataset: string;
  /** 这条 source 是 provider 还是场景；与 key 的第二段同义。 */
  readonly via: DatasetVia;
  /** 载荷版本；快照回放只认同一版。 */
  readonly version: number;
  /** 直连 dataset 的 provider；scene 模式下为 undefined。 */
  readonly provider?: DatasetProvider;
  /** scene 模式下的选择层；直连 dataset 时为 undefined。 */
  readonly scene?: SceneReadPort;
  readonly params: Readonly<Record<string, unknown>>;
  readonly workspace: string | undefined;
  /**
   * 这个 source 唯一的取消信号。
   *
   * 每次读（含 refresh）都用它，而不是每个 sink 各带一个：reader 的同 key 单飞只
   * 认识一个在飞 promise，第二个调用方的 signal 会被忽略；一个 key 一个控制器，
   * 谁的 signal 都不会被谁顶掉。
   */
  readonly controller: AbortController;
  readonly mode: SourceMode;
  readonly delivery: DatasetDelivery;
  /** 已取过下限的间隔（control 恒为 0；场景模式会按选中的候选更新）。 */
  floorMs: number;
  closed: boolean;
  /** 最后一次 publish 的时刻；数据 emit 的地板从它算起。 */
  lastPublishAt: number;
  /** 地板窗口内只留最新的一份尾帧。 */
  pending?: DatasetEvent;
  cancelPoll?: () => void;
  cancelGrace?: () => void;
  cancelDeferred?: () => void;
  cancelRefresh?: () => void;
  /** provider.subscribe 的句柄。 */
  upstream?: DatasetSubscription;
  /** 这轮连续失败已经 warn 过一次：坏上游不该每 5s 刷屏。 */
  failureReported: boolean;
  /**
   * 上一次读取**开始**的时刻；refresh 的 5s 地板从它算起。
   *
   * 用开始时刻而不是结束时刻：一次慢读不该让下一次读取紧贴在它结束之后。
   * `undefined` = 还没读过，refresh 可以立即执行。
   */
  lastReadAt?: number;
  /** 上一次由 refresh 触发的读取时刻（1s 去抖用）。 */
  lastRefreshAt?: number;
  /** 这个 source 是否占着一个轮询额度。 */
  polling: boolean;
}

/**
 * hub 记得的一个 key。
 *
 * 有活 source 时 `retiredAt` 为空；source 停了之后 key 还要留着 —— pool 的 `last`
 * 仍可能在 30s 内服务迟到者，而 `maxTopics` 必须把这段时间的 key 也算进去。
 */
interface KnownKey {
  readonly key: string;
  readonly dataset: string;
  readonly via: DatasetVia;
  mode: SourceMode;
  /** 变成“没有 source”的时刻；有活 source 时为 undefined。 */
  retiredAt?: number;
  /** 到期清理的定时器。 */
  cancelPrune?: () => void;
}

/**
 * 取一个正数上限；坏声明按缺省处理。
 * @param value - 调用方声明的值。
 * @param fallback - 缺省。
 * @returns 正整数。
 */
function limitOf(value: number | undefined, fallback: number): number {
  return value === undefined || !Number.isFinite(value) || value <= 0 ? fallback : Math.floor(value);
}

/**
 * 取一个非负毫秒值；坏声明按缺省处理。
 * @param value - 调用方声明的值。
 * @param fallback - 缺省。
 * @returns 非负毫秒。
 */
function delayOf(value: number | undefined, fallback: number): number {
  return value === undefined || !Number.isFinite(value) || value < 0 ? fallback : value;
}

/**
 * 造一个 dataset hub。
 * @param options - provider 解析、reader、定时器与策略参数。
 * @returns hub 面。
 */
export function createDatasetHub(options: DatasetHubOptions): DatasetHub {
  const nowOf = options.now ?? ((): number => Date.now());
  const warn = options.warn ?? ((): void => {});
  const graceMs = delayOf(options.graceMs, DEFAULT_GRACE_MS);
  const lastTtlMs = delayOf(options.lastTtlMs, DEFAULT_LAST_TTL_MS);
  const maxTopics = limitOf(options.maxTopics, DEFAULT_MAX_TOPICS);
  const maxPollers = limitOf(options.maxPollers, DEFAULT_MAX_POLLERS);
  const port = options.port ?? NO_PORT;

  const pool: BroadcastPool = createBroadcastPool({ schedule: options.schedule, lastTtlMs });
  const sources = new Map<string, Source>();
  /** key → 记得的 topic。活 source 与“只剩 last”的 key 都在这里，`maxTopics` 数它。 */
  const known = new Map<string, KnownKey>();
  let pollers = 0;
  /** 数据源帧因为地板窗口未到而被推迟的次数（control 不走地板）。 */
  let floorHolds = 0;
  let disposed = false;

  /** 忘掉一个 key（同时取消它的 last 到期清理）。 */
  const forgetKey = (key: string): void => {
    const record = known.get(key);
    if (record === undefined) return;
    record.cancelPrune?.();
    known.delete(key);
  };

  /**
   * 登记一个 key；如果是「只剩 last」的 key 又被订阅了，取消它的到期清理。
   * @param key - topic 键。
   * @param dataset - provider id 或场景 id。
   * @param via - provider 还是场景。
   * @param mode - 这个 key 的驱动方式。
   */
  const rememberKey = (key: string, dataset: string, via: DatasetVia, mode: SourceMode): void => {
    const existing = known.get(key);
    if (existing === undefined) {
      known.set(key, { key, dataset, via, mode });
      return;
    }
    existing.mode = mode;
    existing.retiredAt = undefined;
    existing.cancelPrune?.();
    existing.cancelPrune = undefined;
  };

  /** topic 的投递语义：latest 只留最后一帧；journal 按序、有界队列。 */
  const specOf = (key: string, delivery: DatasetDelivery): TopicSpec => delivery === 'journal'
    ? { key, delivery: 'journal', coalesceMs: 0, maxQueue: 64, overflow: 'reset' }
    : { key, delivery: 'latest', coalesceMs: 0, maxQueue: 1, overflow: 'reset' };

  /**
   * 这个 topic 现在还有几个 sink。
   *
   * 不自己镜像一份引用计数：sink 的 `push` 抛错时 pool 会**在内部**把 entry 摘掉
   * （并计入 dropped），hub 拿不到回调。自己数就会在那一刻开始漂移 —— 之后既不会
   * 到 1→0 起宽限，上限腾位置时也会跳过一条其实已经没人的上游。pool 的账本才是
   * 唯一真源。
   * @param key - topic 键。
   * @returns sink 数。
   */
  const liveSinks = (key: string): number => {
    for (const topic of pool.stats()) {
      if (topic.key === key) return topic.sinks;
    }
    return 0;
  };

  /**
   * 实际投递。source 已经停了就不再写 `last`：provider 撤销后迟到的 emit 不该
   * 让一个已删除的 topic 重新长出来。
   *
   * 投完顺手对一次 sink 账：一次抛错的扇出会让 pool 摘掉最后的 sink，而那一刻
   * 没有任何回调通知 hub —— 这是 1→0 唯一会漏掉的路径。
   * @param source - 产生这一帧的 source。
   * @param event - 帧。
   */
  const publish = (source: Source, event: DatasetEvent): void => {
    if (source.closed || disposed) return;
    source.lastPublishAt = nowOf();
    pool.publish(source.key, event);
    /*
     * control 的载荷由自己的写路径驱动（布局每次都能从文件重建），落盘没有意义；
     * journal 是事件序列，回放最后一帧只会让订阅者从中间续读。其余数据帧都记一份。
     */
    if (source.mode !== 'control' && source.delivery !== 'journal') {
      options.snapshots?.put(source.key, event, source.version);
    }
    if (!source.closed && !disposed && liveSinks(source.key) === 0) armGrace(source);
  };

  /** 把待发的尾帧投出去。 */
  const flushPending = (source: Source): void => {
    source.cancelDeferred = undefined;
    const pending = source.pending;
    source.pending = undefined;
    if (pending !== undefined) publish(source, pending);
  };

  /**
   * 数据 provider 的推送帧：首帧立即，之后不早于地板。
   *
   * 地板期内的新值覆盖待发位（latest 语义），到点只发最新的一份 —— 既不丢
   * 「最后变成什么」，也不让一个高频 provider 把地板打穿。
   * @param source - source。
   * @param event - 帧。
   */
  const publishData = (source: Source, event: DatasetEvent): void => {
    if (source.closed || disposed) return;
    source.pending = event;
    const wait = source.lastPublishAt + source.floorMs - nowOf();
    if (wait <= 0) {
      flushPending(source);
      return;
    }
    floorHolds += 1;
    source.cancelDeferred ??= options.schedule(() => flushPending(source), wait);
  };

  /** provider 的 emit：control 直接放行，数据源走地板。 */
  const emit = (source: Source, data: unknown): void => {
    if (source.closed || disposed) return;
    const event: DatasetEvent = { data, asOf: nowOf() };
    if (source.mode === 'control' || source.delivery === 'journal') publish(source, event);
    else publishData(source, event);
  };

  /**
   * 一次读取的落点。
   *
   * 失败不 publish：帧协议里没有「错误帧」，reader 失败时给不出数据；下一次轮询
   * 会重试（reader 自己还有 5s 负缓存）。连续失败只在第一次 warn。
   * @param source - source。
   * @param result - reader 的返回值。
   */
  const acceptRead = (source: Source, result: DatasetReadResult): void => {
    if (source.closed || disposed) return;
    if (!result.ok) {
      /*
       * 读失败是**订阅级事件**，不是静默日志：消费者（卡片/行情页）要知道这次
       * 没取到以及为什么。帧只走 WS，不打上游；下一拍成功会用数据帧覆盖它。
       */
      pool.publishError(source.key, { code: result.error.code, message: result.error.message });
      if (!source.failureReported) {
        source.failureReported = true;
        warn(`dataset: '${source.dataset}' 读取失败(${result.error.code}: ${result.error.message})`);
      }
      return;
    }
    source.failureReported = false;
    const validate = options.validateOf?.(source.dataset);
    if (validate !== undefined) {
      let verdict: true | string;
      try {
        verdict = validate(result.data);
      } catch (error) {
        verdict = describeError(error);
      }
      if (verdict !== true) {
        pool.publishError(source.key, { code: 'dataset-invalid', message: verdict });
        return;
      }
    }
    const event: DatasetEvent = {
      data: result.data,
      asOf: result.asOf,
      ...(result.stale === true ? { stale: true as const } : {}),
      ...(result.source === undefined ? {} : { source: result.source }),
      ...(result.degraded === true ? { degraded: true as const } : {}),
    };
    // 场景层可能按选中的候选给出更长的下限（例如 30s 的快照源）。
    if (source.mode === 'scene' && result.floorMs !== undefined && result.floorMs > 0) {
      source.floorMs = Math.max(1_000, result.floorMs);
    }
    publish(source, event);
  };

  /**
   * 排下一拍轮询（覆盖已排的那一拍）。
   *
   * 刷新会先取消轮询，读完再由它把节奏接回来 —— 否则刷新与常规轮询可能在同一
   * 毫秒各读一次，或者刷新被常规轮询抢先、白等一个地板。
   * @param source - poll 模式的 source。
   */
  const schedulePoll = (source: Source): void => {
    if (source.closed || disposed || (source.mode !== 'poll' && source.mode !== 'scene')) return;
    source.cancelPoll?.();
    source.cancelPoll = options.schedule(() => {
      source.cancelPoll = undefined;
      void poll(source);
    }, source.floorMs);
  };

  /**
   * 跑一次宿主读取并投递，然后排下一拍。
   *
   * 下一拍从**这一拍结束**算起（read 耗时不会让两帧挤在一起），并且只在 source
   * 还活着时排 —— stop 之后的在飞读取落定不该复活一条轮询链。
   * @param source - poll 模式的 source。
   */
  const poll = async (source: Source): Promise<void> => {
    if (source.closed || disposed || source.cancelRefresh !== undefined) return;
    source.lastReadAt = nowOf();
    let result: DatasetReadResult;
    try {
      result = source.scene !== undefined
        ? await source.scene.read(source.dataset, source.params, {
            signal: source.controller.signal,
            topic: source.key,
            ...(source.workspace === undefined ? {} : { workspace: source.workspace }),
          })
        : await options.reader.read(source.provider!, source.params, {
            signal: source.controller.signal,
            ...(source.workspace === undefined ? {} : { workspace: source.workspace }),
          });
    } catch (error) {
      // reader 的契约是「失败是返回值」；一个坏实现抛了也不能让轮询链断掉。
      if (!source.closed && !disposed) {
        warn(`dataset: '${source.dataset}' 的读路径抛错(${describeError(error)})`);
        if (source.cancelRefresh === undefined) schedulePoll(source);
      }
      return;
    }
    if (source.closed || disposed) return;
    acceptRead(source, result);
    if (source.closed || disposed) return;
    // 刷新已经排队：节奏交给它，读完后由 executeRefresh 接回轮询。
    if (source.cancelRefresh === undefined) schedulePoll(source);
  };

  /**
   * 起这个 source 的上游。
   *
   * 同步起、同步 emit：control 的 `subscribe` 可能当场 emit 快照，调用方
   * `await hub.subscribe(...)` 回来时第一帧必须已经在账上。
   * @param source - source。
   */
  const startSource = (source: Source): void => {
    if (source.mode === 'poll' || source.mode === 'scene') {
      source.polling = true;
      pollers += 1;
      void poll(source);
      return;
    }
    const provider = source.provider;
    if (provider === undefined) {
      throw new FeedError('not-covered', `dataset '${source.dataset}' 没有 provider`);
    }
    const subscribe = provider.subscribe;
    if (subscribe === undefined) {
      // 只有 control 会走到这里：control 没有推送能力就没有意义，fail fast。
      throw new FeedError('not-covered', `dataset '${source.dataset}' 是 control，但没有 subscribe`);
    }
    const ctx: DatasetSubscribeContext = {
      params: source.params,
      port,
      signal: source.controller.signal,
      minIntervalMs: source.floorMs,
      ...(source.workspace === undefined ? {} : { workspace: source.workspace }),
    };
    let subscription: DatasetSubscription;
    try {
      subscription = subscribe.call(provider, ctx, (data) => emit(source, data));
    } catch (error) {
      throw error instanceof FeedError
        ? error
        : new FeedError('upstream-error', `dataset '${source.dataset}' 的 subscribe 抛错: ${describeError(error)}`);
    }
    if (typeof subscription?.stop !== 'function') {
      warn(`dataset: '${source.dataset}' 的 subscribe 没有返回 stop 句柄，上游将无法停止`);
      return;
    }
    source.upstream = subscription;
  };

  /**
   * 停一个 source 的上游并把它从账上删掉。
   * @param source - source。
   */
  const stopSource = (source: Source): void => {
    if (source.closed) return;
    source.closed = true;
    source.cancelPoll?.();
    source.cancelPoll = undefined;
    source.cancelGrace?.();
    source.cancelGrace = undefined;
    source.cancelDeferred?.();
    source.cancelDeferred = undefined;
    source.cancelRefresh?.();
    source.cancelRefresh = undefined;
    source.pending = undefined;
    if (source.polling) {
      source.polling = false;
      pollers -= 1;
    }
    // 先 abort 再 stop：在飞的读取与 provider 的上游请求一起收手，别留下后台 socket。
    source.controller.abort();
    try {
      source.upstream?.stop();
    } catch (error) {
      warn(`dataset: '${source.dataset}' 的订阅停止时抛错(${describeError(error)})`);
    }
    source.upstream = undefined;
    if (sources.get(source.key) === source) sources.delete(source.key);
    if (disposed) return;
    /*
     * source 停了，key 还要留一会儿：pool 的 `last` 仍可能在 30s 内服务迟到者。
     * 这段时间它照样占 `maxTopics` 的名额（否则「关掉再打开」能无限刷 topic），
     * 到点由这里清掉。
     */
    const record = known.get(source.key);
    if (record === undefined || sources.has(source.key)) return;
    record.retiredAt = nowOf();
    record.cancelPrune?.();
    record.cancelPrune = options.schedule(() => {
      record.cancelPrune = undefined;
      if (sources.has(record.key)) return;
      known.delete(record.key);
    }, lastTtlMs);
  };

  /**
   * 没人要了：等宽限再停。
   *
   * 宽限是给「先关后开」的：页面切换、断线重连都会先 stop 再 subscribe，立刻停
   * 上游等于每翻一次页都重建连接。
   * @param source - source。
   */
  const armGrace = (source: Source): void => {
    if (source.closed || source.cancelGrace !== undefined) return;
    if (liveSinks(source.key) > 0) return;
    source.cancelGrace = options.schedule(() => {
      source.cancelGrace = undefined;
      if (source.closed || liveSinks(source.key) > 0) return;
      stopSource(source);
    }, graceMs);
  };

  /** 按 pool 里的真实 sink 数对齐宽限状态（有人就取消关停，没人就起宽限）。 */
  const syncSinks = (source: Source): void => {
    if (source.closed) return;
    if (liveSinks(source.key) === 0) {
      armGrace(source);
      return;
    }
    source.cancelGrace?.();
    source.cancelGrace = undefined;
  };

  /** 一个 sink 离开：它可能就是最后一个。 */
  const release = (source: Source): void => {
    if (source.closed) return;
    syncSinks(source);
  };

  /**
   * 给新 topic 腾位置。
   *
   * 优先停“宽限期里已经没人”的 source（连上游一起腾），再丢掉最老的、只剩 `last`
   * 的 key —— 两条都走 `pool.drop`，让 pool 的 last 与账本一起消失。不腾的话，一次
   * 崩溃留下的空 source/key 会让接下来 30 秒里的每张新卡片都被上限拒掉。
   * @returns 是否腾出了一个位置。
   */
  const evictForTopic = (): boolean => {
    for (const source of sources.values()) {
      if (liveSinks(source.key) > 0) continue;
      stopSource(source);
      pool.drop([source.key]);
      forgetKey(source.key);
      return true;
    }
    let oldest: KnownKey | undefined;
    for (const record of known.values()) {
      // 还有 source 的在上一轮处理；这里只挑“只剩 last”的。
      if (sources.has(record.key) || record.retiredAt === undefined) continue;
      if (oldest === undefined || record.retiredAt < (oldest.retiredAt ?? 0)) oldest = record;
    }
    if (oldest === undefined) return false;
    pool.drop([oldest.key]);
    forgetKey(oldest.key);
    return true;
  };

  /** 给轮询额度腾位置：只停已经没人的 poll source（只剩 last 的 key 不占额度）。 */
  const evictIdlePoller = (): boolean => {
    for (const source of sources.values()) {
      if ((source.mode !== 'poll' && source.mode !== 'scene') || liveSinks(source.key) > 0) continue;
      stopSource(source);
      pool.drop([source.key]);
      forgetKey(source.key);
      return true;
    }
    return false;
  };

  /** 把 source 挂到 topic 上并返回句柄。 */
  const handleOf = (source: Source, topicSub: { stop(): void }): DatasetHubSubscription => {
    let active = true;
    return {
      key: source.key,
      stop() {
        if (!active) return;
        active = false;
        topicSub.stop();
        release(source);
      },
    };
  };

  /** 真正执行一次 refresh 读取，读完后把轮询节奏接回来。 */
  const executeRefresh = (source: Source): void => {
    if (source.closed || disposed) return;
    source.cancelPoll?.();
    source.cancelPoll = undefined;
    source.lastRefreshAt = nowOf();
    source.lastReadAt = source.lastRefreshAt;
    /*
     * 先失效再读：reader 的负缓存（5s）会让「失败后立刻点重试」拿到同一条失败，
     * 而用户点刷新要的正是重打一次上游。invalidate 按 dataset 清，所以同 dataset
     * 其它参数的缓存也会被丢掉 —— 代价是那几张卡片下一拍重读一次，可以接受。
     */
    if (source.scene === undefined) options.reader.invalidate(source.dataset);
    void (async () => {
      let result: DatasetReadResult;
      try {
        result = source.scene !== undefined
          ? await source.scene.read(source.dataset, source.params, {
              signal: source.controller.signal,
              topic: source.key,
              force: true,
              ...(source.workspace === undefined ? {} : { workspace: source.workspace }),
            })
          : await options.reader.read(source.provider!, source.params, {
              signal: source.controller.signal,
              ...(source.workspace === undefined ? {} : { workspace: source.workspace }),
            });
      } catch (error) {
        if (!source.closed && !disposed) {
          warn(`dataset: '${source.dataset}' 的刷新读取抛错(${describeError(error)})`);
        }
        schedulePoll(source);
        return;
      }
      acceptRead(source, result);
      schedulePoll(source);
    })();
  };

  /**
   * 排一次用户刷新。
   *
   * 强制读取不早于「上一次读取开始 + provider 的地板」（`source.floorMs`，已含
   * `max(5s, provider.minIntervalMs)`），1s 去抖只是下界：手滑连点
   * 不该让刷新叠成多条在飞读取，但它也不能比常规轮询还频繁地打上游。
   * 用户强制读不是绕开 provider 最小间隔的许可证。
   *
   * 刷新会先取消已排的轮询，读完由 {@link executeRefresh} 接回节奏 —— 否则刷新
   * 与常规轮询可能在同一毫秒各读一次，或者刷新被常规轮询抢先、白等一个地板。
   * @param source - poll 模式的 source。
   */
  const queueRefresh = (source: Source): void => {
    if (source.closed || disposed || (source.mode !== 'poll' && source.mode !== 'scene')) return;
    if (source.cancelRefresh !== undefined) return; // 已经排了，连点不再叠加
    source.cancelPoll?.();
    source.cancelPoll = undefined;
    const at = nowOf();
    const debounceAt = (source.lastRefreshAt ?? Number.NEGATIVE_INFINITY) + REFRESH_DEBOUNCE_MS;
    const floorAt = source.lastReadAt === undefined
      ? Number.NEGATIVE_INFINITY
      : source.lastReadAt + source.floorMs;
    const target = Math.max(debounceAt, floorAt);
    if (at >= target) {
      executeRefresh(source);
      return;
    }
    source.cancelRefresh = options.schedule(() => {
      source.cancelRefresh = undefined;
      // 等待期间可能又跑了一拍轮询：到期时重新算一次地板，别抢在它前面打上游。
      queueRefresh(source);
    }, target - at);
  };

  return {
    async subscribe(dataset, params, workspace, sink, via = 'dataset') {
      if (disposed) throw new FeedError('cancelled', 'dataset hub 已释放');
      const scenery = via === 'scene';
      const scene = scenery ? options.scenes : undefined;
      if (scenery && (scene === undefined || !scene.has(dataset))) {
        throw new FeedError('not-covered', `没有注册场景 '${dataset}'`);
      }
      const provider = scenery ? undefined : options.providerOf(dataset);
      if (!scenery && provider === undefined) {
        throw new FeedError('not-covered', `没有注册 dataset '${dataset}'`);
      }
      // R7：缺省/null 与 `{}` 是同一份身份；非法参数是 bad-args，不能落成 sentinel 键。
      const normalized = params === undefined || params === null ? {} : params;
      if (canonicalParams(normalized) === undefined) {
        throw new FeedError('bad-args', `dataset '${dataset}' 的参数不是合法的 JSON 对象`);
      }
      const checked = normalized as Readonly<Record<string, unknown>>;
      const key = datasetTopicKey(workspace, dataset, checked, scenery ? 'scene' : 'dataset');

      /*
       * 场景的「配置快照」：在挂 source 之前先问一次可用性（凭据 + 覆盖范围）。
       * 全不可用时先把 unconfigured 发给这个 sink，卡片无需等第一拍轮询就能隐藏；
       * source 仍然照常挂上，用户补完 Key 后下一拍会恢复，不会因为首帧失败而永久失订。
       */
      if (scene?.configured !== undefined) {
        // 不阻塞 source 的创建：凭据域检查可能慢（跨进程/文件锁），但第一拍轮询
        // 仍应照常开始；检查结果只用于提前发一个 unconfigured 状态。
        void scene.configured(dataset, checked, workspace).then((configured) => {
          if (configured !== false) return;
          sink.error?.({
            code: 'unconfigured',
            message: `场景 '${dataset}' 没有可用候选（Token / API Key 未配置，或没有候选覆盖这组参数）`,
          });
        }).catch(() => undefined);
      }

      const existing = sources.get(key);
      if (existing !== undefined) {
        // 宽限期内回来的 sink：复用上游，并取消关停。
        existing.cancelGrace?.();
        existing.cancelGrace = undefined;
        const topicSub = pool.subscribe(specOf(key, existing.delivery), sink);
        // 迟到者可能靠 `last` 回放就拿到了帧；回放抛错会被 pool 当场摘掉。
        syncSinks(existing);
        return handleOf(existing, topicSub);
      }

      const floorMs = scene !== undefined
        ? Math.max(1_000, scene.floorMs(dataset))
        : datasetMinIntervalMs(provider!, checked);
      const mode: SourceMode = scene !== undefined
        ? 'scene'
        : provider!.control === true
          ? 'control'
          : typeof provider!.subscribe === 'function' ? 'push' : 'poll';
      const delivery: DatasetDelivery = scene === undefined && provider!.delivery === 'journal' ? 'journal' : 'latest';
      const record = known.get(key);
      if (record === undefined) {
        /*
         * 上限约束「活 source + 只剩 last 的 key」。到顶先腾位置：停一条宽限期里
         * 已经没人的 source，或丢掉最老的只剩 last 的 key；两条都腾不出来才拒。
         */
        while (known.size >= maxTopics && evictForTopic()) {
          // 每轮腾一个；正常情况下一次就够。
        }
        if (known.size >= maxTopics) {
          throw new FeedError('rate-limited', `dataset hub 的 topic 已达上限 ${maxTopics}`);
        }
      }
      if ((mode === 'poll' || mode === 'scene') && pollers >= maxPollers && !evictIdlePoller()) {
        throw new FeedError('rate-limited', `dataset hub 的轮询上游已达上限 ${maxPollers}`);
      }
      // 新登记，或把「只剩 last」的 key 复活（取消它的到期清理）。
      rememberKey(key, dataset, scenery ? 'scene' : 'dataset', mode);

      const version = scenery ? (scene?.version?.(dataset) ?? 1) : (provider?.current ?? 1);
      const source: Source = {
        key,
        dataset,
        via: scenery ? 'scene' : 'dataset',
        version,
        ...(provider === undefined ? {} : { provider }),
        ...(scene === undefined ? {} : { scene }),
        params: checked,
        workspace,
        controller: new AbortController(),
        mode,
        delivery,
        floorMs,
        closed: false,
        lastPublishAt: Number.NEGATIVE_INFINITY,
        failureReported: false,
        polling: false,
      };
      /*
       * 冷 topic（`last` 已过期或从来没有过）：先把盘上的最后一帧放进 `last`，
       * 让第一个 sink 立刻有东西可画。放在 `subscribe` 之前 —— pool 只在挂 sink
       * 时回放 `last`，之后 publish 只会扇给当时已经在的 sink。
       *
       * 只在没有内存 `last` 时补：内存那份比盘上的新，覆盖它等于让数据倒退。
       */
      if (delivery !== 'journal' && !pool.hasLast(key)) {
        const restored = options.snapshots?.get(key, version);
        /*
         * 落盘的那一帧一律标旧：缓存层自己会标，但「旧值不许冒充新值」是投递面
         * 的责任，不该依赖某个 store 实现记得这一条。
         */
        if (restored !== undefined) pool.publish(key, { ...restored, stale: true });
      }
      /*
       * 先挂 sink 再起上游：control/push 的 subscribe 可能**同步** emit 首帧，
       * 反过来会让首帧发布到一个还没人的 topic 上（只剩 last，丢掉「立即」）。
       */
      const topicSub = pool.subscribe(specOf(key, delivery), sink);
      sources.set(key, source);
      try {
        startSource(source);
      } catch (error) {
        topicSub.stop();
        stopSource(source);
        forgetKey(key);
        throw error;
      }
      syncSinks(source);
      return handleOf(source, topicSub);
    },

    refresh(key) {
      if (disposed) return;
      const source = sources.get(key);
      if (source === undefined || source.closed) return;
      /*
       * control 的快照由它自己的 emit 驱动；push 源的数据本来就是活的 —— 拿一次
       * stub `read` 覆盖它只会让数据倒退。只有轮询源需要（也该）强制重读。
       */
      if (source.mode !== 'poll' && source.mode !== 'scene') return;
      queueRefresh(source);
    },

    refreshScenes() {
      if (disposed) return;
      // 配置变化是明确事件，不等 1s 去抖/5s 地板：直接重读，否则用户会看到
      // 「保存成功但卡片几分钟不出现」。
      for (const source of [...sources.values()]) {
        if (source.mode !== 'scene' || source.closed) continue;
        source.cancelRefresh?.();
        source.cancelRefresh = undefined;
        executeRefresh(source);
      }
    },

    drop(dataset, via) {
      for (const source of [...sources.values()]) {
        if (source.dataset !== dataset) continue;
        if (via !== undefined && source.via !== via) continue;
        stopSource(source);
      }
      /*
       * 只剩 last、已经没有 source 的 key 也要摘：provider 撤销后它们不该再给
       * 迟到者回放旧帧。sinkless 的 `pool.drop` 不发 `down`（没人可发），安全。
       */
      const keys: string[] = [];
      for (const record of [...known.values()]) {
        if (record.dataset !== dataset) continue;
        if (via !== undefined && record.via !== via) continue;
        keys.push(record.key);
        forgetKey(record.key);
      }
      if (keys.length > 0) pool.drop(keys);
    },

    stats() {
      const topics = pool.stats();
      const counters = pool.counters();
      return {
        topics: topics.length,
        sinks: topics.reduce((sum, one) => sum + one.sinks, 0),
        upstreams: [...sources.values()].filter((source) => !source.closed).length,
        retained: known.size,
        pollers,
        coalesced: counters.coalesced,
        floorHolds,
        dropped: counters.dropped,
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const source of [...sources.values()]) stopSource(source);
      for (const record of known.values()) record.cancelPrune?.();
      known.clear();
      sources.clear();
      pool.dispose();
    },
  };
}
