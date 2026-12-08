/**
 * dataset 契约：一份**命名、参数化**的 JSON 数据。
 *
 * 与 venue manifest 平级但独立：dataset 的身份是 `(id, canonicalParams, workspace)`，
 * 没有 venue / symbol / timeframe 这些轴，所以不复用 `StreamRequest` 那套键。这里只有
 * 常量、类型与纯函数：注册表、读路径（缓存/单飞/轮询）与 hub 都在 host 半。
 *
 * @module dsh-invest/shared/invest/dataset
 */

import type { ActionArgsSchema } from '../actions.ts';
import type { LocalizedText } from '../locale.ts';
import type { DataErrorCode } from '../market/result.ts';
import type { EgressPort } from './manifest.ts';

/** 数据 dataset 的扇出/轮询下限；控制 dataset（`control: true`）用 0。 */
export const DATASET_FLOOR_MS = 5000;

/** 规范化后的参数上限。超限直接拒绝（调用方折成 `bad-request`）。 */
export const DATASET_PARAMS_MAX_BYTES = 2048;

/** 单份载荷（JSON 序列化后）的上限；超限是失败，不截断、不静默丢字段。 */
export const DATASET_PAYLOAD_MAX_BYTES = 524288;

/** 参数允许的最大嵌套层数，根对象算第 1 层。 */
export const DATASET_MAX_DEPTH = 8;

/**
 * 一条订阅的来源：provider 直连的 dataset，还是场景（虚拟 dataset）。
 *
 * 场景 id 允许多一段平面，dataset id 不允许，所以两者不能靠 id 形状区分；
 * 订阅方必须显式声明，宿主不再按 id 猜。
 */
export type DatasetVia = 'dataset' | 'scene';

/**
 * dataset id：`<plugin>:<local>`，两段都非空且小写。
 *
 * 与 venue id 的同一条理由：id 会出现在 WS 帧、HTTP 路由与日志里，大小写混用会让
 * 同一个 provider 在两张表里各注册一次。
 */
const DATASET_ID = /^[a-z0-9][a-z0-9._-]*:[a-z0-9][a-z0-9._-]*$/;

/**
 * 判断一个值是不是合法的 dataset id。
 * @param value - 待判定的值。
 * @returns 形如 `eastmoney:hot-stocks` 时为 true。
 */
export function isDatasetId(value: unknown): value is string {
  return typeof value === 'string' && DATASET_ID.test(value);
}

/**
 * 一次读取的入参。
 *
 * `params` 已经过 {@link canonicalParams} 校验，所以 provider 只需按自己的字段语义
 * 再校验一次；核心不解释它。
 */
export interface DatasetReadContext {
  readonly params: Readonly<Record<string, unknown>>;
  /** 出站 HTTP；代理、UA、超时与重定向归核心。 */
  readonly port: EgressPort;
  /** 退订/卸载时 abort，provider 的上游请求应当响应它。 */
  readonly signal: AbortSignal;
  /** 按工作区取设置/代理；缺省 = 全局（绝不拿进程 cwd 猜）。 */
  readonly workspace?: string;
}

/**
 * 订阅入参。
 *
 * `minIntervalMs` 是**已经取过下限**的值：provider 自己开定时器时直接用它。再按自己的
 * 声明算一遍，等于把核心的地板策略抄了第二份 —— 改一处就会漏另一处。
 */
export interface DatasetSubscribeContext extends DatasetReadContext {
  readonly minIntervalMs: number;
}

/** 一次订阅的句柄；核心在退订/卸载时调 `stop()` 并 abort 上面的 `signal`。 */
export interface DatasetSubscription {
  stop(): void;
}

/** 一版载荷的契约：可选的 zod schema 与展示列。 */
export interface DatasetVersionDeclaration {
  /**
   * zod 4 的 schema。**shared 不 import zod**：这里只持结构未知的值，类型擦除后
   * 客户端不需要 zod 的类型。宿主用 `safeParse` 校验、`toJSONSchema` 下发。
   */
  readonly schema?: unknown;
  /** 展示列（标签/单位）；与 `schema` 一起进目录。 */
  readonly columns?: readonly import('../mux/wire.ts').DataColumn[];
}

