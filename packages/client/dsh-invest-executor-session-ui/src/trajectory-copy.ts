/**
 * 轨迹视图的文案装配：把事件类型、字段名和筛选词折成字典 key，
 * 再用调用方下传的 `t` 读值。这里不持有任何一份自己的文案。
 */
import type { ExecutorView } from 'dsh-invest-executor-api';
import type { Translate } from './i18n.ts';
import { KIND_KEY } from './labels.ts';

export interface TrajectoryCopy {
  readonly title: string;
  readonly readSeq: string;
  readonly eventCount: string;
  readonly eventCountOne: string;
  readonly matchCount: string;
  readonly errorCount: string;
  readonly errorCountOne: string;
  readonly warnCount: string;
  readonly warnCountOne: string;
  readonly span: string;
  readonly expandAll: string;
  readonly collapseAll: string;
  readonly fallback: string;
  readonly search: string;
  readonly searchPlaceholder: string;
  readonly clearSearch: string;
  readonly eventTypes: string;
  readonly clearFilters: string;
  readonly issues: string;
  readonly overview: string;
  readonly timelineLabel: string;
  readonly groupTurn: string;
  readonly groupSessionStart: string;
  readonly groupBetween: string;
  readonly groupInbox: string;
  readonly groupCount: string;
  readonly groupCountOne: string;
  readonly groupEmpty: string;
  readonly noFacts: string;
  readonly rawJson: string;
  readonly emptyTitle: string;
  readonly emptyBody: string;
  readonly emptyFilterTitle: string;
  readonly emptyFilterBody: string;
  readonly clearAction: string;
  readonly dash: string;
  readonly yes: string;
  readonly no: string;
  readonly every: string;
  readonly cron: string;
  readonly rrule: string;
  readonly configured: string;
  readonly diffSummary: string;
  readonly diffFirst: string;
  readonly actionFallback: string;
  readonly venueReturned: string;
  readonly venueFailed: string;
  readonly stepValue: string;
  readonly barCountValue: string;
  readonly coalescedValue: string;
  readonly pendingValue: string;
  readonly filters: Readonly<Record<string, string>>;
  readonly categories: Readonly<Record<string, string>>;
  readonly event: Readonly<Record<string, string>>;
  readonly eventPrefix: Readonly<Record<string, string>>;
  readonly eventGeneric: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly reason: Readonly<Record<string, string>>;
  readonly cause: Readonly<Record<string, string>>;
  readonly actor: Readonly<Record<string, string>>;
  readonly admission: Readonly<Record<string, string>>;
  readonly verdict: Readonly<Record<string, string>>;
  readonly approvalOutcome: Readonly<Record<string, string>>;
  readonly actionResult: Readonly<Record<string, string>>;
  readonly stepStatus: Readonly<Record<string, string>>;
  readonly reconcile: Readonly<Record<string, string>>;
  readonly side: Readonly<Record<string, string>>;
  readonly source: Readonly<Record<string, string>>;
  readonly orderKind: Readonly<Record<string, string>>;
  readonly orderType: Readonly<Record<string, string>>;
  readonly orderStatus: Readonly<Record<string, string>>;
  readonly mode: Readonly<Record<string, string>>;
  readonly kind: Readonly<Record<string, string>>;
  readonly actions: Readonly<Record<string, string>>;
}

function lookup(t: Translate, mapping: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  return Object.fromEntries(Object.entries(mapping).map(([key, dictKey]) => [key, t(dictKey)]));
}

