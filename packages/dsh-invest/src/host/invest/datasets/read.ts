/**
 * 宿主 dataset 读路径：缓存、单飞、负缓存、stale 回退、超时、载荷上限。
 *
 * 这一层是 provider 与 dataset hub 之间**唯一**的读口。每条规则都对应一次真实故障：
 *
 * 1. **失败是返回值，不是异常。** provider 抛出的任何东西（含同步抛出）都折成
 *    `DataError`；一个写坏的 provider 不该把一次卡片读取变成宿主进程里的未处理拒绝。
 * 2. **同 key 并发只打一次上游。** 同一张卡片在「订阅 + 刷新」两条路径上同时要数据是
 *    常态；各打一次就是双倍限速风险。key 是 `workspace + dataset + canonicalParams`。
 * 3. **失败进负缓存 5s，成功进正缓存 `cacheTtlMs`（默认 5s，`control` 为 0）。**
 *    但失败**不覆盖 last-good**：过期后刷新失败给的是带 `stale` 的旧值，不是白屏 ——
 *    「旧」必须被说出来（`stale: true`），不能被当成「新」。
 * 4. **一个挂死的上游不能永远 pending。** 8s 超时折成可重试的 `upstream-error`；
 *    同时 abort 传给 provider 的 signal，让它的上游请求一起收手。
 * 5. **载荷必须是 JSON 且不超上限。** 超限/不可序列化都是显式失败，不截断、不静默
 *    丢字段 —— 截断过的 JSON 会被下游当成完整数据继续用。
 *
 * @module dsh-invest/host/invest/datasets/read
 */

import { describeError } from '../../../shared/errors.ts';
import {
  DATASET_PAYLOAD_MAX_BYTES,
  canonicalParams,
  datasetErrorOf,
  datasetTopicKey,
  type DatasetProvider,
  type DatasetReadContext,
} from '../../../shared/invest/dataset.ts';
import type { EgressPort } from '../../../shared/invest/manifest.ts';
import {
  dataError,
  type DataError,
  type DataErrorCode,
} from '../../../shared/market/result.ts';
import { datasetCacheTtlMs } from './registry.ts';

/** 缺省读超时。挂住的 socket 不能让卡片永远转圈。 */
const DEFAULT_READ_TIMEOUT_MS = 8_000;

/** 失败负缓存时长：一次 429/5xx 不该让同一个 key 在此后每个 tick 都再打一次。 */
const NEGATIVE_TTL_MS = 5_000;

/** 正缓存条目上限。 */
const CACHE_MAX_ENTRIES = 128;

/** 正缓存载荷总量上限（与单份载荷上限同值；整缓存就是 512 KiB）。 */
const CACHE_MAX_BYTES = 512 * 1024;

/** 超时与取消的哨兵：它们不是 provider 抛出的错误，不该走 `classifyError`/`datasetErrorOf`。 */
const READ_TIMEOUT = Symbol('dataset-read-timeout');
const READ_ABORTED = Symbol('dataset-read-aborted');

/** 一次读取的结果。失败是返回值，带机器可读的 code。 */
export type DatasetReadResult =
  | {
      readonly ok: true;
      readonly data: unknown;
      /** 拿到它的时刻（epoch ms）；stale 时是旧值的时刻。 */
      readonly asOf: number;
      /** 上游这次没刷新成功，给的是 last-good。 */
      readonly stale?: true;
      /** 这次没有打上游（正缓存/负缓存/单飞）。场景层据此不记样本。 */
      readonly cached?: true;
      /** 与 stale 同时出现：这次尝试的真实失败原因。 */
      readonly error?: DataError;
      /** 实际供数的 dataset id（场景选择层写入）。 */
      readonly source?: string;
      /** 发生了现场回退（场景选择层写入）。 */
      readonly degraded?: true;
      /** 这次供数的候选的轮询下限（场景选择层写入）。 */
      readonly floorMs?: number;
    }
  | { readonly ok: false; readonly error: DataError; readonly cached?: true };