/**
 * 一个 dataset 的声明。
 *
 * `read` 必选、`subscribe` 可选：上游没有推送能力的源只实现 `read`，由宿主 hub 按
 * 地板轮询 —— 页面看到的仍是同一条 WS，不因此变成前端轮询。
 */
/** dataset 的投递语义；缺省 latest。 */
export type DatasetDelivery = 'latest' | 'journal';

export interface DatasetProvider {
  /** `<plugin>:<local>`，见 {@link isDatasetId}。 */
  readonly id: string;
  /**
   * 提供它的 npm 包名。与 venue manifest 的 `plugin` 同一个用途：provider 状态
   * 表按它把 dataset 归到包；没有它只是没有归属，不会被拒绝。
   */
  readonly plugin?: string;
  readonly title: LocalizedText;
  readonly description?: LocalizedText;
  /** 投递语义；缺省 latest。journal 用于日志/事件流（不合并、不丢中间帧）。 */
  readonly delivery?: DatasetDelivery;
  /** 只用于文档 / agent 自检；核心不解释。 */
  readonly params?: ActionArgsSchema;
  /** 返回 JSON 可序列化的载荷；核心在返回后盖 `asOf`。 */
  read(ctx: DatasetReadContext): Promise<unknown>;
  /** 上游自己推数据时实现；核心只负责 `stop()` 与 abort。 */
  subscribe?(
    ctx: DatasetSubscribeContext,
    emit: (data: unknown) => void,
  ): DatasetSubscription;
  /** 把 provider 的异常折成数据面码；返回 undefined 按 `upstream-error`。 */
  classifyError?(error: unknown): 'rate-limited' | 'not-covered' | 'unconfigured' | 'upstream-error' | undefined;
  /** 布局这类控制数据：无 5s 地板、无读缓存。 */
  readonly control?: true;
  /** 数据下限；核心取 `max(DATASET_FLOOR_MS, minIntervalMs ?? DATASET_FLOOR_MS)`，`control` 为 0。 */
  readonly minIntervalMs?: number;
  /**
   * 按订阅参数覆盖最小轮询间隔；返回 undefined 时用 `minIntervalMs`。
   *
   * quotes 用 `refreshSec` 把同一 dataset 的不同订阅折成不同节奏；核心仍会取
   * `DATASET_FLOOR_MS` 地板。
   */
  readonly minIntervalOf?: (params: Readonly<Record<string, unknown>>) => number | undefined;
  /** 读缓存 TTL，核心取 `max(DATASET_FLOOR_MS, cacheTtlMs ?? DATASET_FLOOR_MS)`。 */
  readonly cacheTtlMs?: number;
  /** 单份载荷上限，缺省 {@link DATASET_PAYLOAD_MAX_BYTES}。 */
  readonly maxBytes?: number;
  /** 现在读到的最新载荷版本；缺省 1。 */
  readonly current?: number;
  /**
   * 每个**声明过**的版本；缺省只有 `{ [current]: {} }`（形状 opaque）。
   * 声明过的版本是长期承诺：删版本只能换新 dataset id。
   */
  readonly versions?: Readonly<Record<number, DatasetVersionDeclaration>>;
  /**
   * 把 `current` 形状投影到旧版本。声明了 `current` 以外的版本时**必填**
   * （注册期校验）；宿主会在投影后再用目标版本的 schema 复验一次。
   */
  readonly project?: (data: unknown, toVersion: number) => unknown;
}