const EVENT_KEYS: Readonly<Record<string, string>> = {
  'session/created': 'executor.event.session.created',
  'session/started': 'executor.event.session.running',
  'session/recovered': 'executor.event.session.recovered',
  'session/stopped': 'executor.event.session.stopped',
  'session/failed': 'executor.event.session.failed',
  'link/agent-opened': 'executor.event.link.agent',
  'link/agent-closed': 'executor.event.link.unlinked',
  'cycle/start': 'executor.event.turn.start',
  'cycle/end': 'executor.event.turn.end',
  'scheduler/armed': 'executor.event.clock.started',
  'scheduler/tick': 'executor.event.clock.tick',
  'scheduler/coalesced': 'executor.event.clock.coalesced',
  'scheduler/stalled': 'executor.event.clock.coalesced',
  'scheduler/stopped': 'executor.event.clock.stopped',
  'inject/prepared': 'executor.event.inject.prepared',
  'inject/failed': 'executor.event.inject.failed',
  'book/snapshot': 'executor.event.account.snapshot',
  'error/raised': 'executor.event.error.raised',
  'error/cleared': 'executor.event.error.cleared',
  'market/stream/open': 'executor.event.market.stream.open',
  'market/stream/error': 'executor.event.market.stream.error',
  'market/stream/close': 'executor.event.market.stream.close',
  'market/bar': 'executor.event.market.bar',
  'market/observation': 'executor.event.market.observation',
  'market/gap': 'executor.event.market.gap',
  'action/call': 'executor.event.action.call',
  'action/result': 'executor.event.action.result',
  'action/rejected': 'executor.event.action.rejected',
  'risk/assess': 'executor.event.risk.assess',
  'risk/kill-switch': 'executor.event.risk.killSwitch',
  'risk/liquidation': 'executor.event.risk.liquidation',
  'venue/call': 'executor.event.venue.call',
  'venue/result': 'executor.event.venue.result',
  'venue/error': 'executor.event.venue.error',
  'order/intent': 'executor.event.order.intent',
  'order/submitted': 'executor.event.order.submitted',
  'order/ack': 'executor.event.order.ack',
  'order/partial': 'executor.event.order.partial',
  'order/filled': 'executor.event.order.filled',
  'order/canceled': 'executor.event.order.canceled',
  'order/rejected': 'executor.event.order.rejected',
  'order/expired': 'executor.event.order.expired',
  'order/unknown': 'executor.event.order.unknown',
  'order/reconciled': 'executor.event.order.reconciled',
  'fill/fill': 'executor.event.fill.fill',
  'position/snapshot': 'executor.event.position.snapshot',
  'reconcile/started': 'executor.event.reconcile.started',
  'reconcile/drift': 'executor.event.reconcile.drift',
  'reconcile/assigned': 'executor.event.reconcile.assigned',
  'reconcile/resolved': 'executor.event.reconcile.resolved',
  'reconcile/finished': 'executor.event.reconcile.finished',
  'reconcile/failed': 'executor.event.reconcile.failed',
  'title/title': 'executor.event.title.title',
  'stream/disconnected': 'executor.chat.stream.disconnected',
  'stream/connected': 'executor.chat.stream.connected',
};

const FIELD_KEYS: Readonly<Record<string, string>> = {
  executorId: 'executor.trajectory.field.executorId',
  accountId: 'executor.trajectory.field.accountId',
  instrument: 'executor.trajectory.field.instrument',
  side: 'executor.trajectory.field.side',
  type: 'executor.trajectory.field.type',
  qty: 'executor.trajectory.field.qty',
  price: 'executor.trajectory.field.price',
  fee: 'executor.trajectory.field.fee',
  filledQty: 'executor.trajectory.field.filledQty',
  avg: 'executor.trajectory.field.avg',
  name: 'executor.trajectory.field.name',
  actor: 'executor.trajectory.field.actor',
  admission: 'executor.trajectory.field.admission',
  actionId: 'executor.trajectory.field.actionId',
  clientOrderId: 'executor.trajectory.field.clientOrderId',
  orderId: 'executor.trajectory.field.orderId',
  fillId: 'executor.trajectory.field.fillId',
  requestId: 'executor.trajectory.field.requestId',
  status: 'executor.trajectory.field.status',
  verdict: 'executor.trajectory.field.verdict',
  policy: 'executor.trajectory.field.policy',
  reason: 'executor.trajectory.field.reason',
  deadline: 'executor.trajectory.field.deadline',
  cause: 'executor.trajectory.field.cause',
  barCount: 'executor.trajectory.field.barCount',
  coalescedCount: 'executor.trajectory.field.coalescedCount',
  pendingCount: 'executor.trajectory.field.pendingCount',
  scheduledAt: 'executor.trajectory.field.scheduledAt',
  at: 'executor.trajectory.field.at',
  schedule: 'executor.trajectory.field.schedule',
  nextAt: 'executor.trajectory.field.nextAt',
  code: 'executor.trajectory.field.code',
  retryable: 'executor.trajectory.field.retryable',
  unknown: 'executor.trajectory.field.unknown',
  venue: 'executor.trajectory.field.venue',
  timeframe: 'executor.trajectory.field.timeframe',
  equity: 'executor.trajectory.field.equity',
  currency: 'executor.trajectory.field.currency',
  cash: 'executor.trajectory.field.cash',
  source: 'executor.trajectory.field.source',
  mode: 'executor.trajectory.field.mode',
  turn: 'executor.trajectory.field.turn',
  step: 'executor.trajectory.field.step',
  marketCall: 'executor.trajectory.field.marketCall',
  venueCall: 'executor.trajectory.field.venueCall',
  linkId: 'executor.trajectory.field.linkId',
  sessionId: 'executor.trajectory.field.sessionId',
  text: 'executor.trajectory.field.text',
  diff: 'executor.trajectory.field.diff',
  resolvedBy: 'executor.trajectory.field.resolvedBy',
  approvalOutcome: 'executor.trajectory.field.approvalOutcome',
  approvalDecidedBy: 'executor.trajectory.field.approvalDecidedBy',
  approvalPolicy: 'executor.trajectory.field.approvalPolicy',
  approvalDeadline: 'executor.trajectory.field.approvalDeadline',
  takeProfit: 'executor.trajectory.field.takeProfit',
  stopLoss: 'executor.trajectory.field.stopLoss',
  reduceOnly: 'executor.trajectory.field.reduceOnly',
  kind: 'executor.trajectory.field.kind',
  agentSeq: 'executor.trajectory.field.agentSeq',
  balances: 'executor.trajectory.field.balances',
  closeTime: 'executor.trajectory.field.closeTime',
  rationale: 'executor.trajectory.field.rationale',
};