/** reader 构造参数。 */
export interface DatasetReaderOptions {
  /** 出站 HTTP；代理/UA/超时归核心，provider 只拿端口。 */
  readonly port: EgressPort;
  /** 时钟（测试注入假时钟）。 */
  readonly now?: () => number;
  /** 读超时，默认 8s。 */
  readonly readTimeoutMs?: number;
  /** 诊断出口（provider 的 `classifyError` 自己抛错时走它）。 */
  readonly warn?: (message: string) => void;
}

/** 单次读取的可选项。 */
export interface DatasetReadOptions {
  /** 按工作区取设置；缺省 = 全局。 */
  readonly workspace?: string;
  /** 退订/卸载时 abort。 */
  readonly signal?: AbortSignal;
  /**
   * 载荷校验。返回字符串表示这次不算成功（不写正缓存），由场景层记 `malformed`。
   * 抛错也折成一次失败，绝不让校验器把读路径打穿。
   */
  readonly accept?: (data: unknown) => string | true;
  /** 用户刷新：绕过正/负缓存，重新打上游。 */
  readonly force?: boolean;
}

/** reader 的当前状态（诊断/测试用）。 */
export interface DatasetReaderStats {
  /** 正缓存条目数。 */
  readonly entries: number;
  /** 正缓存载荷字节数（按 JSON 序列化后的 UTF-8 计）。 */
  readonly bytes: number;
  /** 在飞的上游读取数。 */
  readonly inFlight: number;
  /** 负缓存条目数。 */
  readonly failures: number;
  /** 累计：命中了新鲜的正缓存（没有打上游）。 */
  readonly cacheHits: number;
  /** 累计：没有可用的新鲜缓存，启动了一次上游读取（同 key 单飞只算一次）。 */
  readonly cacheMisses: number;
}

/** 宿主 dataset reader。 */
export interface DatasetReader {
  /**
   * 读一份 dataset。
   * @param provider - provider。
   * @param params - 参数；缺省/null 按 `{}` 处理，非法（非普通对象/含 undefined 等）回 `bad-request`。
   * @param options - 工作区与取消信号。
   * @returns 数据（可能带 `stale`）或一条带 code 的失败说明。
   */
  read(
    provider: DatasetProvider,
    params: unknown,
    options?: DatasetReadOptions,
  ): Promise<DatasetReadResult>;
  /** 丢掉某个 dataset 的全部缓存（缓存与负缓存）。 */
  invalidate(id: string): void;
  /** 当前缓存统计。 */
  stats(): DatasetReaderStats;
  /** 清空缓存并 abort 在飞读取。 */
  dispose(): void;
}

/** 一条正缓存。 */
interface CacheEntry {
  readonly data: unknown;
  readonly asOf: number;
  /** `now < freshUntil` 时算新鲜；过期后仍作为 last-good 保留。 */
  readonly freshUntil: number;
  readonly bytes: number;
}

/** 一条负缓存。 */
interface FailureEntry {
  readonly error: DataError;
  readonly until: number;
}

/** 模块级复用：每次测量都 new 一个编码器没有意义。 */
const textEncoder = new TextEncoder();

/**
 * 造一个 dataset reader。
 * @param options - 构造参数。
 * @returns reader。
 */
