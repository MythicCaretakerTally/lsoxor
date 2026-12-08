// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 正在进行的组头文案：只从 Node 自己的 data 推导，不读 wire 之外的任何东西。 */
import { actionLabel } from 'dsh-invest-executor-action-ui';
import type { ExecutorChatNode } from './conversation-core/index.ts';
import type { Translate } from './i18n.ts';

function liveOf(node: ExecutorChatNode, t: Translate): string | undefined {
  const data = node.data;
  if (data.kind === 'action') {
    return data.name === undefined ? undefined : t('executor.chat.live.action', { name: actionLabel(t, data.name) });
  }
  if (data.kind === 'order') {
    return t('executor.chat.live.order', { instrument: data.instrument ?? t('executor.dash') });
  }
  if (data.kind === 'clock-tick') return t('executor.chat.live.clock');
  if (data.kind === 'reconcile' || data.kind === 'system' || data.kind === 'error') {
    const type = data.eventType;
    if (type === undefined) return undefined;
    if (type.startsWith('market/')) return t('executor.chat.live.market');
    if (type.startsWith('scheduler/')) return t('executor.chat.live.clock');
  }
  return undefined;
}

/**
 * 取最后一个能说清"在做什么"的成员；说不清时返回 undefined，调用方回退分类计数。
 * @param nodes - 该组的成员 Node，按时间顺序。
 * @param t - 语言面。
 * @returns 实时标签，或 undefined。
 */
export function liveProcessOf(nodes: readonly ExecutorChatNode[], t: Translate): string | undefined {
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const label = liveOf(nodes[index]!, t);
    if (label !== undefined) return label;
  }
  return undefined;
}