export function createTrajectoryCopy(t: Translate): TrajectoryCopy {
  return {
    title: t('executor.trajectory.title'),
    readSeq: t('executor.trajectory.seq'),
    eventCount: t('executor.trajectory.count'),
    eventCountOne: t('executor.trajectory.countOne'),
    matchCount: t('executor.trajectory.match'),
    errorCount: t('executor.trajectory.errors'),
    errorCountOne: t('executor.trajectory.errorsOne'),
    warnCount: t('executor.trajectory.warnings'),
    warnCountOne: t('executor.trajectory.warningsOne'),
    span: t('executor.trajectory.span'),
    expandAll: t('executor.trajectory.expandAll'),
    collapseAll: t('executor.trajectory.collapseAll'),
    fallback: t('executor.trajectory.fallback'),
    search: t('executor.trajectory.search'),
    searchPlaceholder: t('executor.trajectory.searchPlaceholder'),
    clearSearch: t('executor.trajectory.clearSearch'),
    eventTypes: t('executor.trajectory.eventTypes'),
    clearFilters: t('executor.records.clearFilters'),
    issues: t('executor.trajectory.issues'),
    overview: t('executor.trajectory.overview'),
    timelineLabel: t('executor.trajectory.timelineLabel'),
    groupTurn: t('executor.trajectory.turn'),
    groupSessionStart: t('executor.trajectory.sessionStart'),
    groupBetween: t('executor.trajectory.betweenTurns'),
    groupInbox: t('executor.trajectory.inbox'),
    groupCount: t('executor.trajectory.rowCount'),
    groupCountOne: t('executor.trajectory.rowCountOne'),
    groupEmpty: t('executor.trajectory.emptyTurn'),
    noFacts: t('executor.trajectory.noFacts'),
    rawJson: t('executor.trajectory.rawJson'),
    emptyTitle: t('executor.trajectory.emptyTitle'),
    emptyBody: t('executor.trajectory.emptyBody'),
    emptyFilterTitle: t('executor.trajectory.emptyFilterTitle'),
    emptyFilterBody: t('executor.trajectory.emptyFilterBody'),
    clearAction: t('executor.trajectory.clearAction'),
    dash: t('executor.dash'),
    yes: t('executor.trajectory.yes'),
    no: t('executor.trajectory.no'),
    every: t('executor.trajectory.every'),
    cron: t('executor.trajectory.cron'),
    rrule: t('executor.trajectory.rrule'),
    configured: t('executor.trajectory.configured'),
    diffSummary: t('executor.trajectory.diffSummary'),
    diffFirst: t('executor.trajectory.diffFirst'),
    actionFallback: t('executor.action.name.fallback'),
    venueReturned: t('executor.chat.venue.returnedShort'),
    venueFailed: t('executor.chat.venue.failed'),
    stepValue: t('executor.trajectory.step'),
    barCountValue: t('executor.trajectory.barCount'),
    coalescedValue: t('executor.trajectory.coalesced'),
    pendingValue: t('executor.trajectory.pending'),
    filters: lookup(t, {
      all: 'executor.trajectory.filter.all',
      action: 'executor.trajectory.filter.action',
      trade: 'executor.trajectory.filter.trade',
      risk: 'executor.trajectory.filter.risk',
      market: 'executor.trajectory.filter.market',
      venue: 'executor.trajectory.filter.venue',
      books: 'executor.trajectory.filter.books',
      session: 'executor.trajectory.filter.session',
      error: 'executor.trajectory.filter.error',
    }),
    categories: lookup(t, {
      session: 'executor.trajectory.category.session',
      link: 'executor.trajectory.category.link',
      turn: 'executor.trajectory.category.turn',
      step: 'executor.trajectory.category.step',
      clock: 'executor.trajectory.category.clock',
      market: 'executor.trajectory.category.market',
      action: 'executor.trajectory.category.action',
      risk: 'executor.trajectory.category.risk',
      venue: 'executor.trajectory.category.venue',
      order: 'executor.trajectory.category.order',
      fill: 'executor.trajectory.category.fill',
      position: 'executor.trajectory.category.position',
      account: 'executor.trajectory.category.account',
      reconcile: 'executor.trajectory.category.reconcile',
      error: 'executor.trajectory.category.error',
      title: 'executor.trajectory.category.title',
      other: 'executor.trajectory.category.other',
    }),
    event: lookup(t, EVENT_KEYS),
    eventPrefix: lookup(t, {
      order: 'executor.event.fallback.order',
      clock: 'executor.event.fallback.clock',
      action: 'executor.event.fallback.action',
      market: 'executor.event.fallback.market',
      reconcile: 'executor.event.fallback.reconcile',
      approval: 'executor.event.fallback.approval',
      stream: 'executor.event.fallback.stream',
    }),
    eventGeneric: t('executor.event.fallback.session'),
    fields: lookup(t, FIELD_KEYS),
    reason: lookup(t, {
      completed: 'executor.chat.reason.completed',
      heartbeat: 'executor.trajectory.reason.heartbeat',
      denied: 'executor.trajectory.reason.denied',
      error: 'executor.chat.reason.error',
      interrupted: 'executor.trajectory.reason.interrupted',
      stopped: 'executor.chat.reason.stopped',
      timeout: 'executor.chat.reason.timeout',
      abort: 'executor.chat.reason.abort',
      aborted: 'executor.chat.reason.abort',
      schedule: 'executor.chat.reason.schedule',
      manual: 'executor.chat.reason.manual',
      restart: 'executor.chat.reason.restart',
    }),
    cause: lookup(t, {
      schedule: 'executor.trajectory.cause.schedule',
      bar: 'executor.trajectory.cause.bar',
      restart: 'executor.trajectory.cause.restart',
      manual: 'executor.trajectory.cause.manual',
    }),
    actor: lookup(t, {
      human: 'executor.chat.actor.human',
      agent: 'executor.chat.actor.agent',
      loop: 'executor.chat.actor.loop',
      automation: 'executor.chat.actor.automation',
    }),
    admission: lookup(t, {
      immediate: 'executor.chat.admission.immediate',
      'next-step': 'executor.chat.admission.nextStep',
      'next-turn': 'executor.chat.admission.nextTurn',
      inject: 'executor.chat.admission.inject',
    }),
    verdict: lookup(t, {
      allow: 'executor.chat.verdict.allow',
      ask: 'executor.trajectory.verdict.ask',
      deny: 'executor.chat.verdict.deny',
    }),
    approvalOutcome: lookup(t, {
      approved: 'executor.approval.status.approved',
      rejected: 'executor.approval.status.rejected',
    }),
    actionResult: lookup(t, {
      accepted: 'executor.chat.result.accepted',
      rejected: 'executor.chat.result.rejected',
      unknown: 'executor.chat.result.unknown',
    }),
    stepStatus: lookup(t, {
      ok: 'executor.trajectory.step.ok',
      denied: 'executor.trajectory.step.denied',
      error: 'executor.trajectory.step.error',
      pending: 'executor.trajectory.step.pending',
    }),
    reconcile: lookup(t, {
      started: 'executor.trajectory.reconcile.started',
      drift: 'executor.trajectory.reconcile.drift',
      assigned: 'executor.trajectory.reconcile.assigned',
      resolved: 'executor.trajectory.reconcile.resolved',
      finished: 'executor.trajectory.reconcile.finished',
      failed: 'executor.trajectory.reconcile.failed',
    }),
    side: lookup(t, { buy: 'executor.chat.side.buy', sell: 'executor.chat.side.sell' }),
    source: lookup(t, {
      session: 'executor.fillSource.session',
      external: 'executor.fillSource.external',
      reconciled: 'executor.fillSource.reconciled',
      auto: 'executor.trajectory.source.auto',
      manual: 'executor.trajectory.source.manual',
    }),
    orderKind: lookup(t, {
      protective: 'executor.trajectory.kind.protective',
      standard: 'executor.trajectory.kind.standard',
      liquidation: 'executor.trajectory.kind.liquidation',
    }),
    orderType: lookup(t, {
      limit: 'executor.chat.type.limit',
      market: 'executor.chat.type.market',
      stop: 'executor.chat.type.stop',
      'stop-market': 'executor.trajectory.orderType.stopMarket',
    }),
    orderStatus: lookup(t, {
      new: 'executor.order.new',
      intent: 'executor.order.intent',
      submitted: 'executor.order.submitted',
      ack: 'executor.order.ack',
      partial: 'executor.order.partial',
      filled: 'executor.order.filled',
      canceled: 'executor.order.canceled',
      cancelled: 'executor.order.cancelled',
      rejected: 'executor.order.rejected',
      expired: 'executor.order.expired',
      unknown: 'executor.order.unknown',
      reconciled: 'executor.order.reconciled',
      other: 'executor.order.other',
    }),
    mode: lookup(t, { paper: 'executor.mode.paper', live: 'executor.mode.live', testnet: 'executor.mode.testnet', backtest: 'executor.mode.backtest' }),
    kind: lookup(t, KIND_KEY),
    actions: lookup(t, {
      'order.place': 'executor.action.name.orderPlace',
      'order.cancel': 'executor.action.name.orderCancel',
      'order.modify': 'executor.action.name.orderModify',
      'order.sync': 'executor.action.name.orderSync',
      'protective.place': 'executor.action.name.protectivePlace',
      'session.pause': 'executor.action.name.sessionPause',
      'session.stop': 'executor.action.name.sessionStop',
      'approval.decide': 'executor.action.name.approvalDecide',
      'reconcile.assign': 'executor.action.name.reconcileAssign',
    }),
  };
}

