// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 前端订阅平面（mux）的线协议：双半共享的帧类型与解析。
 *
 * 三套旧协议（动作 `ch`、行情 `op`、详情 `topic`）合并成一个判别式。这里只有
 * **形状**与**解析**，没有任何定时器、连接或业务：宿主与浏览器各自读同一份定义，
 * 所以不存在「两个半对同一帧有不同理解」这种只在线上出现的错。
 *
 * 解析一律**不信任**输入：看不懂就返回 `undefined`，由调用方计数并丢弃。
 * 只有两件事值得断连接（宿主侧判定）：未 `hello` 就 `sub`；id 空间违规
 * （`<kind>:` 前缀与 `kind` 不符，或同一连接重复 `id`）。
 *
 * @module dsh-invest/shared/mux/wire
 */

import type { LocalizedText } from '../locale.ts';
import type { MuxLimits } from './limits.ts';

/** 唯一的升级路径。 */
export const MUX_PATH = '/dsh-invest/mux';

/** 核心内建的订阅种类。provider 不能新增 kind；它的扩展点是 dataset。 */
export const KIND_IDS = [
  'bars',
  'orderbook',
  'ticker',
  'trades',
  'markPrice',
  'fundingRate',
  'liquidations',
  'bidsAsks',
  'balance',
  'orders',
  'positions',
  'myTrades',
  'dataset',
  'detail',
  'exec-view',
  'exec-journal',
  'exec-equity',
  'quotes',
  'portfolios',
  'watchlist',
  'catalog',
  'alerts',
  'outbox',
] as const;

/** 一种订阅。 */
export type KindId = (typeof KIND_IDS)[number];

/**
 * 判断一个值是不是已知的 kind。
 * @param value - 待判定的值。
 * @returns 是 `KindId` 时为 true。
 */
export function isKindId(value: unknown): value is KindId {
  return typeof value === 'string' && (KIND_IDS as readonly string[]).includes(value);
}

/**
 * 从订阅 id 里取出它声明的 kind。
 *
 * id 由客户端铸造，格式固定为 `<kind>:<任意非空串>`。前缀是**结构**约束而不是
 * 命名约定：W2 的 `m`/`d` 前缀撞号（`data-stream.ts:7-9`）说明靠调用方自觉的
 * id 一定会撞。
 * @param id - 订阅 id。
 * @returns 前缀对应的 kind；前缀不认识时 undefined。
 */
export function kindOfSubId(id: string): KindId | undefined {
  const at = id.indexOf(':');
  if (at <= 0 || at === id.length - 1) return undefined;
  const head = id.slice(0, at);
  return isKindId(head) ? head : undefined;
}

/**
 * 造一个订阅 id。
 * @param kind - 订阅种类。
 * @param suffix - 后缀（通常是随机串）。
 * @returns `<kind>:<suffix>`。
 */
export function subIdOf(kind: KindId, suffix: string): string {
  return `${kind}:${suffix}`;
}

/** 一条连接自己的能力声明（`ready.kinds` 的一项）。 */
export interface KindInfo {
  readonly id: KindId;
  readonly title: LocalizedText;
  /** `structured` = 结构化身份（venue/ticker/…）；`params` = 参数对象（dataset）。 */
  readonly key: 'structured' | 'params';
  readonly delivery: 'latest' | 'journal';
  readonly version: number;
}

/** 表格类 dataset 的一列（展示元数据；结构在 JSON Schema 里）。 */
export interface DataColumn {
  readonly key: string;
  readonly label: LocalizedText;
  readonly type: 'string' | 'number' | 'percent' | 'time' | 'currency' | 'boolean';
  readonly unit?: string;
}

/** 客户端自己造的 mux 错误码（业务错误码由上层域给，原样透传）。 */
export type MuxErrorCode =
  | 'unsupported'
  | 'bad-args'
  | 'too-many-subscriptions'
  | 'frame-too-large'
  | 'subscription-overflow'
  | 'schema-version-unsupported'
  | 'dataset-invalid'
  | 'not-implemented'
  | 'internal';

