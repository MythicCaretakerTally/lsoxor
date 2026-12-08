// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * outbox 的双半契约：给用户推送的消息、推送输入与订阅事件。
 *
 * 宿主是唯一写入方；浏览器只做两级缓存与展示。发布方（schedule、图表）只管把
 * 已经写好的 title/body 交出去，不在渲染时查语言服务。
 *
 * @module dsh-invest/shared/invest/outbox
 */

/** 消息来源。 */
export type OutboxKind = 'price-alert' | 'event-alert' | 'chart-alert' | 'system';

/** 消息的语气。只影响图标与 toast，不影响排序。 */
export type OutboxSeverity = 'info' | 'success' | 'warning' | 'error';

/** 消息指向的结构化对象；不解析任何 id 字符串。 */
export interface OutboxMessageRefs {
  readonly venue?: string;
  readonly ticker?: string;
  readonly market?: string;
  readonly name?: string;
  readonly alertId?: string;
  readonly hitId?: string;
  readonly taskId?: string;
  readonly chartSlug?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  readonly url?: string;
}

/** 一条已落库的消息。 */
export interface OutboxMessage {
  readonly id: string;
  readonly kind: OutboxKind;
  readonly severity: OutboxSeverity;
  readonly title: string;
  readonly body?: string;
  /** 消息发生的时刻（ISO）。 */
  readonly at: string;
  /** 已读时刻（ISO）；缺席 = 未读。 */
  readonly readAt?: string;
  readonly source?: string;
  readonly refs?: OutboxMessageRefs;
  readonly dedupeKey?: string;
}

/** 发布输入。`id` / `at` / `readAt` 只用于浏览器本地先写后补发。 */
export interface OutboxMessageInput {
  readonly id?: string;
  readonly kind: OutboxKind;
  readonly severity?: OutboxSeverity;
  readonly title: string;
  readonly body?: string;
  readonly at?: string;
  readonly readAt?: string;
  readonly source?: string;
  readonly refs?: OutboxMessageRefs;
  readonly dedupeKey?: string;
}

/** 一次列表读取。 */
export interface OutboxListResult {
  readonly items: readonly OutboxMessage[];
  readonly unread: number;
}

/** 一次已读提交。 */
export interface OutboxReadResult {
  readonly updated: number;
  readonly unread: number;
}

/** outbox 的实时事件。 */
export type OutboxEvent =
  | { readonly type: 'message'; readonly message: OutboxMessage }
  | { readonly type: 'read'; readonly ids?: readonly string[]; readonly all?: boolean; readonly readAt: string };

/** 宿主服务面。 */
export interface InvestOutboxService {
  /** 落一条消息；同 id / 同 dedupeKey 幂等返回已有消息。 */
  push(input: OutboxMessageInput): OutboxMessage;
  /** 读最近的消息与未读数。 */
  list(options?: { readonly limit?: number }): OutboxListResult;
  /** 标记单条或全部已读。 */
  markRead(ids: readonly string[] | 'all'): OutboxReadResult;
  /** 当前未读数。 */
  unread(): number;
  /** 订阅新消息与读状态；返回退订。 */
  subscribe(listener: (event: OutboxEvent) => void): () => void;
}

/** 一条消息最多保留多少字符。 */
export const OUTBOX_TITLE_MAX = 200;
export const OUTBOX_BODY_MAX = 2_000;
/** 宿主保留上限。 */
export const OUTBOX_HOST_LIMIT = 500;
/** 浏览器保留上限。 */
export const OUTBOX_CLIENT_LIMIT = 300;

/** 所有消息类型，宿主校验用。 */
export const OUTBOX_KINDS: readonly OutboxKind[] = ['price-alert', 'event-alert', 'chart-alert', 'system'];

/** 所有语气。 */
export const OUTBOX_SEVERITIES: readonly OutboxSeverity[] = ['info', 'success', 'warning', 'error'];

/**
 * 判断一个值是不是 outbox 消息。
 *
 * 只做形状级校验：`id` / `title` / `at` 必须存在，`kind` / `severity` 在枚举里；
 * 其余字段按需读取。浏览器读 HTTP 响应与 IndexedDB 行都经过它。
 * @param value - 待校验的值。
 * @returns 是消息时为 true。
 */
export function isOutboxMessage(value: unknown): value is OutboxMessage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (typeof record['id'] !== 'string' || record['id'] === '') return false;
  if (typeof record['title'] !== 'string' || record['title'] === '') return false;
  if (typeof record['at'] !== 'string' || !Number.isFinite(Date.parse(record['at']))) return false;
  if (!(OUTBOX_KINDS as readonly string[]).includes(String(record['kind']))) return false;
  if (!(OUTBOX_SEVERITIES as readonly string[]).includes(String(record['severity']))) return false;
  if (record['readAt'] !== undefined && (typeof record['readAt'] !== 'string' || !Number.isFinite(Date.parse(record['readAt'])))) return false;
  return true;
}