export function createDatasetReader(options: DatasetReaderOptions): DatasetReader {
  const { port } = options;
  const nowOf = options.now ?? ((): number => Date.now());
  const timeoutMs = options.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
  const warn = options.warn ?? ((): void => {});

  const entries = new Map<string, CacheEntry>();
  const failures = new Map<string, FailureEntry>();
  const inFlight = new Map<string, Promise<DatasetReadResult>>();
  /** 每个 dataset 的失效代际：invalidate 之后，之前在飞的结果不许回写缓存。 */
  const generations = new Map<string, number>();
  const controllers = new Set<AbortController>();
  let bytes = 0;
  /** 诊断计数：命中/未命中各记一次，单飞合并的第二次调用算命中在飞的那次读取。 */
  let cacheHits = 0;
  let cacheMisses = 0;
  let disposed = false;

  const generationOf = (id: string): number => generations.get(id) ?? 0;

  /** 缓存键的第三段就是 dataset id（见 shared 的 `datasetTopicKey` 拼法）。 */
  const datasetOfKey = (key: string): string | undefined => key.split('\u0000')[2];

  /** 键的单一拼法：`workspace + dataset + canonicalParams`（见 shared 的 `datasetTopicKey`）。 */
  const keyFor = (
    provider: DatasetProvider,
    params: Readonly<Record<string, unknown>>,
    workspace: string | undefined,
  ): string => datasetTopicKey(workspace, provider.id, params);

  /**
   * 写正缓存；超上限按插入序淘汰最旧的。
   *
   * 单份载荷自己就超过整缓存上限时不写（数据照常返回）—— 否则一个 512 KiB 的条目
   * 会把缓存里其它所有条目挤掉，等于缓存失效。
   */
  const remember = (
    key: string,
    value: CacheEntry,
  ): void => {
    const existing = entries.get(key);
    if (existing !== undefined) {
      bytes -= existing.bytes;
      entries.delete(key);
    }
    if (value.bytes > CACHE_MAX_BYTES) return;
    entries.set(key, value);
    bytes += value.bytes;
    while (entries.size > CACHE_MAX_ENTRIES || bytes > CACHE_MAX_BYTES) {
      const oldest = entries.keys().next();
      if (oldest.done === true) break;
      const dropped = entries.get(oldest.value);
      entries.delete(oldest.value);
      if (dropped !== undefined) bytes -= dropped.bytes;
    }
  };

  /** 写负缓存；同样有 128 条上限（每条约几十字节，但无限增长仍是泄漏）。 */
  const rememberFailure = (key: string, error: DataError, at: number): void => {
    failures.delete(key);
    failures.set(key, { error, until: at + NEGATIVE_TTL_MS });
    while (failures.size > CACHE_MAX_ENTRIES) {
      const oldest = failures.keys().next();
      if (oldest.done === true) break;
      failures.delete(oldest.value);
    }
  };

  /**
   * 一次失败的落点：有 last-good 就给 stale，否则给错误。
   * @param key - 缓存键。
   * @param ttl - 该 provider 的缓存 TTL（`control` 为 0，没有 last-good 可言）。
   * @param error - 这次的失败说明。
   * @returns 读取结果。
   */
  const fallback = (
    key: string,
    ttl: number,
    error: DataError,
    cached = false,
  ): DatasetReadResult => {
    if (ttl > 0) {
      const lastGood = entries.get(key);
      if (lastGood !== undefined) {
        return {
          ok: true,
          data: lastGood.data,
          asOf: lastGood.asOf,
          stale: true,
          error,
          ...(cached ? { cached: true as const } : {}),
        };
      }
    }
    return cached
      ? { ok: false, error, cached: true } as DatasetReadResult
      : { ok: false, error };
  };

  const failWith = (
    provider: DatasetProvider,
    code: DataErrorCode,
    message: string,
  ): DatasetReadResult => ({
    ok: false,
    error: dataError(code, message, { providerId: provider.id }),
  });

  /** provider 自己的分类优先；它抛错/返回未知值时退回结构化的 `datasetErrorOf`。 */
  const classify = (provider: DatasetProvider, error: unknown): DataErrorCode => {
    if (typeof provider.classifyError === 'function') {
      try {
        const hint = provider.classifyError(error);
        if (hint !== undefined) return hint;
      } catch (thrown) {
        warn(`dataset: '${provider.id}' 的 classifyError 抛错,已忽略(${describeError(thrown)})`);
      }
    }
    return datasetErrorOf(error);
  };

  /**
   * 校验并测量载荷。
   * @param data - provider 返回的值。
   * @param limit - 该 provider 的单份上限。
   * @returns 字节数，或一句失败原因。
   */
  const measure = (data: unknown, limit: number): { readonly size: number } | { readonly problem: string } => {
    let text: string | undefined;
    try {
      text = JSON.stringify(data);
    } catch (error) {
      return { problem: `载荷无法序列化成 JSON(${describeError(error)})` };
    }
    if (typeof text !== 'string') return { problem: '载荷不是 JSON 可序列化的值' };
    const size = textEncoder.encode(text).byteLength;
    if (size > limit) return { problem: `载荷 ${size} 字节超过上限 ${limit}` };
    return { size };
  };

  /** provider 声明的单份上限；坏声明退回契约缺省。 */
  const payloadLimitOf = (provider: DatasetProvider): number => {
    const declared = provider.maxBytes;
    return typeof declared === 'number' && Number.isFinite(declared) && declared > 0
      ? declared
      : DATASET_PAYLOAD_MAX_BYTES;
  };

  /**
   * 真正打一次上游。**永不 reject**：成功、失败、超时、取消都落成返回值。
   * @param provider - provider。
   * @param params - 已校验的参数对象。
   * @param options - 工作区与取消信号。
   * @param generation - 启动时的失效代际。
   * @returns 读取结果。
   */
  const execute = async (
    provider: DatasetProvider,
    params: Readonly<Record<string, unknown>>,
    options: DatasetReadOptions,
    generation: number,
  ): Promise<DatasetReadResult> => {
    const ttl = datasetCacheTtlMs(provider);
    const key = keyFor(provider, params, options.workspace);
    const controller = new AbortController();
    controllers.add(controller);

    const outer = options.signal;
    let rejectAborted: ((reason: unknown) => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      rejectAborted = reject;
    });
    const onOuterAbort = (): void => {
      controller.abort();
      rejectAborted?.(READ_ABORTED);
    };
    if (outer !== undefined) {
      if (outer.aborted) onOuterAbort();
      else outer.addEventListener('abort', onOuterAbort, { once: true });
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timed = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        // 先 abort 再 reject：provider 的上游请求该跟着收手，而不是留在后台占着 socket
        // （它不响应 signal 也不影响本次返回值 —— race 已经落定）。
        controller.abort();
        reject(READ_TIMEOUT);
      }, timeoutMs);
    });

    /**
     * 一次失败的统一落点：负缓存 + stale 回退。
     * @param code - 数据面错误码。
     * @param message - 给人看的一句话。
     * @returns 读取结果。
     */
    const settleFailure = (code: DataErrorCode, message: string): DatasetReadResult => {
      const error = dataError(code, message, { providerId: provider.id });
      // 失效之后才落定的失败不许回写：那是上一代 key 的结论。
      if (!disposed && generationOf(provider.id) === generation) {
        rememberFailure(key, error, nowOf());
      }
      return fallback(key, ttl, error);
    };

    try {
      const produced = provider.read({
        params,
        port,
        signal: controller.signal,
        workspace: options.workspace,
      } satisfies DatasetReadContext);
      const data = await Promise.race([produced, timed, aborted]);
      const measured = measure(data, payloadLimitOf(provider));
      if ('problem' in measured) {
        return settleFailure('upstream-error', `${provider.id}: ${measured.problem}`);
      }
      if (options.accept !== undefined) {
        let verdict: string | true;
        try {
          verdict = options.accept(data);
        } catch (error) {
          return settleFailure(
            'upstream-error',
            `${provider.id}: 载荷校验器抛错(${describeError(error)})`,
          );
        }
        if (verdict !== true) {
          return settleFailure(
            'upstream-error',
            `${provider.id}: 载荷不符合场景(${verdict})`,
          );
        }
      }
      const asOf = nowOf();
      if (!disposed && generationOf(provider.id) === generation) {
        failures.delete(key);
        if (ttl > 0) {
          remember(key, {
            data,
            asOf,
            freshUntil: asOf + ttl,
            bytes: measured.size,
          });
        }
      }
      return { ok: true, data, asOf };
    } catch (error) {
      if (error === READ_ABORTED) {
        // 取消不是上游故障：不写负缓存，也不拿 last-good 糊弄一个已经不要结果的调用方。
        return failWith(provider, 'bad-request', `${provider.id}: 读取已取消`);
      }
      const code = error === READ_TIMEOUT ? 'upstream-error' : classify(provider, error);
      const message = error === READ_TIMEOUT
        ? `${provider.id}: 读取超时(${timeoutMs}ms)`
        : `${provider.id}: ${describeError(error)}`;
      return settleFailure(code, message);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      outer?.removeEventListener('abort', onOuterAbort);
      controllers.delete(controller);
    }
  };

  /** 键的单一拼法见上方 `keyFor`；这里只做失效代际与缓存清理。 */
  const forget = (id: string): void => {
    for (const [key, entry] of [...entries]) {
      if (datasetOfKey(key) !== id) continue;
      entries.delete(key);
      bytes -= entry.bytes;
    }
    for (const key of [...failures.keys()]) {
      if (datasetOfKey(key) === id) failures.delete(key);
    }
    generations.set(id, generationOf(id) + 1);
  };

  const read = async (
    provider: DatasetProvider,
    params: unknown,
    readOptions: DatasetReadOptions = {},
  ): Promise<DatasetReadResult> => {
    /*
     * R7：缺省 / null / {} 是同一份身份。`canonicalParams` 对 undefined 保持严格
     * （它是纯校验函数），所以由读路径负责补齐 —— 缺参数的订阅必须像 `{}` 一样工作，
     * 而不是回 bad-request。
     */
    const normalized: unknown = params === undefined || params === null ? {} : params;
    if (canonicalParams(normalized) === undefined) {
      return failWith(provider, 'bad-request', `${provider.id}: 参数不是合法的 JSON 对象`);
    }
    // canonicalParams 已经证明了根是普通对象；这次断言只是把结论交给类型系统。
    const checked = normalized as Readonly<Record<string, unknown>>;
    const key = keyFor(provider, checked, readOptions.workspace);
    const at = nowOf();
    const ttl = datasetCacheTtlMs(provider);

    if (ttl > 0 && readOptions.force !== true) {
      const cached = entries.get(key);
      if (cached !== undefined && at < cached.freshUntil) {
        cacheHits += 1;
        return { ok: true, data: cached.data, asOf: cached.asOf, cached: true };
      }
    }

    if (readOptions.force !== true) {
      const cachedFailure = failures.get(key);
      if (cachedFailure !== undefined) {
        if (at < cachedFailure.until) return fallback(key, ttl, cachedFailure.error, true);
        failures.delete(key);
      }
    }

    const pending = inFlight.get(key);
    if (pending !== undefined) {
      // 同一份身份已经在读：这次等它的结果，不另开上游。结果对这次调用算“缓存”。
      cacheHits += 1;
      return pending.then((result) => ({ ...result, cached: true as const }));
    }

    if (readOptions.signal?.aborted === true) {
      return failWith(provider, 'bad-request', `${provider.id}: 读取已取消`);
    }

    const generation = generationOf(provider.id);
    cacheMisses += 1;
    const started = execute(provider, checked, readOptions, generation);
    inFlight.set(key, started);
    /*
     * 用 `.then` 而不是 `.finally` 清理：then 的回调总在微任务里跑，即使 execute
     * 一上来就同步落定，清理也发生在 `inFlight.set` 之后 —— 否则会留下一条永不消失的
     * 在飞记录，后续同 key 请求永远拿到那个旧结果（单飞最经典的坑）。
     */
    const settle = (): void => {
      if (inFlight.get(key) === started) inFlight.delete(key);
    };
    void started.then(settle, settle);
    return started;
  };

  return {
    read,
    invalidate: forget,
    stats: () => ({
      entries: entries.size,
      bytes,
      inFlight: inFlight.size,
      failures: failures.size,
      cacheHits,
      cacheMisses,
    }),
    dispose() {
      disposed = true;
      for (const controller of [...controllers]) controller.abort();
      controllers.clear();
      entries.clear();
      failures.clear();
      inFlight.clear();
      bytes = 0;
    },
  };
}