/** 浏览器 → 宿主。 */
export type ClientFrame =
  | {
      readonly ch: 'hello';
      readonly protocol: number;
      readonly sessionId?: string;
      /** 页面产物的构建标记，用于人眼对照；不参与路由。 */
      readonly revision: string;
      /** 本页关心的 kind；只是提示，宿主仍按 `sub` 授权。 */
      readonly wants?: readonly KindId[];
    }
  | {
      readonly ch: 'sub';
      readonly id: string;
      readonly kind: KindId;
      readonly key: unknown;
      /** 只对 dataset 有意义：应用层钉住的载荷版本。 */
      readonly schemaVersion?: number;
      /**
       * 订阅所属的工作区（页面当下的绑定）。
       *
       * `page.workspace` 是连接级兜底，可能晚于首条订阅；订阅自己带一份，
       * 宿主才能在建连那一刻选对代理与分片。
       */
      readonly workspace?: string;
      /**
       * 页面此刻是否可见（缺省 true）。
       *
       * 同一个 id 再发一次 `sub`（kind 相同）表示**只更新这个标记**，不是重复订阅：
       * 页面隐藏时宿主停止投递（latest 只留最后一帧，journal 有界缓冲），恢复时
       * 补一帧 `replay` 或按序补发。见 §18 与 D-65。
       */
      readonly active?: boolean;
    }
  | { readonly ch: 'unsub'; readonly id: string }
  | { readonly ch: 'refresh'; readonly id: string }
  /**
   * 存活探测。
   *
   * 不用 `refresh` 顶替:那条只对实现了 `refresh` 的 kind 有效 —— 安静的 catalog
   * 订阅上它什么都不做,浏览器侧就会把一条好连接判死。`ping` 宿主必回 `pong`,
   * 也不打扰任何上游。
   */
  | { readonly ch: 'ping' }
  | { readonly ch: 'res'; readonly id: string; readonly ok: true; readonly result: unknown }
  | {
      readonly ch: 'res';
      readonly id: string;
      readonly ok: false;
      readonly code: string;
      readonly message: string;
    }
  /**
   * 页面就绪（原动作通道 W1 的 `ready`）。
   *
   * 与宿主 → 浏览器的 `ready` 方向相反、内容不同：那条是能力发现，这条是
   * 「这一页现在画着什么」——宿主据此挑动作的落点、判 `superseded`。
   * `sessionId` 是页面此刻的绑定，可能晚于 `hello`（侧栏在 socket 之后才渲染）。
   */
  | {
      readonly ch: 'page';
      readonly path: string;
      readonly paths: readonly string[];
      readonly actions: readonly unknown[];
      /** 本页注册的图表引擎；旧客户端没有这一项。 */
      readonly indicatorEngines: readonly unknown[];
      /** 本页的接管代号；同会话里大的接管小的。 */
      readonly epoch: number;
      /** `false` = 页面卸载（原 W1 的 `not-ready`）；缺省即就绪。 */
      readonly ready?: boolean;
      /**
       * 本页绑定的会话与工作区（原 W1 `ready` 的两个字段）。
       *
       * 与 `hello.sessionId` 分工不同：hello 说的是「这条 socket 属于哪个会话」，
       * 这里是「这一页画的是哪个会话的界面」—— 它们可以不同，路由必须用后者。
       */
      readonly sessionId?: string;
      readonly workspace?: string;
    };

/** 宿主 → 浏览器：UI 通知（原动作通道的一部分）。 */
export type HostEvent =
  | { readonly ch: 'evt'; readonly topic: 'navigate'; readonly path: string; readonly sessionId?: string }
  | { readonly ch: 'evt'; readonly topic: 'display'; readonly action: string }
  | {
      readonly ch: 'evt';
      readonly topic: 'view';
      readonly kind: string;
      readonly params?: Readonly<Record<string, unknown>>;
      readonly title?: string;
      readonly sessionId?: string;
    }
  /**
   * 本页已被同一会话里更新的页面接管：转只读。
   *
   * 既不是 `err`（订阅没坏）也不是断连（旧页面仍要继续收行情），所以它必须在
   * `evt` 里 —— 见 D-60。
   */
  | { readonly ch: 'evt'; readonly topic: 'superseded'; readonly sessionId?: string };

/** `notify()` 接受的载荷：去掉判别式 `ch`。 */
export type HostEventPayload =
  | Omit<Extract<HostEvent, { ch: 'evt'; topic: 'navigate' }>, 'ch'>
  | Omit<Extract<HostEvent, { ch: 'evt'; topic: 'display' }>, 'ch'>
  | Omit<Extract<HostEvent, { ch: 'evt'; topic: 'view' }>, 'ch'>
  | Omit<Extract<HostEvent, { ch: 'evt'; topic: 'superseded' }>, 'ch'>;