export function eventTitle(copy: TrajectoryCopy, type: string): string {
  const exact = copy.event[type];
  if (exact !== undefined) return exact;
  const prefix = type.includes('/') ? type.slice(0, type.indexOf('/')) : type;
  return copy.eventPrefix[prefix] ?? copy.eventGeneric;
}

export function fieldLabel(copy: TrajectoryCopy, key: string): string {
  return copy.fields[key] ?? key;
}

export function reasonLabel(copy: TrajectoryCopy, reason: string | undefined): string {
  if (reason === undefined || reason === '') return '';
  return copy.reason[reason] ?? reason;
}

export function executorName(pluginId: string): string {
  return pluginId === '' ? '' : pluginId[0]!.toUpperCase() + pluginId.slice(1);
}

export function executorLabel(copy: TrajectoryCopy, executor: Pick<ExecutorView, 'pluginId' | 'kind'>): string {
  return `${executorName(executor.pluginId)} ${copy.kind[executor.kind] ?? executor.kind}`;
}

export function modeLabel(copy: TrajectoryCopy, mode: string | undefined): string {
  if (mode === undefined || mode === '') return copy.dash;
  return copy.mode[mode] ?? mode;
}

export function orderStatusLabel(copy: TrajectoryCopy, status: string): string {
  return copy.orderStatus[status] ?? copy.orderStatus['other']!;
}

export function fillSourceLabel(copy: TrajectoryCopy, source: string): string {
  return copy.source[source] ?? copy.dash;
}

export function actionLabel(copy: TrajectoryCopy, name: string): string {
  return copy.actions[name] ?? copy.actionFallback;
}

export function categoryLabel(copy: TrajectoryCopy, category: string): string {
  return copy.categories[category] ?? category;
}

export function filterLabel(copy: TrajectoryCopy, id: string): string {
  return copy.filters[id] ?? id;
}

/** `{name}` 插值;缺值原样保留,和核心的 `interpolate` 同一套语法。 */
export function fill(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/gu, (match, name: string) => (
    Object.hasOwn(params, name) ? String(params[name]) : match
  ));
}
