/**
 * 命中投递的共享契约：目标会话、每个目标的投递结果、以及目标列表的归一化。
 *
 * 一条命中可以投给零个、一个或多个 agent 会话。目标列表由用户显式给出；
 * 空列表表示只记录命中，供用户在页面里查看。
 *
 * @module dsh-invest-schedule/shared/delivery
 */

import { z } from 'zod';

/** agent 会话 id；与 DSH session id 同值。 */
export const agentSessionIdSchema = z.string().min(1).max(256);

/** 一条订阅/预警最多绑定的会话数。 */
export const MAX_DELIVERY_TARGETS = 16;

/** 显式给出的目标列表；空数组合法。 */
export const agentSessionIdsSchema = z.array(agentSessionIdSchema).max(MAX_DELIVERY_TARGETS);

/** 单个目标的投递结果。 */
export const deliveryTargetResultSchema = z.object({
  agentSessionId: agentSessionIdSchema,
  status: z.enum(['delivered', 'skipped', 'failed']),
  /** 宿主侧消息 id；只有 delivered 有。 */
  messageId: z.string().min(1).max(256).optional(),
  /** skipped 的原因（archived / offline）或 failed 的错误摘要。 */
  reason: z.string().max(2_000).optional(),
}).strict();

/** 一个目标的投递结果。 */
export type DeliveryTargetResult = z.infer<typeof deliveryTargetResultSchema>;

/** 旧命中记录里的投递方式；只用于解码，新命中不再写它。 */
export const legacyDeliverySchema = z.enum(['inbox', 'host', 'failed']);

/**
 * 去重并保持顺序；去掉空白项。
 * @param ids - 用户给出的目标。
 * @returns 归一化后的目标列表。
 */
export function normalizeAgentSessionIds(ids: readonly string[] | undefined): string[] {
  if (ids === undefined) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