/** 宿主 → 浏览器。 */
export type HostFrame =
  | {
      readonly ch: 'ready';
      readonly protocol: number;
      readonly epoch: number;
      readonly kinds: readonly KindInfo[];
      readonly limits: MuxLimits;
    }
  | {
      readonly ch: 'ack';
      readonly id: string;
      readonly mode: 'stream' | 'poll';
      /** 宿主实际服务的 dataset 版本；必须等于请求的 `schemaVersion`。 */
      readonly version?: number;
      readonly intervalMs?: number;
      readonly resumedFrom?: number;
    }
  | {
      readonly ch: 'frame';
      readonly id: string;
      /** 该订阅内的单调序号；`latest` 可以跳号。 */
      readonly seq: number;
      readonly payload: unknown;
      readonly asOf?: number;
      /** 上游这次没刷新成功。 */
      readonly stale?: true;
      /** 重连后补发的缓存值（不等于 `stale`）。 */
      readonly replay?: true;
      /** 实际供数的 dataset id（场景选择层写入；直连 dataset 时可省略）。 */
      readonly source?: string;
      /** 发生了现场回退（场景选择层写入）。 */
      readonly degraded?: true;
    }
  | { readonly ch: 'status'; readonly id?: string; readonly state: 'live' | 'retrying' | 'down' }
  /** 对 `ping` 的应答:只为让浏览器侧知道这条连接还活着。 */
  | { readonly ch: 'pong' }
  | {
      readonly ch: 'err';
      readonly id?: string;
      readonly code: string;
      readonly message: string;
      readonly retryable?: true;
      readonly details?: Readonly<Record<string, unknown>>;
    }
  | {
      readonly ch: 'req';
      readonly id: string;
      readonly action: string;
      readonly args: unknown;
      readonly deadlineMs?: number;
    }
  | HostEvent;

/** 普通对象（不含 null / 数组）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 非空字符串。 */
function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/** 可选正整数字段：缺席 → undefined；在但不是正整数 → null（畸形）。 */
function optionalPositiveInt(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** 可选布尔标记（只认 `true`）；缺席 → undefined。 */
function optionalTrue(value: unknown): true | undefined {
  return value === true ? true : undefined;
}

/** 可选字符串字段：缺席 → undefined；在但不是非空字符串 → null。 */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  return isText(value) ? value : null;
}

/** 解析一条客户端帧。 */
function parseHello(value: Record<string, unknown>): ClientFrame | undefined {
  const sessionId = optionalText(value.sessionId);
  if (sessionId === null) return undefined;
  if (typeof value.protocol !== 'number' || !Number.isFinite(value.protocol)) return undefined;
  if (!isText(value.revision)) return undefined;
  const wants = value.wants;
  if (wants !== undefined && (!Array.isArray(wants) || !wants.every(isKindId))) return undefined;
  return {
    ch: 'hello',
    protocol: value.protocol,
    revision: value.revision,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(wants === undefined ? {} : { wants: [...wants] as KindId[] }),
  };
}

/** 解析 `sub`。id 前缀与 `kind` 是否一致由宿主判定（要回 `err`），这里只校验形状。 */
function parseSub(value: Record<string, unknown>): ClientFrame | undefined {
  if (!isText(value.id)) return undefined;
  if (!isKindId(value.kind)) return undefined;
  const schemaVersion = optionalPositiveInt(value.schemaVersion);
  const workspace = optionalText(value.workspace);
  const active = value.active;
  if (active !== undefined && typeof active !== 'boolean') return undefined;
  if (schemaVersion === null || workspace === null) return undefined;
  return {
    ch: 'sub',
    id: value.id,
    kind: value.kind,
    key: value.key,
    ...(schemaVersion === undefined ? {} : { schemaVersion }),
    ...(workspace === undefined ? {} : { workspace }),
    ...(active === undefined ? {} : { active }),
  };
}

/** 解析 `res`（对宿主 `req` 的应答）。 */
function parseReply(value: Record<string, unknown>): ClientFrame | undefined {
  if (!isText(value.id)) return undefined;
  if (value.ok === true) {
    return { ch: 'res', id: value.id, ok: true, result: value.result };
  }
  if (value.ok === false && isText(value.code) && typeof value.message === 'string') {
    return { ch: 'res', id: value.id, ok: false, code: value.code, message: value.message };
  }
  return undefined;
}

