// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 价格预警的持久化契约：定义、命中、运行时状态视图。
 *
 * `alerts` 只存用户定义与 `enabled`；`lastBarAt` 之类的运行时状态不落盘（见
 * `PriceAlertStatusView`）。价格判定只认已收盘 K 线的 close。
 *
 * @module dsh-invest-schedule/shared/price-alert
 */

import { z } from 'zod';
import { INSTANT_RE } from './schedule.ts';
import {
  agentSessionIdsSchema,
  deliveryTargetResultSchema,
  legacyDeliverySchema,
  normalizeAgentSessionIds,
} from './delivery.ts';

/** 价格预警支持的五档规范周期；输入还接受 Vela 写法，落盘统一成这里的写法。 */
export const PRICE_ALERT_TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h'] as const;

/** 一个周期。 */
export type PriceAlertTimeframe = (typeof PRICE_ALERT_TIMEFRAMES)[number];

const PRICE_ALERT_MINUTES: Readonly<Record<string, PriceAlertTimeframe>> = Object.freeze({
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
});

function timeframeOfMinutes(minutes: number): PriceAlertTimeframe | undefined {
  if (minutes === 1) return '1m';
  if (minutes === 5) return '5m';
  if (minutes === 15) return '15m';
  if (minutes === 30) return '30m';
  if (minutes === 60) return '1h';
  return undefined;
}

/**
 * 把契约周期写法折成价格预警支持的规范周期。
 *
 * 这里**不 value-import 核心**（schedule 包只依赖核心类型），所以按契约的固定
 * 单位语法收窄：N+单位（`1m` / `5m` / `60m` / `1h`）、Vela 裸分钟（`5` / `60`）、
 * 单字母 `h`/`H`，以及等价秒数（`60s` → `1m`）。月、日、年、tick 不在预警档位里。
 */
export function normalizePriceAlertTimeframe(value: string): PriceAlertTimeframe | undefined {
  const text = value.trim();
  if (text === '') return undefined;
  if (text === 'h' || text === 'H') return '1h';
  const direct = PRICE_ALERT_MINUTES[text];
  if (direct !== undefined) return direct;
  const bare = /^\d+$/.exec(text);
  if (bare !== null) return timeframeOfMinutes(Number(text));
  const match = /^(\d+)\s*([sSmhH])$/.exec(text);
  if (match === null) return undefined;
  const count = Number(match[1]);
  if (!Number.isSafeInteger(count) || count <= 0) return undefined;
  const unit = match[2]!;
  if (unit === 's' || unit === 'S') {
    return count % 60 === 0 ? timeframeOfMinutes(count / 60) : undefined;
  }
  if (unit === 'm') return timeframeOfMinutes(count);
  return timeframeOfMinutes(count * 60);
}

const priceAlertTimeframeSchema = z.preprocess(
  (value) => (typeof value === 'string' ? normalizePriceAlertTimeframe(value) ?? value : value),
  z.enum(PRICE_ALERT_TIMEFRAMES),
);

const instant = z.string().regex(INSTANT_RE, 'expected a canonical millisecond UTC instant');

function text(max: number): z.ZodString {
  return z.string().min(1).max(max);
}

/** 来源的双语显示名（创建时快照，不靠 showToast 时再查 sources）。 */
const venueLabelSchema = z.object({
  zh: text(80),
  en: text(80),
}).strict();

/** 一条规则。 */
export const priceAlertRuleSchema = z.object({
  venue: text(64),
  ticker: text(128),
  timeframe: priceAlertTimeframeSchema,
  direction: z.enum(['above', 'below']),
  level: z.number().finite().positive(),
  /** 创建时从标的/来源带上的结构化元数据；老记录可缺席。 */
  assetClass: text(32).optional(),
  marketType: text(32).optional(),
  venueLabel: venueLabelSchema.optional(),
}).strict();

/** 规则。 */
export type PriceAlertRule = z.infer<typeof priceAlertRuleSchema>;