/** 注册表暴露给页面/agent 的 dataset 信息（provider 的可序列化投影）。 */
export interface DatasetInfo {
  readonly id: string;
  /** provider 现在读到的最新版本。 */
  readonly current: number;
  /** 承诺长期服务的全部版本（只增不减）。 */
  readonly versions: readonly number[];
  /** 每版本的 JSON Schema；`opaque` = 未声明形状。 */
  readonly schemas: 'opaque' | Readonly<Record<number, unknown>>;
  /** 每版本的展示列。 */
  readonly columns?: Readonly<Record<number, readonly import('../mux/wire.ts').DataColumn[]>>;
  /** 提供它的 npm 包名；老插件可能没有。 */
  readonly plugin?: string;
  readonly title: LocalizedText;
  readonly description?: LocalizedText;
  readonly params?: ActionArgsSchema;
  readonly control: boolean;
  /** 缺省 latest；老 provider 的投影可能没有。 */
  readonly delivery?: DatasetDelivery;
  readonly minIntervalMs: number;
  readonly hasSubscribe: boolean;
}

/** 一帧 dataset 数据。 */
export interface DatasetEvent {
  readonly data: unknown;
  /** 拿到它的时刻（epoch ms）；载荷自己带 `asOf` 也可以，卡片自行决定信哪个。 */
  readonly asOf: number;
  /** 上游这次没刷新成功、给的是旧数据 —— 不许把「旧」说成「新」。 */
  readonly stale?: true;
  /** 实际供数的 dataset id（场景选择层写入；直连 dataset 时可省略）。 */
  readonly source?: string;
  /** 发生了现场回退（场景选择层写入）。 */
  readonly degraded?: true;
  /**
   * 实际供数的载荷版本（mux `ack.version`；浏览器缓存据此丢弃升版前的帧）。
   *
   * 宿主回放落盘帧时不带它 —— 回放走的是宿主的版本校验，不需要把版本送到页面。
   */
  readonly version?: number;
}

/**
 * 把参数规范化成稳定的字符串，同时兼任参数校验。
 *
 * 递归排序对象键：同一份参数无论谁传、键序如何，都必须落成同一个 topic 键，否则
 * 「先看涨幅再看资金」与反过来会各拉一次上游。不是 JSON 的值（`undefined`、函数、
 * `Date`/`Map` 这类有自己序列化规则的对象）、超过 {@link DATASET_MAX_DEPTH} 层、
 * 或序列化后超过 {@link DATASET_PARAMS_MAX_BYTES} 都返回 undefined，由调用方拒绝。
 *
 * 根必须是普通对象（不是数组/标量）：参数契约就是 `Record<string, unknown>`，让这一份
 * 纯函数成为唯一判据，读路径与浏览器 store 才不用各写一遍。
 * @param value - 待规范化的参数（通常来自 wire，可能是任何东西）。
 * @returns 规范化 JSON 字符串；不可接受时为 undefined。
 */
export function canonicalParams(value: unknown): string | undefined {
  let canonical: string | undefined;
  try {
    // 根检查也必须在 try 里：被 revoke 的 Proxy 在 `getPrototypeOf` 就抛，
    // 那与 own getter 抛错是同一类输入，不能一个折成 undefined、另一个漏给调用方。
    if (!isPlainObject(value)) return undefined;
    canonical = canonicalize(value, 1);
  } catch {
    /*
     * 参数来自 wire：own getter / Proxy 这类值会在读键时抛。这个函数不能把异常漏给
     * 调用方（那边要把它折成 `bad-request`），所以宁可按「不可接受」处理。
     */
    return undefined;
  }
  if (canonical === undefined) return undefined;
  return utf8Length(canonical) > DATASET_PARAMS_MAX_BYTES ? undefined : canonical;
}

/**
 * dataset 的 topic 键：`workspace\0via\0dataset\0canonicalParams`。
 *
 * 与 `stream.ts` 的 `streamTopicKey` 同一条纪律：页面 id、WS 请求 id 都不进键，
 * 两个卡片要同一份数据就必须命中同一个 topic。`via` 必须进键：scene id 允许两段，
 * 与 dataset id 同形，`market:global` 的同名两者不能共用一条上游或一行快照。
 * @param workspace - 工作区；缺省 = 全局（空串段，与市场 topic 的拼法一致）。
 * @param dataset - dataset id，或（`via` 为 scene 时）场景 id。
 * @param params - 参数；非法时用哨兵段，绝不与空参数落成同一个键。
 * @param via - 来源；缺省 `dataset`。
 * @returns 稳定的 topic 键。
 */