/** 解析 `page`（页面就绪账本）。旧客户端不发这条，所以解析失败只丢一帧。 */
function parsePage(value: Record<string, unknown>): ClientFrame | undefined {
  if (!isText(value.path)) return undefined;
  if (typeof value.epoch !== 'number' || !Number.isFinite(value.epoch)) return undefined;
  const paths = value.paths;
  const actions = value.actions;
  const indicatorEngines = value.indicatorEngines;
  if (paths !== undefined && (!Array.isArray(paths) || !paths.every(isText))) return undefined;
  if (actions !== undefined && !Array.isArray(actions)) return undefined;
  if (indicatorEngines !== undefined && !Array.isArray(indicatorEngines)) return undefined;
  if (value.ready !== undefined && typeof value.ready !== 'boolean') return undefined;
  const sessionId = optionalText(value.sessionId);
  const workspace = optionalText(value.workspace);
  if (sessionId === null || workspace === null) return undefined;
  return {
    ch: 'page',
    path: value.path,
    paths: (paths ?? []) as string[],
    actions: (actions ?? []) as unknown[],
    indicatorEngines: (indicatorEngines ?? []) as unknown[],
    epoch: value.epoch,
    ...(value.ready === false ? { ready: false as const } : {}),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(workspace === undefined ? {} : { workspace }),
  };
}

/**
 * 解析一条客户端帧。
 * @param text - socket 上的完整文本。
 * @returns 认识的帧；非法 JSON、未知 `ch` 或形状不对时 undefined（调用方计数并丢弃）。
 */export function parseClientFrame(text: string): ClientFrame | undefined {
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(decoded)) return undefined;
  switch (decoded.ch) {
    case 'hello':
      return parseHello(decoded);
    case 'sub':
      return parseSub(decoded);
    case 'unsub':
    case 'refresh':
      return isText(decoded.id) ? { ch: decoded.ch, id: decoded.id } : undefined;
    case 'ping':
      return { ch: 'ping' };
    case 'res':
      return parseReply(decoded);
    case 'page':
      return parsePage(decoded);
    default:
      return undefined;
  }
}

/** 解析目录里的 kind 项。 */
function parseKindInfo(value: unknown): KindInfo | undefined {
  if (!isRecord(value)) return undefined;
  if (!isKindId(value.id)) return undefined;
  if (!isLocalizedText(value.title)) return undefined;
  if (value.key !== 'structured' && value.key !== 'params') return undefined;
  if (value.delivery !== 'latest' && value.delivery !== 'journal') return undefined;
  if (typeof value.version !== 'number' || !Number.isFinite(value.version)) return undefined;
  return {
    id: value.id,
    title: value.title,
    key: value.key,
    delivery: value.delivery,
    version: value.version,
  };
}

/** 双语文本。 */
function isLocalizedText(value: unknown): value is LocalizedText {
  return isRecord(value) && isText(value.zh) && isText(value.en);
}

/** 解析 `ready`。 */
function parseReady(value: Record<string, unknown>): HostFrame | undefined {
  if (typeof value.protocol !== 'number' || !Number.isFinite(value.protocol)) return undefined;
  if (typeof value.epoch !== 'number' || !Number.isFinite(value.epoch)) return undefined;
  if (!Array.isArray(value.kinds)) return undefined;
  if (!isRecord(value.limits)) return undefined;
  const kinds: KindInfo[] = [];
  for (const item of value.kinds) {
    const kind = parseKindInfo(item);
    if (kind === undefined) return undefined;
    kinds.push(kind);
  }
  return {
    ch: 'ready',
    protocol: value.protocol,
    epoch: value.epoch,
    kinds,
    limits: value.limits as unknown as MuxLimits,
  };
}

/** 解析 `ack`。 */
function parseAck(value: Record<string, unknown>): HostFrame | undefined {
  if (!isText(value.id)) return undefined;
  if (value.mode !== 'stream' && value.mode !== 'poll') return undefined;
  const version = optionalPositiveInt(value.version);
  const intervalMs = optionalPositiveInt(value.intervalMs);
  const resumedFrom = optionalPositiveInt(value.resumedFrom);
  if (version === null || intervalMs === null || resumedFrom === null) return undefined;
  return {
    ch: 'ack',
    id: value.id,
    mode: value.mode,
    ...(version === undefined ? {} : { version }),
    ...(intervalMs === undefined ? {} : { intervalMs }),
    ...(resumedFrom === undefined ? {} : { resumedFrom }),
  };
}

