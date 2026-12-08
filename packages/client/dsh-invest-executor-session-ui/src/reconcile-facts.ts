// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 对账差异的人话：把 `reconcile/drift` 的 class/field/local/venue 还原成
 * 「谁和谁对不上、差多少、归谁处理」。
 *
 * 事件里的 local 是客户端单号、venue 是交易所单号或数量，直接铺在卡片上
 * 等于让用户读日志。这里只做展示投影，不判断差异该怎么处理。
 *
 * @module dsh-invest-executor-session-ui/reconcile-facts
 */

import type { ExecutorSessionView, OrderView, ReconcileView } from 'dsh-invest-executor-api';
import { instrumentTickerOf } from 'dsh-invest-executor-ui';
import { formatChatClock } from './chat-clock.ts';
import type { Translate } from './i18n.ts';
import { orderStatusLabel } from './labels.ts';

export interface ReconcileField {
  readonly label: string;
  readonly value: string;
}

export interface ReconcileCopy {
  /** 具体差异做标题；种类未知时缺席，调用方回落到生命周期标题。 */
  readonly subject?: string;
  readonly body: string;
  /** 差异左右两栏的栏名；挂单与持仓不是同一种事实。 */
  readonly localLabel: string;
  readonly venueLabel: string;
  readonly fields: readonly ReconcileField[];
}

const DECISION_KEY: Readonly<Record<string, string>> = {
  adopt: 'executor.chat.reconcile.decision.adopt',
  ignore: 'executor.chat.reconcile.decision.ignore',
  halt: 'executor.chat.reconcile.decision.halt',
  escalate: 'executor.chat.reconcile.decision.escalate',
};

const POLICY_KEY: Readonly<Record<string, string>> = {
  record: 'executor.chat.reconcile.policy.record',
  'auto-review': 'executor.chat.reconcile.policy.autoReview',
  halt: 'executor.chat.reconcile.policy.halt',
};

const HANDLER_KEY: Readonly<Record<string, string>> = {
  policy: 'executor.chat.reconcile.handler.policy',
  human: 'executor.chat.reconcile.handler.human',
  agent: 'executor.chat.reconcile.handler.agent',
};

/** 去掉浮点尾零；数量只用于展示。 */
function quantityText(value: number): string {
  return String(Number(value.toFixed(8)));
}

/** 交易所比本地多的那一截；两端不是数字就没有方向可言。 */
function positionDelta(local: string, venue: string): { readonly side: 'buy' | 'sell'; readonly qty: string } | undefined {
  const before = Number(local);
  const after = Number(venue);
  if (!Number.isFinite(before) || !Number.isFinite(after)) return undefined;
  const delta = after - before;
  if (!Number.isFinite(delta) || Math.abs(delta) <= 1e-9) return undefined;
  return { side: delta > 0 ? 'buy' : 'sell', qty: quantityText(Math.abs(delta)) };
}

function subjectOf(t: Translate, drift: ReconcileView, instrument: string, local: string, venue: string): string | undefined {
  switch (drift.driftClass) {
    case 'missing-order':
      return instrument === ''
        ? t('executor.chat.reconcile.subject.missingOrder')
        : t('executor.chat.reconcile.subject.missingOrderInstrument', { instrument });
    case 'external-order':
      return t('executor.chat.reconcile.subject.externalOrder');
    case 'external-position': {
      const delta = positionDelta(local, venue);
      if (delta === undefined) return t('executor.chat.reconcile.subject.externalPosition');
      const side = t(delta.side === 'buy' ? 'executor.chat.side.buy' : 'executor.chat.side.sell');
      return instrument === ''
        ? t('executor.chat.reconcile.subject.externalPositionQty', { side, qty: delta.qty })
        : t('executor.chat.reconcile.subject.externalPositionQtyInstrument', { side, qty: delta.qty, instrument });
    }
    case 'venue-mismatch':
      return t('executor.chat.reconcile.subject.venueMismatch');
    default:
      return undefined;
  }
}

function bodyOf(t: Translate, drift: ReconcileView, local: string, venue: string): string {
  switch (drift.driftClass) {
    case 'missing-order': return t('executor.chat.reconcile.bodyMissingOrder');
    case 'external-order': return t('executor.chat.reconcile.bodyExternalOrder');
    case 'external-position': return t('executor.chat.reconcile.bodyExternalPosition');
    case 'venue-mismatch': return t('executor.chat.reconcile.bodyVenueMismatch');
    default: return t('executor.chat.reconcile.body', { local, external: venue });
  }
}

function labelsOf(t: Translate, driftClass: string | undefined): { readonly localLabel: string; readonly venueLabel: string } {
  switch (driftClass) {
    case 'missing-order': return {
      localLabel: t('executor.chat.reconcile.localOrder'),
      venueLabel: t('executor.chat.reconcile.venueOrder'),
    };
    case 'external-order': return {
      localLabel: t('executor.chat.field.local'),
      venueLabel: t('executor.chat.reconcile.venueOrder'),
    };
    case 'external-position': return {
      localLabel: t('executor.chat.reconcile.localPosition'),
      venueLabel: t('executor.chat.reconcile.venuePosition'),
    };
    default: return {
      localLabel: t('executor.chat.field.local'),
      venueLabel: t('executor.chat.field.venue'),
    };
  }
}