export function datasetTopicKey(
  workspace: string | undefined,
  dataset: string,
  params: unknown,
  via: DatasetVia = 'dataset',
): string {
  /*
   * 「没传参数」有三种写法（缺省 / null / {}）：topic 键是**合并身份**，它们必须是同一个
   * 键，否则布局 dataset 会因为调用方写法不同各开一条上游。校验仍归 canonicalParams
   * （它对 undefined/null 保持严格）。
   *
   * 有值但不是 JSON 对象时给 `\u0001` 哨兵而不是 `{}`：坏身份不该悄悄与合法身份合并
   * （同 streamTopicKey 的 incomplete 段）。
   */
  const normalized = params === undefined || params === null ? {} : params;
  return [workspace ?? '', via, dataset, canonicalParams(normalized) ?? '\u0001invalid'].join('\u0000');
}

/**
 * 把 provider 抛出的异常折成客户端错误码。
 *
 * 刻意只读 `code` 字段而**不做 `instanceof`**：shared 层不能 import host 的
 * `FeedError`，而子插件本来也拿不到同一个类实例（不能 value-import 核心）。
 *
 * 用 `switch` 而不是 `map[code]` 查表：后者会走原型链，`__proto__` / `constructor` /
 * `toString` 返回的是原型上的东西而不是错误码。未知（含原型键）一律 `upstream-error`。
 * `code` 的 getter 本身也可能抛，同样折成未知。
 * @param error - provider 抛出的任何东西。
 * @returns 客户端码；未知异常按 `upstream-error`。
 */
export function datasetErrorOf(error: unknown): DataErrorCode {
  let code: string | undefined;
  try {
    code = providerCodeOf(error);
  } catch {
    return 'upstream-error';
  }
  switch (code) {
    case 'bad-args':
    case 'cancelled':
      return 'bad-request';
    case 'not-covered':
    case 'rate-limited':
    case 'unconfigured':
    case 'upstream-error':
      return code;
    default:
      return 'upstream-error';
  }
}

/** 结构化读取 `error.code`；不是字符串就当没有。 */
function providerCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const code: unknown = (error as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/** 普通对象：字面量/`Object.create(null)`/`JSON.parse` 的结果，不含类实例。 */
function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 递归规范化。
 * @param value - 当前值。
 * @param depth - 当前容器层数（根容器为 1）。
 * @returns 稳定 JSON 片段；不可接受时为 undefined。
 */
function canonicalize(value: unknown, depth: number): string | undefined {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      // NaN/Infinity 的 JSON.stringify 是 null：把「不是数」写成 null 会让两份不同的
      // 参数落成同一个键，所以直接拒。
      return Number.isFinite(value) ? JSON.stringify(value) : undefined;
    case 'object':
      break;
    default:
      // undefined / function / symbol / bigint 都不是 JSON。
      return undefined;
  }
  if (depth > DATASET_MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (const item of value) {
      const canonical = canonicalize(item, depth + 1);
      if (canonical === undefined) return undefined;
      items.push(canonical);
    }
    return `[${items.join(',')}]`;
  }
  /*
   * 只接受普通对象：`Date` 序列化成字符串、`Map`/`Set` 序列化成 `{}`，同一个逻辑参数
   * 会因持有者的类型落成两种键。
   */
  if (!isPlainObject(value)) return undefined;
  const keys = Object.keys(value).sort();
  const fields: string[] = [];
  for (const key of keys) {
    const canonical = canonicalize(value[key], depth + 1);
    if (canonical === undefined) return undefined;
    fields.push(`${JSON.stringify(key)}:${canonical}`);
  }
  return `{${fields.join(',')}}`;
}

/** UTF-8 字节数：上限叫 BYTES，就不能拿 UTF-16 码元数冒充。 */
const textEncoder = new TextEncoder();

/**
 * 一段文本的 UTF-8 字节数。
 * @param text - 任意字符串。
 * @returns 字节数。
 */
function utf8Length(text: string): number {
  return textEncoder.encode(text).byteLength;
}