/** 解析 `frame`。 */
function parseFrame(value: Record<string, unknown>): HostFrame | undefined {
  if (!isText(value.id)) return undefined;
  if (typeof value.seq !== 'number' || !Number.isFinite(value.seq)) return undefined;
  const asOf = value.asOf;
  if (asOf !== undefined && (typeof asOf !== 'number' || !Number.isFinite(asOf))) return undefined;
  return {
    ch: 'frame',
    id: value.id,
    seq: value.seq,
    payload: value.payload,
    ...(asOf === undefined ? {} : { asOf }),
    ...(optionalTrue(value.stale) === true ? { stale: true as const } : {}),
    ...(optionalTrue(value.replay) === true ? { replay: true as const } : {}),
    ...(typeof value.source === 'string' && value.source !== '' ? { source: value.source } : {}),
    ...(optionalTrue(value.degraded) === true ? { degraded: true as const } : {}),
  };
}

/** 解析 `status`。 */
function parseStatus(value: Record<string, unknown>): HostFrame | undefined {
  if (value.state !== 'live' && value.state !== 'retrying' && value.state !== 'down') return undefined;
  const id = optionalText(value.id);
  if (id === null) return undefined;
  return { ch: 'status', state: value.state, ...(id === undefined ? {} : { id }) };
}

/** 解析 `err`。 */
function parseError(value: Record<string, unknown>): HostFrame | undefined {
  if (!isText(value.code) || typeof value.message !== 'string') return undefined;
  const id = optionalText(value.id);
  if (id === null) return undefined;
  const details = value.details;
  if (details !== undefined && !isRecord(details)) return undefined;
  return {
    ch: 'err',
    code: value.code,
    message: value.message,
    ...(id === undefined ? {} : { id }),
    ...(optionalTrue(value.retryable) === true ? { retryable: true as const } : {}),
    ...(details === undefined ? {} : { details }),
  };
}

/** 解析 `req`。 */
function parseRequest(value: Record<string, unknown>): HostFrame | undefined {
  if (!isText(value.id) || !isText(value.action)) return undefined;
  const deadlineMs = optionalPositiveInt(value.deadlineMs);
  if (deadlineMs === null) return undefined;
  return {
    ch: 'req',
    id: value.id,
    action: value.action,
    args: value.args,
    ...(deadlineMs === undefined ? {} : { deadlineMs }),
  };
}

/** 解析 `evt`。 */
function parseEvent(value: Record<string, unknown>): HostFrame | undefined {
  if (value.topic === 'navigate') {
    if (!isText(value.path)) return undefined;
    const sessionId = optionalText(value.sessionId);
    if (sessionId === null) return undefined;
    return {
      ch: 'evt',
      topic: 'navigate',
      path: value.path,
      ...(sessionId === undefined ? {} : { sessionId }),
    };
  }
  if (value.topic === 'display') {
    return isText(value.action) ? { ch: 'evt', topic: 'display', action: value.action } : undefined;
  }
  if (value.topic === 'view') {
    if (!isText(value.kind)) return undefined;
    const params = value.params;
    if (params !== undefined && !isRecord(params)) return undefined;
    const title = optionalText(value.title);
    const sessionId = optionalText(value.sessionId);
    if (title === null || sessionId === null) return undefined;
    return {
      ch: 'evt',
      topic: 'view',
      kind: value.kind,
      ...(params === undefined ? {} : { params }),
      ...(title === undefined ? {} : { title }),
      ...(sessionId === undefined ? {} : { sessionId }),
    };
  }
  return undefined;
}

/**
 * 解析一条宿主帧（浏览器侧）。
 * @param text - socket 上的完整文本。
 * @returns 认识的帧；非法 JSON 或形状不对时 undefined。
 */
export function parseHostFrame(text: string): HostFrame | undefined {
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(decoded)) return undefined;
  switch (decoded.ch) {
    case 'ready':
      return parseReady(decoded);
    case 'ack':
      return parseAck(decoded);
    case 'frame':
      return parseFrame(decoded);
    case 'status':
      return parseStatus(decoded);
    case 'pong':
      return { ch: 'pong' };
    case 'err':
      return parseError(decoded);
    case 'req':
      return parseRequest(decoded);
    case 'evt':
      return parseEvent(decoded);
    default:
      return undefined;
  }
}

/**
 * 序列化一条客户端帧。
 * @param frame - 帧。
 * @returns JSON 文本。
 */
export function serializeClientFrame(frame: ClientFrame): string {
  return JSON.stringify(frame);
}

/**
 * 序列化一条宿主帧。
 * @param frame - 帧。
 * @returns JSON 文本。
 */
export function serializeHostFrame(frame: HostFrame): string {
  return JSON.stringify(frame);
}