function orderText(t: Translate, order: OrderView): string {
  const side = order.side === undefined ? '' : t(order.side === 'buy' ? 'executor.chat.side.buy' : 'executor.chat.side.sell');
  const price = order.price === '' ? '' : ` @ ${order.price}`;
  const status = orderStatusLabel(t, order.status);
  return [side, `${order.qty}${price}`, status].filter((part) => part !== '').join(' · ');
}

/**
 * 一条已收口差异「怎么处理的」：处理人 + 裁决 + 策略。
 *
 * 自动采纳/忽略不占差异卡，这行是用户能看到的唯一结论；只写「处理人 policy」
 * 等于什么都没说。策略 id 未知时退回 id 本身，与卡片字段一致。
 */
export function reconcileHandling(
  t: Translate,
  input: { readonly decision: string; readonly policyId: string; readonly by: string },
): string {
  const handler = HANDLER_KEY[input.by] === undefined ? input.by : t(HANDLER_KEY[input.by]!);
  const decision = DECISION_KEY[input.decision] === undefined ? input.decision : t(DECISION_KEY[input.decision]!);
  /* 旧日志只带 by、不带裁决：保留原样的「处理人 X」，不编造处理方式。 */
  if (decision === '') return handler === '' ? '' : t('executor.chat.reconcile.resolvedBy', { by: handler });
  const policy = POLICY_KEY[input.policyId] === undefined ? input.policyId : t(POLICY_KEY[input.policyId]!);
  if (input.by === 'policy') {
    return policy === ''
      ? t('executor.chat.reconcile.handledByPolicyPlain', { decision })
      : t('executor.chat.reconcile.handledByPolicy', { decision, policy });
  }
  if (input.by === 'human') return t('executor.chat.reconcile.handledByHuman', { decision });
  if (input.by === 'agent') return t('executor.chat.reconcile.handledByAgent', { decision });
  return t('executor.chat.reconcile.handled', { decision });
}

/**
 * 一张对账卡的完整可读事实。
 * @param t - 语言面。
 * @param view - 会话视图；本地挂单的标的/方向/数量要从订单账本里找。
 * @param drift - 这条差异的投影；缺失时只给空的差异栏名。
 * @param options.detailed - 详细模式才摊开差异编号这类排障字段。
 * @returns 标题候选、正文、差异栏名与字段。
 */
export function reconcileCopy(
  t: Translate,
  view: ExecutorSessionView,
  drift: ReconcileView | undefined,
  options: { readonly detailed: boolean },
): ReconcileCopy {
  if (drift === undefined) {
    return { body: '', ...labelsOf(t, undefined), fields: [] };
  }
  const local = drift.diff[0]?.local ?? '';
  const venue = drift.diff[0]?.external ?? '';
  const order = drift.driftClass === 'missing-order'
    ? view.orders.find((entry) => entry.clientOrderId === local)
    : undefined;
  const instrument = instrumentTickerOf(drift.instrument ?? order?.instrument) ?? '';
  const subject = subjectOf(t, drift, instrument, local, venue);
  const decisionKey = DECISION_KEY[drift.decision];
  const policyKey = POLICY_KEY[drift.policyId];
  const handlerKey = drift.resolvedBy === undefined ? undefined : HANDLER_KEY[drift.resolvedBy];
  const fields: readonly (ReconcileField | undefined)[] = [
    { label: t('executor.chat.reconcile.decision'), value: decisionKey === undefined ? drift.decision : t(decisionKey) },
    ...(drift.outstanding === undefined ? [] : [{
      label: t('executor.chat.reconcile.outstanding'),
      value: drift.outstanding ? t('executor.chat.reconcile.yes') : t('executor.chat.reconcile.no'),
    }]),
    ...(drift.resolvedBy === undefined ? [] : [{
      label: t('executor.chat.field.handler'),
      value: handlerKey === undefined ? drift.resolvedBy : t(handlerKey),
    }]),
    { label: t('executor.chat.reconcile.policy'), value: policyKey === undefined ? drift.policyId : t(policyKey) },
    instrument === '' ? undefined : { label: t('executor.chat.field.instrument'), value: instrument },
    order === undefined ? undefined : { label: t('executor.chat.field.order'), value: orderText(t, order) },
    ...(drift.detectedAt === undefined ? [] : [{
      label: t('executor.chat.reconcile.detected'),
      value: formatChatClock(drift.detectedAt, t),
    }]),
    ...(options.detailed ? [{ label: t('executor.chat.reconcile.driftId'), value: drift.driftId }] : []),
  ];
  return {
    ...(subject === undefined ? {} : { subject }),
    body: bodyOf(t, drift, local, venue),
    ...labelsOf(t, drift.driftClass),
    fields: fields.filter((entry): entry is ReconcileField => entry !== undefined),
  };
}