/** 新建/编辑的 spec。 */
export const priceAlertSpecSchema = z.object({
  title: text(120),
  rule: priceAlertRuleSchema,
  /** 投递目标；空数组表示只记录命中。 */
  agentSessionIds: agentSessionIdsSchema.optional(),
  workspace: text(1024).optional(),
  locale: z.enum(['zh', 'en']).optional(),
  /** 仅用于解码旧记录；新写入只产生 agentSessionIds。 */
  delivery: z.enum(['inbox', 'host']).optional(),
  sessionId: text(256).optional(),
}).strict();

/** spec。 */
export type PriceAlertSpec = z.infer<typeof priceAlertSpecSchema>;

/**
 * 预警的投递目标。
 * @param spec - 预警 spec 或记录。
 * @returns 去重后的目标列表；旧记录按 delivery + sessionId 归一。
 */
export function priceTargetsOf(
  spec: Pick<PriceAlertSpec, 'agentSessionIds' | 'delivery' | 'sessionId'>,
): string[] {
  if (spec.agentSessionIds !== undefined) return normalizeAgentSessionIds(spec.agentSessionIds);
  return spec.delivery === 'host' && spec.sessionId !== undefined && spec.sessionId !== ''
    ? [spec.sessionId]
    : [];
}

/** `alerts` 表的一条记录：定义 + 用户意图。 */
export const priceAlertRecordSchema = priceAlertSpecSchema.extend({
  id: text(256),
  /** true = 盯，false = 暂停。运行期状态不在这里。 */
  enabled: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
}).strict();

/** 一条预警定义。 */
export type PriceAlertRecord = z.infer<typeof priceAlertRecordSchema>;

/** 一条命中。 */
export const priceHitSchema = z.object({
  id: text(256),
  alertId: text(256),
  occurrenceKey: text(512),
  barAt: instant,
  price: z.number().finite(),
  level: z.number().finite(),
  direction: z.enum(['above', 'below']),
  timeframe: priceAlertTimeframeSchema,
  /** 每个目标会话的投递结果；空数组表示只记录命中。 */
  deliveries: z.array(deliveryTargetResultSchema).max(16).optional(),
  /** 旧命中记录的解码字段；新命中只写 deliveries。 */
  delivery: legacyDeliverySchema.optional(),
  deliveryRef: text(256).optional(),
  deliveryError: z.string().max(2_000).optional(),
  createdAt: instant,
}).strict();

/** 命中。 */
export type PriceHit = z.infer<typeof priceHitSchema>;

/** 运行时状态（不落盘）。 */
export interface PriceAlertStatusView {
  readonly alertId: string;
  readonly state: 'starting' | 'active' | 'error' | 'disabled';
  readonly transport?: 'websocket' | 'polling' | 'connecting';
  readonly lastBarAt?: string;
  readonly lastClose?: number;
  readonly lastError?: string;
  readonly attempts: number;
  readonly retryAt?: string;
}

/** 列表/详情行：定义 + 运行时状态 + 最近命中。 */
export interface PriceAlertView {
  readonly record: PriceAlertRecord;
  readonly status: PriceAlertStatusView;
  readonly lastEvent?: PriceHit;
}

/** 详情：行 + 最近命中。 */
export interface PriceAlertDetail {
  readonly view: PriceAlertView;
  readonly hits: readonly PriceHit[];
}

/** 列表筛选。 */
export type PriceAlertFilter = 'active' | 'paused' | 'error' | 'all';

/** 新建输入。 */
export interface CreatePriceAlertInput extends PriceAlertSpec {
  readonly enabled?: boolean;
}

/** 编辑：只改这些字段。 */
export interface UpdatePriceAlertPatch {
  readonly title?: string;
  readonly rule?: PriceAlertRule;
  /** null 与空数组等价：清空所有投递目标（只记录命中）。 */
  readonly agentSessionIds?: readonly string[] | null;
  readonly workspace?: string | null;
  readonly locale?: 'zh' | 'en' | null;
}
