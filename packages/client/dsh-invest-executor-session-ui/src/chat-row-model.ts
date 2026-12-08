// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { actionLabel, humanizeOrder } from 'dsh-invest-executor-action-ui';
import { instrumentRefOf, instrumentTickerOf } from 'dsh-invest-executor-ui';
import type { ActivityEventView, ApprovalView, ExecutorSessionView } from 'dsh-invest-executor-api';
import { executorOrderCard } from './executor-order-card.tsx';
import { dateLocale, LOCAL_TRANSLATE, type Translate } from './i18n.ts';
import { executorLabel, fillSourceLabel, orderStatusLabel } from './labels.ts';
import { reconcileCopy, reconcileHandling } from './reconcile-facts.ts';
import type { ChatMode } from './state.ts';

export type ChatTone = 'ok' | 'warn' | 'bad' | 'info' | 'muted';

/** 气泡内的一格事实；空值不渲染，所以构造时可以放心先算再滤。 */
export interface ChatField {
  readonly label: string;
  readonly value: string;
  readonly tone?: ChatTone;
}

/** 成交进度：文字负责说清哪一笔，比例只负责条形长度。 */
export interface ChatFill {
  readonly text: string;
  readonly pct: number;
  readonly value?: string;
}

export type ChatPriority = 'high' | 'normal' | 'low';

/**
 * Turn cause from the `cycle/start` that opened the turn.
 *
 * 真实日志的 cycle/start 不带 `turn`（轮次是投影按 seq 派生的），所以先按
 * `turns[].turnSeq` 精确找那一条，再回退到事件自带的 turn 字段。
 */
export function turnCauseOf(view: ExecutorSessionView, turn: number | undefined): string | undefined {
  if (turn === undefined) return undefined;
  const causeOf = (event: ActivityEventView): string | undefined => {
    const data = event.data as Record<string, unknown>;
    const stimulus = data['stimulus'];
    if (stimulus === null || typeof stimulus !== 'object') return undefined;
    const cause = (stimulus as Record<string, unknown>)['cause'];
    return typeof cause === 'string' ? cause : undefined;
  };
  const record = view.turns?.find((entry) => entry.turn === turn);
  if (record !== undefined) {
    const exact = (view.activity ?? []).find((event) => event.type === 'cycle/start' && event.seq === record.turnSeq);
    if (exact !== undefined) return causeOf(exact);
  }
  for (const event of view.activity ?? []) {
    if (event.type !== 'cycle/start') continue;
    const data = event.data as Record<string, unknown>;
    const raw = data['turn'];
    const eventTurn = typeof raw === 'number' ? raw : Number(raw);
    if (eventTurn === turn) return causeOf(event);
  }
  return undefined;
}

/** 当前轮次是否以会话停止/失败/对账差异收尾；只作用于最后一轮。 */
export type ChatTurnOutcome = 'stopped' | 'failed' | 'reconcile';
export function sessionOutcomeOf(view: ExecutorSessionView, turn: number | undefined): ChatTurnOutcome | undefined {
  const last = view.turns?.at(-1)?.turn;
  if (turn !== undefined && last !== undefined && turn !== last) return undefined;
  if (view.status === 'stopped' || view.status === 'failed') return view.status;
  return view.reconcile.some((entry) => entry.status === 'drift') ? 'reconcile' : undefined;
}

export interface ChatRow {
  readonly id: string;
  /** First durable event seq that produced this row. */
  readonly seq?: number;
  readonly kind: 'user' | 'agent' | 'executor' | 'venue' | 'session' | 'system' | 'approval' | 'reconcile' | 'turn';
  /** 平衡/精简的折叠判据；高优先级在两种模式下都不折。 */
  readonly priority: ChatPriority;
  readonly time: number;
  readonly title: string;
  readonly body?: string;
  readonly actionId?: string;
  /** 动作名（`session.stop` 这类机器名）；图标按它选，不按翻译后的标题。 */
  readonly actionName?: string;
  /** 气泡左上角的那行等宽元信息（执行器、准入、动作 id……）。 */
  readonly event?: string;
  readonly status?: { readonly label: string; readonly tone: ChatTone };
  readonly meta?: readonly string[];
  readonly fields?: readonly ChatField[];
  /** 订单生命周期身份；同一 clientOrderId/orderId 的阶段合并成一张卡。 */
  readonly orderKey?: string;
  /** 合并后的订单阶段标签（pending → submitted → filled），只在 detailed 展开。 */
  readonly stages?: readonly string[];
  /** 轮次身份；turn/start 与 turn/end 合并成一条分隔线。 */
  readonly turnKey?: string;
  /** 轮次序号；cycle 事件自己带 turn；没有 turn 字段的事件只能靠 cycleId 定位。 */
  readonly turnNumber?: number;
  /** 该轮次是否已经收到 turn/end。 */
  readonly turnClosed?: boolean;
  /** cycle/start 的触发原因（schedule / bar / …）。 */
  readonly turnCause?: string;
  /** cycle/start 带来的 bar 数。 */
  readonly turnBars?: number;
  /** turn/end 落下的时间；进行中的轮次没有。 */
  readonly turnEndTime?: number;
  /** turn/end 的 reason；error/aborted/interrupted 不允许整轮折叠。 */
  readonly turnReason?: string;
  /** Tick boundary rendered as the Turn header (not the fold control). */
  readonly turnHeader?: boolean;
  readonly turnHeaderStatus?: string;
  /** 订单生命周期里的阶段类型：订单事件 / 成交事件。 */
  readonly orderKind?: 'order' | 'fill';
  readonly fill?: ChatFill;
  readonly tone?: ChatTone;
  /** 原始事件类型；详细模式在系统行里作为证据展示，平衡/精简只显示人话。 */
  readonly rawType?: string;
  /** 对账差异身份；行与 ReconcileView 靠它对齐。 */
  readonly driftId?: string;
  /** 对账事件级状态（started/drift/resolved/finished/failed）。 */
  readonly reconcileState?: string;
  /** 对账决策（adopt/ignore/halt/escalate），对账卡按它决定可用处理方式。 */
  readonly reconcileDecision?: string;
  /** 关键系统事实：作为日志行留在正文里，不参与系统过程折叠。 */
  readonly service?: boolean;
  /** 风控裁决（与 actionId 关联）；决策卡内单独成块。 */
  readonly risk?: { readonly label: string; readonly rule: string; readonly tone: ChatTone };
  /** 没有专属渲染的事件：类型与 payload 留在行上，界面用 details 摊开。 */
  readonly unknown?: { readonly type: string; readonly payload: unknown };
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function text(value: unknown): string { return typeof value === 'string' ? value : ''; }
function scalar(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

const ACTOR_LABEL: Readonly<Record<string, string>> = {
  human: 'executor.chat.actor.human',
  agent: 'executor.chat.actor.agent',
  loop: 'executor.chat.actor.loop',
  automation: 'executor.chat.actor.automation',
};
const ADMISSION_LABEL: Readonly<Record<string, string>> = {
  immediate: 'executor.chat.admission.immediate',
  'next-step': 'executor.chat.admission.nextStep',
  'next-turn': 'executor.chat.admission.nextTurn',
  inject: 'executor.chat.admission.inject',
};
const POLICY_LABEL: Readonly<Record<string, string>> = {
  'human-approval': 'executor.chat.policy.human',
  'full-access': 'executor.chat.policy.fullAccess',
  autonomous: 'executor.chat.policy.autonomous',
};
const REASON_LABEL: Readonly<Record<string, string>> = {
  completed: 'executor.chat.reason.completed', stopped: 'executor.chat.reason.stopped', error: 'executor.chat.reason.error',
  timeout: 'executor.chat.reason.timeout', abort: 'executor.chat.reason.abort', aborted: 'executor.chat.reason.abort',
  schedule: 'executor.chat.reason.schedule', manual: 'executor.chat.reason.manual', restart: 'executor.chat.reason.restart',
  user: 'executor.chat.reason.byUser',
};
const VERDICT_LABEL: Readonly<Record<string, string>> = {
  allow: 'executor.chat.verdict.allow', pass: 'executor.chat.verdict.allow', approve: 'executor.chat.verdict.allow',
  ask: 'executor.chat.verdict.ask',
  warn: 'executor.chat.verdict.warn', deny: 'executor.chat.verdict.deny', reject: 'executor.chat.verdict.reject',
  block: 'executor.chat.verdict.block',
};
const ACTION_RESULT_LABEL: Readonly<Record<string, string>> = {
  accepted: 'executor.chat.result.accepted', rejected: 'executor.chat.result.rejected',
  unknown: 'executor.chat.result.unknown', pending: 'executor.chat.result.pending',
};
const ORDER_STATUS_TONE: Readonly<Record<string, ChatTone>> = {
  filled: 'ok', partial: 'warn', ack: 'info', submitted: 'info', new: 'info',
  canceled: 'muted', cancelled: 'muted', rejected: 'bad', unknown: 'warn', expired: 'muted',
};

export function reasonText(t: Translate, value: unknown): string {
  const raw = text(value);
  if (raw === '') return '';
  const key = REASON_LABEL[raw];
  /* 宿主允许执行器写自由文本原因；能映射的映射，映射不了就原样显示，别吞成「原因已记录」。 */
  return key === undefined ? raw : t(key);
}
function actionName(t: Translate, name: string): string { return actionLabel(t, name); }
function actorText(t: Translate, actor: string): string {
  const key = ACTOR_LABEL[actor];
  return key === undefined ? t('executor.chat.actor.system') : t(key);
}
function admissionText(t: Translate, admission: string): string {
  const key = ADMISSION_LABEL[admission];
  return key === undefined ? t('executor.chat.admission.nextStep') : t(key);
}
function policyText(t: Translate, policy: string): string {
  const key = POLICY_LABEL[policy];
  return key === undefined ? t('executor.chat.policy.fallback') : t(key);
}
function sideText(t: Translate, side: unknown): string {
  if (side === 'buy') return t('executor.chat.side.buy');
  if (side === 'sell') return t('executor.chat.side.sell');
  return scalar(side);
}
function typeText(t: Translate, type: unknown): string {
  if (type === 'limit') return t('executor.chat.type.limit');
  if (type === 'market') return t('executor.chat.type.market');
  if (type === 'stop' || type === 'stop-market') return t('executor.chat.type.stop');
  return scalar(type);
}
function sideTone(side: unknown): ChatTone | undefined {
  if (side === 'buy') return 'ok';
  if (side === 'sell') return 'bad';
  return undefined;
}
function field(label: string, value: unknown, tone?: ChatTone): ChatField | undefined {
  const structured = instrumentRefOf(value);
  const rendered = structured === undefined ? scalar(value) : instrumentTickerOf(structured) ?? '';
  return rendered === '' ? undefined : { label, value: rendered, ...(tone === undefined ? {} : { tone }) };
}
function compact(fields: readonly (ChatField | undefined)[]): readonly ChatField[] {
  return fields.filter((entry): entry is ChatField => entry !== undefined);
}
function metaOf(values: readonly (string | undefined)[]): readonly string[] {
  return values.filter((value): value is string => value !== undefined && value !== '');
}
function executorOf(t: Translate, view: ExecutorSessionView, executorId: string): string {
  const executor = view.executors.find((entry) => entry.executorId === executorId);
  return executor === undefined ? (executorId === '' ? '' : executorId) : executorLabel(t, executor);
}
function orderTitle(t: Translate, status: string, instrument: string): string {
  const target = instrument === '' ? t('executor.chat.order.fallback') : instrument;
  if (status === 'filled') return t('executor.chat.order.filled', { target });
  if (status === 'partial') return t('executor.chat.order.partial', { target });
  if (status === 'canceled' || status === 'cancelled') return t('executor.chat.order.canceled', { target });
  if (status === 'rejected') return t('executor.chat.order.rejected', { target });
  if (status === 'unknown') return t('executor.chat.order.unknown', { target });
  return t('executor.chat.order.statusFallback', { target, status: orderStatusLabel(t, status) });
}
function orderTone(status: string): ChatTone { return ORDER_STATUS_TONE[status] ?? 'info'; }

function actionFields(t: Translate, args: Record<string, unknown>): readonly ChatField[] {
  return compact([
    field(t('executor.chat.field.instrument'), args['instrument']),
    field(t('executor.chat.field.side'), sideText(t, args['side']), sideTone(args['side'])),
    field(t('executor.chat.field.type'), typeText(t, args['type'])),
    field(t('executor.chat.field.qty'), args['qty']),
    field(t('executor.chat.field.price'), args['price'] ?? args['limitPrice']),
    field(t('executor.chat.field.takeProfit'), args['takeProfit']),
    field(t('executor.chat.field.stopLoss'), args['stopLoss']),
  ]);
}

function sessionRow(t: Translate, event: ActivityEventView, view: ExecutorSessionView, data: Record<string, unknown>): ChatRow | undefined {
  // 会话生命周期是「系统 / 过程」，用居中通知而不是气泡；它是关键节点，不折。
  const base = { seq: event.seq, id: `event:${String(event.seq)}`, priority: 'high' as const, time: event.time };
  // 不能用 map(executorLabel)：回调的第二个参数是 index，会被误当成 t/executor 重载。
  const executors = view.executors.map((entry) => executorLabel(t, entry));
  const meta = executors.length === 0 ? [] : [executors.join(' · ')];
  switch (event.type) {
    case 'session/created': return {
      ...base, kind: 'system', title: t('executor.chat.session.created'), event: t('executor.chat.event.status'),
      body: t('executor.chat.session.createdBody', { executors: view.executors.length, accounts: view.accounts.length }),
      ...(meta.length === 0 ? {} : { meta }),
    };
    case 'session/started': return {
      ...base, kind: 'system', title: t('executor.chat.session.running'), event: t('executor.chat.event.status'), tone: 'ok',
      body: t('executor.chat.session.runningBody'), ...(meta.length === 0 ? {} : { meta }),
    };
    case 'session/recovered': return {
      ...base, kind: 'system', title: t('executor.chat.session.recovered'), event: t('executor.chat.event.status'), tone: 'info',
      body: t('executor.chat.session.recoveredBody', { gap: scalar(data['gapMs']) || '0' }),
    };
    case 'session/stopped': return {
      ...base, kind: 'system', service: true, title: t('executor.chat.session.stopped'), event: t('executor.chat.event.status'),
      tone: 'muted', turnEndTime: event.time,
      ...(reasonText(t, data['reason']) === '' ? {} : { body: reasonText(t, data['reason']) }),
      ...(text(data['cycleId']) === '' && typeof data['turn'] !== 'number' ? {} : { turnKey: text(data['cycleId']) || String(data['turn']) }),
    };
    case 'session/failed': {
      const cycle = text(data['cycleId']) || scalar(data['turn']);
      const reason = text(data['reason']);
      return {
        ...base, kind: 'system', service: true, title: t('executor.chat.session.failed'), event: t('executor.chat.event.status'), tone: 'bad',
        body: reasonText(t, reason) || t('executor.chat.session.failedBody'),
        turnEndTime: event.time,
        ...(cycle === '' ? {} : { turnKey: cycle }),
      };
    }
    default: return { ...base, kind: 'system', title: t('executor.chat.session.updated'), event: t('executor.chat.event.status'), priority: 'low' };
  }
}

function orderRow(t: Translate, event: ActivityEventView, view: ExecutorSessionView, data: Record<string, unknown>): ChatRow {
  const base = { seq: event.seq, id: `event:${String(event.seq)}`, priority: 'high' as const, time: event.time };
  const status = event.type.slice('order/'.length);
  const executorId = text(data['executorId']);
  const instrument = instrumentTickerOf(instrumentRefOf(data['instrument'])) ?? '';
  const qty = scalar(data['qty']);
  const price = scalar(data['price']);
  const filled = scalar(data['filledQty']);
  const filledNumber = Number(filled);
  const qtyNumber = Number(qty);
  const pct = Number.isFinite(filledNumber) && Number.isFinite(qtyNumber) && qtyNumber > 0
    ? Math.max(0, Math.min(100, (filledNumber / qtyNumber) * 100))
    : undefined;
  const orderKey = text(data['clientOrderId']) || text(data['orderId']);
  const liquidation = text(data['kind']) === 'liquidation';
  const target = instrument === '' ? t('executor.chat.order.fallback') : instrument;
  return {
    ...base,
    kind: 'venue',
    orderKind: 'order',
    ...(orderKey === '' ? {} : { orderKey }),
    ...(orderKey === '' ? {} : { stages: [liquidation ? t('executor.chat.order.liquidated') : orderStatusLabel(t, status)] }),
    title: liquidation ? t('executor.chat.order.liquidatedTitle', { target }) : orderTitle(t, status, instrument),
    event: liquidation ? t('executor.chat.event.risk') : t('executor.chat.event.order'),
    status: liquidation
      ? { label: t('executor.chat.order.liquidated'), tone: 'bad' }
      : { label: orderStatusLabel(t, status), tone: orderTone(status) },
    ...(text(data['reason']) === '' ? {} : { body: text(data['reason']) }),
    meta: metaOf([
      ...(executorId === '' ? [] : [executorOf(t, view, executorId)]),
      ...(text(data['clientOrderId']) === '' ? [] : [text(data['clientOrderId'])]),
    ]),
    fields: compact([
      field(t('executor.chat.field.side'), sideText(t, data['side']), sideTone(data['side'])),
      field(t('executor.chat.field.qty'), qty),
      field(t('executor.chat.field.price'), price),
      ...(filled === '' ? [] : [field(t('executor.chat.field.filled'), filled)]),
    ]),
    ...(pct === undefined ? {} : { fill: { text: `${filled} / ${qty}`, pct, ...(price === '' ? {} : { value: `@ ${price}` }) } }),
  };
}

function fillRow(t: Translate, event: ActivityEventView, view: ExecutorSessionView, data: Record<string, unknown>): ChatRow {
  const qty = scalar(data['qty']);
  const price = scalar(data['price']);
  const fee = scalar(data['fee']);
  const instrument = instrumentTickerOf(instrumentRefOf(data['instrument'])) ?? '';
  const executorId = text(data['executorId']);
  const orderKey = text(data['clientOrderId']) || text(data['orderId']);
  const source = text(data['source']) || 'session';
  /* 外部成交与对账补记是两种要用户看见的来源；平衡模式不显示 meta，写进标题。 */
  const title = instrument === '' ? t('executor.chat.fill.title')
    : source === 'external' ? t('executor.chat.fill.externalTitled', { instrument })
      : source === 'reconciled' ? t('executor.chat.fill.reconciledTitled', { instrument })
        : t('executor.chat.fill.titled', { instrument });
  return {
    seq: event.seq,
    id: `event:${String(event.seq)}`, priority: 'high', time: event.time, kind: 'venue',
    orderKind: 'fill',
    ...(orderKey === '' ? {} : { orderKey, stages: [t('executor.chat.fill.status')] }),
    title,
    event: t('executor.chat.event.fill'), status: { label: t('executor.chat.fill.status'), tone: 'ok' },
    meta: metaOf([
      ...(executorId === '' ? [] : [executorOf(t, view, executorId)]),
      fillSourceLabel(t, source),
    ]),
    fields: compact([
      field(t('executor.chat.field.side'), sideText(t, data['side']), sideTone(data['side'])),
      field(t('executor.chat.field.qty'), qty),
      field(t('executor.chat.field.price'), price),
      field(t('executor.chat.field.fee'), fee),
    ]),
    fill: { text: `${qty} @ ${price}`, pct: 100, ...(fee === '' ? {} : { value: t('executor.chat.fill.fee', { fee }) }) },
  };
}

function activityRowRaw(t: Translate, event: ActivityEventView, view: ExecutorSessionView, results: ReadonlyMap<string, string>): ChatRow | undefined {
  const data = objectOf(event.data) ?? {};
  const base = { seq: event.seq, id: `event:${String(event.seq)}`, priority: 'normal' as const, time: event.time };
  if (event.type === 'title/title') return undefined;
  /* plugin: 是执行器自己的账本（信封 ignorable），不是对话事实。 */
  if (event.type.startsWith('plugin:')) return undefined;
  if (event.type.startsWith('session/')) return sessionRow(t, event, view, data);
  if (event.type.startsWith('order/')) return orderRow(t, event, view, data);
  if (event.type === 'fill/fill') return fillRow(t, event, view, data);
  /*
   * 这几个是内部机制，payload 里的定义/参数本来就不上 wire，对话里只剩 id；
   * 它们属于轨迹，不该在对话里摊成「未知事件」。
   */
  if (event.type.startsWith('trigger/') || event.type === 'market/observation' || event.type === 'account/config') return undefined;

  switch (event.type) {
    case 'link/agent-opened':
    case 'link/agent-closed': {
      const agent = text(data['agentSessionId']);
      return {
        ...base, priority: 'low', kind: 'system',
        title: event.type === 'link/agent-opened' ? t('executor.chat.link.opened') : t('executor.chat.link.closed'),
        event: t('executor.chat.event.status'), tone: event.type === 'link/agent-opened' ? 'ok' : 'muted',
        ...(agent === '' ? {} : { meta: [agent] }),
      };
    }
    case 'strategy/revision': {
      const revision = scalar(data['revision']);
      return {
        ...base, priority: 'low', kind: 'system',
        title: t('executor.chat.strategy.revised'), event: t('executor.chat.event.change'), tone: 'info',
        ...(revision === '' ? {} : { meta: [`v${revision}`] }),
      };
    }
    case 'scheduler/armed': return {
      ...base, priority: 'low', kind: 'system', title: t('executor.chat.clock.started'), event: t('executor.chat.event.schedule'), tone: 'ok',
      ...(text(objectOf(data['schedule'])?.['kind']) === '' ? {} : { body: t('executor.chat.clock.schedule', { kind: text(objectOf(data['schedule'])?.['kind']) }) }),
    };
    case 'scheduler/tick': return {
      ...base, priority: 'low', kind: 'system',
      title: t('executor.chat.clock.tick', { bars: scalar(data['evaluated']) || t('executor.dash') }),
      event: t('executor.chat.event.schedule'), tone: 'info',
      body: t('executor.chat.clock.coalesced', { count: scalar(data['fired']) || '0' }),
    };
    case 'scheduler/coalesced': return {
      ...base, priority: 'low', kind: 'system', title: t('executor.chat.clock.coalescedTitle'), event: t('executor.chat.event.schedule'), tone: 'info',
      body: t('executor.chat.clock.pending', { count: scalar(data['pendingCount']) || t('executor.dash') }),
    };
    case 'scheduler/stalled': return {
      ...base, priority: 'high', kind: 'system', title: t('executor.chat.clock.stalled'), event: t('executor.chat.event.schedule'), tone: 'warn',
      body: t('executor.chat.clock.late', { ms: scalar(data['lateMs']) || '0' }),
    };
    case 'scheduler/stopped': return {
      ...base, priority: 'low', kind: 'system', title: t('executor.chat.clock.stopped'), event: t('executor.chat.event.schedule'), tone: 'muted',
      ...(reasonText(t, data['reason']) === '' ? {} : { body: reasonText(t, data['reason']) }),
    };
    case 'cycle/start': {
      const cycle = text(data['cycleId']) || scalar(data['turn']);
      const stimulus = objectOf(data['stimulus']);
      const cause = text(stimulus?.['cause']);
      const bars = typeof stimulus?.['barCount'] === 'number' ? stimulus['barCount'] : undefined;
      return {
        ...base, priority: 'high', kind: 'turn',
        ...(cause === '' ? {} : { turnCause: cause }),
        ...(bars === undefined ? {} : { turnBars: bars }),
        ...(cycle === '' ? {} : { turnKey: cycle }),
        ...(typeof data['turn'] === 'number' ? { turnNumber: data['turn'] } : {}),
        title: t('executor.chat.turn.start', { turn: cycle || t('executor.dash') }),
        event: t('executor.chat.event.turn'),
        meta: metaOf([
          new Date(event.time).toLocaleTimeString(dateLocale(t), { hour: '2-digit', minute: '2-digit', hour12: false }),
          text(stimulus?.['cause']) === 'bar' ? t('executor.chat.turn.causeBar')
            : text(stimulus?.['cause']) === 'schedule' ? t('executor.chat.turn.causeSchedule') : '',
          typeof stimulus?.['barCount'] === 'number' ? t('executor.chat.turn.bars', { count: scalar(stimulus['barCount']) }) : '',
        ]),
      };
    }
    case 'cycle/end': {
      const cycle = text(data['cycleId']) || scalar(data['turn']);
      return {
        ...base, priority: 'high', kind: 'turn', turnClosed: true,
        ...(text(data['reason']) === '' ? {} : { turnReason: text(data['reason']) }),
        ...(cycle === '' ? {} : { turnKey: cycle }),
        ...(typeof data['turn'] === 'number' ? { turnNumber: data['turn'] } : {}),
        title: t('executor.chat.turn.end', { turn: cycle || t('executor.dash') }),
        event: t('executor.chat.event.turn'),
        meta: metaOf([
          new Date(event.time).toLocaleTimeString(dateLocale(t), { hour: '2-digit', minute: '2-digit', hour12: false }),
          reasonText(t, data['reason']),
        ]),
      };
    }
    case 'inject/prepared':
    case 'inject/sent':
    case 'inject/delivered':
    case 'inject/failed': {
      const status = event.type.slice('inject/'.length);
      const agentSessionId = text(data['agentSessionId']);
      const failed = status === 'failed';
      return {
        ...base, priority: failed ? 'high' : 'normal', kind: 'system', service: true,
        title: failed ? t('executor.chat.inject.failed')
          : status === 'delivered' ? t('executor.chat.inject.handedOff')
            : t('executor.chat.inject.title', { agent: agentSessionId || t('executor.dash') }),
        event: t('executor.chat.event.inject'),
        tone: failed ? 'bad' : 'ok',
        ...(failed ? { body: text(data['reason']) || t('executor.chat.inject.failed') } : {}),
        ...(text(objectOf(data['source'])?.['kind']) === '' ? {} : { meta: [text(objectOf(data['source'])?.['kind']) + ' · ' + text(objectOf(data['source'])?.['key'])] }),
      };
    }
    case 'agent/turn': return {
      ...base, priority: 'normal', kind: 'agent',
      title: t('executor.chat.inject.turn', { agent: text(data['agentSessionId']) || t('executor.dash') }),
      event: t('executor.chat.event.inject'),
      ...(text(data['decision']) === '' ? {} : { status: { label: text(data['decision']), tone: 'info' } }),
    };
    case 'policy/set': return {
      ...base, priority: 'low', kind: 'system', title: t('executor.chat.policy.title', { policy: text(data['policyId']) || t('executor.dash') }),
      event: t('executor.chat.event.risk'), tone: 'info',
      meta: metaOf([text(data['by']) === '' ? '' : text(data['by']), scalar(data['version']) === '' ? '' : `v${scalar(data['version'])}`]),
    };
    case 'risk/liquidation': {
      const target = instrumentTickerOf(instrumentRefOf(data['instrument'])) ?? t('executor.chat.order.fallback');
      return {
        ...base, priority: 'high', kind: 'system', service: true,
        title: t('executor.chat.risk.liquidation', { target }),
        event: t('executor.chat.event.risk'), tone: 'bad',
        body: t('executor.chat.risk.liquidationBody'),
      };
    }
    case 'risk/kill-switch': return {
      ...base, priority: 'high', kind: 'system', service: true,
      title: data['latched'] === true ? t('executor.chat.risk.killSwitch') : t('executor.chat.risk.killSwitchCleared'),
      event: t('executor.chat.event.risk'), tone: data['latched'] === true ? 'bad' : 'ok',
      ...(text(data['reason']) === '' ? {} : { body: text(data['reason']) }),
    };
    case 'market/watch-opened':
    case 'market/watch-closed':
    case 'market/watch-degraded':
    case 'market/watch-truncated':
    case 'market/gap': {
      const marketTitle = event.type === 'market/watch-degraded' ? t('executor.chat.market.degraded')
        : event.type === 'market/watch-truncated' ? t('executor.chat.market.truncated')
          : event.type === 'market/gap' ? t('executor.chat.market.gap')
            : event.type === 'market/watch-closed' ? t('executor.chat.market.closed')
              : t('executor.chat.market.opened');
      return {
      ...base, priority: 'low', kind: 'system', title: `${marketTitle} · ${text(data['watchId']) || t('executor.dash')}`,
      event: t('executor.chat.event.schedule'), tone: event.type === 'market/gap' || event.type === 'market/watch-degraded' ? 'warn' : 'info',
      ...(text(data['reason']) === '' ? {} : { body: text(data['reason']) }),
      };
    }
    case 'log/repaired': return {
      ...base, priority: 'high', kind: 'system', service: true, title: t('executor.chat.log.repaired'), event: t('executor.chat.event.status'), tone: 'warn',
      body: t('executor.chat.log.truncated', { seq: scalar(data['truncatedToSeq']) || t('executor.dash') }),
    };
    case 'checkpoint/created': return {
      ...base, priority: 'low', kind: 'system', title: t('executor.chat.session.updated'), event: t('executor.chat.event.status'), tone: 'muted',
      body: scalar(data['coversThroughSeq']),
    };
    case 'action/call': {
      const target = objectOf(data['target']);
      const actor = text(data['actor']);
      const name = text(data['name']);
      const actionId = text(data['actionId']);
      const executorId = text(target?.['executorId']) || text(data['executorId']);
      const executor = executorId === '' ? '' : executorOf(t, view, executorId);
      const admission = text(data['admission']);
      const resultStatus = results.get(actionId);
      const result = resultStatus === undefined
        ? { label: t('executor.chat.result.pending'), tone: 'warn' as const }
        : {
          label: ACTION_RESULT_LABEL[resultStatus] === undefined ? t('executor.chat.result.handled') : t(ACTION_RESULT_LABEL[resultStatus]!),
          tone: resultStatus === 'rejected' ? 'bad' as const : resultStatus === 'accepted' ? 'ok' as const : 'warn' as const,
        };
      /* 风控裁决与动作同一个 actionId：决策卡里直接给出拒绝理由，而不是另一行。 */
      const assess = actionId === '' ? undefined : (view.activity ?? []).find((entry) => {
        if (entry.type !== 'risk/assess') return false;
        const payload = objectOf(entry.data);
        return text(payload?.['actionId']) === actionId;
      });
      const assessData = assess === undefined ? undefined : objectOf(assess.data);
      const verdict = text(assessData?.['verdict']);
      const blocked = verdict === 'deny' || verdict === 'reject' || verdict === 'block';
      /* 提醒本身值得看见；但如果这笔动作已经转成审批，审批块会承担同一事实，避免重复。 */
      const hasApproval = actionId !== '' && view.approvals.some((entry) => entry.actionId === actionId);
      const risky = blocked || (verdict === 'warn' && !hasApproval);
      const risk = assessData === undefined || !risky ? undefined : {
        label: blocked ? t('executor.chat.risk.verdictLabel') : t('executor.chat.risk.warnLabel'),
        rule: text(assessData['reason']) || actionName(t, name),
        tone: (blocked ? 'bad' : 'warn') as ChatTone,
      };
      /*
       * activity 会把 action/call 的 args 摊平成标量（只放行展示字段）；旧 fixture/事件
       * 仍可能直接带 args。两处都读，决策卡在真实会话里才有标的/方向/数量/价格。
       */
      const flatArgs = (() => {
        const args = { ...(objectOf(data['args']) ?? {}) };
        for (const key of ['instrument', 'side', 'type', 'qty', 'price', 'referencePrice', 'stopPrice', 'clientOrderId', 'timeInForce']) {
          if (args[key] === undefined && data[key] !== undefined) args[key] = data[key];
        }
        if (args['reduceOnly'] === undefined && data['reduceOnly'] === true) args['reduceOnly'] = true;
        return args;
      })();
      return {
        ...base,
        priority: 'high',
        kind: actor === 'agent' ? 'agent' : actor === 'human' ? 'user' : 'executor',
        title: blocked ? t('executor.chat.risk.blockedHeadline') : actionName(t, name),
        event: t('executor.chat.event.action'),
        ...(result === undefined ? {} : { status: result }),
        ...(risk === undefined ? {} : { risk }),
        meta: metaOf([
          ...(executor === '' ? [] : [executor]),
          ...(admission === '' ? [] : [t('executor.chat.admissionMeta', { value: admissionText(t, admission) })]),
          ...(actionId === '' ? [] : [actionId]),
        ]),
        ...(text(data['rationale']) === '' ? {} : { body: text(data['rationale']) }),
        fields: actionFields(t, flatArgs),
        actionId,
        ...(name === '' ? {} : { actionName: name }),
      };
    }
    /*
     * 宿主在动作根本没被接纳时写 `action/rejected`（agent 未绑定、actionId 重复）。
     * 它没有 actor 字段，按同一 actionId 的 action/call 还原发送者；找不到就留系统行。
     */
    case 'action/rejected': {
      const actionId = text(data['actionId']);
      const call = (view.activity ?? []).find((entry) => {
        if (entry.type !== 'action/call') return false;
        const payload = objectOf(entry.data);
        return text(payload?.['actionId']) === actionId;
      });
      const callData = call === undefined ? undefined : objectOf(call.data);
      const actor = text(callData?.['actor']);
      const name = text(callData?.['name']);
      return {
        ...base, priority: 'high', kind: actor === 'agent' ? 'agent' : actor === 'human' ? 'user' : 'executor',
        title: t('executor.chat.action.rejectedTitle', { action: actionName(t, name) }),
        event: t('executor.chat.event.action'), tone: 'bad',
        status: { label: t('executor.chat.action.rejectedStatus'), tone: 'bad' },
        ...(text(data['reason']) === '' ? {} : { body: text(data['reason']) }),
        actionId,
        ...(name === '' ? {} : { actionName: name }),
      };
    }
    // 动作结果并回 action/call 的状态,不再单独占一张“动作已受理”卡片。
    case 'action/result': return undefined;
    case 'risk/assess': {
      const verdict = text(data['verdict']);
      const reason = text(data['reason']);
      /* 放行是例行过程，不单独占一行；拒绝/提醒才值得被看见（决策卡里还会再引一次理由）。 */
      if (verdict === 'allow' || verdict === 'pass' || verdict === 'approve') return undefined;
      const verdictKey = VERDICT_LABEL[verdict];
      return {
        ...base,
        priority: verdict === 'deny' || verdict === 'reject' || verdict === 'block' || verdict === 'warn' || verdict === 'ask' ? 'high' : 'low',
        kind: 'system',
        actionId: text(data['actionId']),
        title: t('executor.chat.verdict.title', { verdict: verdictKey === undefined ? t('executor.chat.verdict.assessed') : t(verdictKey) }),
        event: t('executor.chat.event.risk'),
        tone: verdict === 'deny' || verdict === 'reject' || verdict === 'block' ? 'bad' : verdict === 'warn' ? 'warn' : 'ok',
        ...(reason === '' ? {} : { body: reason }),
      };
    }
    case 'venue/call': {
      const executorId = text(data['executorId']);
      const executor = executorId === '' ? t('executor.chat.venue.executorFallback') : executorOf(t, view, executorId);
      const requestId = text(data['requestId']);
      return {
        ...base, priority: 'low', kind: 'venue',
        title: t('executor.chat.venue.request', { executor }),
        event: t('executor.chat.event.venue'),
        status: { label: t('executor.chat.venue.waiting'), tone: 'info' },
        meta: metaOf([
          ...(requestId === '' ? [] : [t('executor.chat.venue.requestId', { id: requestId })]),
          ...(text(data['method']) === '' ? [] : [text(data['method'])]),
        ]),
      };
    }
    case 'venue/result': {
      const executorId = text(data['executorId']);
      const status = text(data['status']);
      const latency = scalar(data['latencyMs']);
      return {
        ...base, priority: 'low', kind: 'venue',
        title: t('executor.chat.venue.returned', { executor: executorId === '' ? t('executor.chat.venue.executorFallback') : executorOf(t, view, executorId) }),
        event: t('executor.chat.event.venue'),
        status: status === 'error'
          ? { label: t('executor.chat.venue.failed'), tone: 'bad' }
          : { label: t('executor.chat.venue.returnedShort'), tone: 'ok' },
        ...(latency === '' ? {} : { body: `${latency} ms` }),
      };
    }
    case 'venue/error': return {
      ...base, priority: 'high', kind: 'venue', title: t('executor.chat.venue.errorTitle'), event: t('executor.chat.event.venue'),
      status: { label: t('executor.chat.venue.failed'), tone: 'bad' },
      body: t('executor.chat.venue.errorBody'),
    };
    case 'book/snapshot': {
      const balances = objectOf(data['balances']);
      const equity = scalar(balances?.['equity']);
      const currency = text(balances?.['currency']);
      const positions = Array.isArray(data['positions']) ? data['positions'].length : 0;
      return {
        ...base, priority: 'normal', kind: 'system', title: t('executor.chat.account.snapshot'), event: t('executor.chat.event.balance'), tone: 'info',
        ...(equity === '' && positions === 0 ? {} : { body: [equity === '' ? '' : `${currency} ${equity}`, positions === 0 ? '' : String(positions)].filter((part) => part !== '').join(' · ') }),
      };
    }
    case 'error/raised':
    case 'error/cleared': return {
      ...base, priority: event.type === 'error/raised' ? 'high' : 'low', kind: 'system', service: true,
      title: event.type === 'error/raised' ? t('executor.chat.error.title') : t('executor.chat.error.cleared'),
      event: t('executor.chat.event.error'),
      tone: event.type === 'error/raised' ? 'bad' : 'ok',
      body: text(data['message']) || text(data['code']) || t('executor.chat.session.failedBody'),
    };
    default: {
      // 审批卡由 view.approvals 投影,不再为 approval/* 事件重复画一条通知。
      if (event.type.startsWith('approval/')) return undefined;
      if (event.type.startsWith('reconcile/')) {
        const status = event.type.slice('reconcile/'.length);
        /*
         * `reconcile/started` 是每 5 分钟一次的例行对账，不是差异：画成
         * 「发现对账差异」会让一次没有差异的对账看起来像坏了。只有 drift
         * 才是差异，started 只是「对账进行中」。
         *
         * 差异的种类/标的只在 `reconcile/drift` 上；drift 与 resolved 会并进同一个
         * 节点，行取最后一条事件后这些字段就丢了，所以从投影里按 driftId 补回来。
         * 账户归属同理：resolved 事件不带 executorId/accountId。
         */
        const driftId = text(data['driftId']);
        const reconcileView = driftId === '' ? undefined : view.reconcile.find((entry) => entry.driftId === driftId);
        const executorId = text(data['executorId']) || reconcileView?.executorId || '';
        const accountId = text(data['accountId']) || reconcileView?.accountId || '';
        const reason = text(data['reason']);
        const outstanding = data['outstanding'] === true || reconcileView?.outstanding === true;
        const resolvedBy = text(data['resolvedBy']) || text(data['by']) || reconcileView?.resolvedBy || '';
        const driftCount = scalar(data['driftCount']);
        const terminal = status === 'failed' || status === 'finished' || status === 'resolved';
        /* 终局失败是服务日志；运行中的对账失败仍是异常卡（要给出重试/拉闸）。 */
        const failedSession = status === 'failed' && view.status === 'failed';
        const decision = text(data['decision']) || reconcileView?.decision || '';
        const policyId = text(data['policyId']) || reconcileView?.policyId || '';
        /* 只有需要人/Agent 决定的对账差异才占一张异常卡；自动采纳与例行对账进系统过程。 */
        const needsAttention = (status === 'failed' && !failedSession)
          || (status === 'drift' && decision !== 'adopt' && decision !== 'ignore')
          || (status === 'resolved' && outstanding);
        const card = !failedSession && needsAttention;
        const copy = (card || status === 'resolved') && reconcileView !== undefined
          ? reconcileCopy(t, view, reconcileView, { detailed: false })
          : undefined;
        /* 差异的具体内容只属于 drift / resolved；对账失败这一行讲的是失败本身。 */
        const subject = status === 'resolved' ? copy?.subject : undefined;
        /* 自动收口没有卡片，这一行必须说清策略怎么处理的，而不是只报处理人。 */
        const handling = status === 'resolved' && !outstanding
          ? reconcileHandling(t, { decision, policyId, by: resolvedBy })
          : '';
        const body = status === 'failed'
          ? (reason === '' ? undefined : reason)
          : status === 'resolved'
            ? (outstanding
              ? copy?.body
              : ([subject, handling].filter((part): part is string => part !== undefined && part !== '').join(' · ') || undefined))
            : status === 'finished'
              ? (driftCount === '' ? undefined : driftCount === '0' ? t('executor.chat.reconcile.noDiff') : t('executor.chat.reconcile.driftCount', { count: driftCount }))
              : card ? copy?.body : undefined;
        const statusLabel = status === 'failed' ? { label: t('executor.chat.venue.failed'), tone: 'bad' as const }
          : status === 'resolved' ? { label: outstanding ? t('executor.chat.reconcile.outstanding') : t('executor.chat.reconcile.resolved'), tone: outstanding ? 'bad' as const : 'ok' as const }
            : status === 'finished' ? { label: driftCount === '' || driftCount === '0' ? t('executor.chat.reconcile.noDiff') : t('executor.chat.reconcile.count', { count: driftCount }), tone: 'ok' as const }
              : undefined;
        return {
          ...base,
          priority: status === 'started' || status === 'snapshot' || status === 'finished' ? 'normal' : 'high',
          kind: failedSession || !needsAttention ? 'system' : 'reconcile',
          /*
           * 对账失败与终局对账是用户要直接看见的服务事实，留在正文日志里；
           * 例行 started/snapshot 与自动采纳进系统过程折叠。
           */
          ...(failedSession || (status === 'finished' && (view.status === 'stopped' || view.status === 'failed')) || (status === 'resolved' && !outstanding) || (status === 'drift' && !needsAttention)
            ? { service: true as const }
            : {}),
          title: status === 'resolved' ? (outstanding ? t('executor.chat.reconcile.outstandingTitle') : t('executor.chat.reconcile.resolved'))
            : status === 'failed' ? (failedSession ? t('executor.chat.reconcile.finalFailed') : t('executor.chat.reconcile.failed'))
              : status === 'started' || status === 'snapshot' ? t('executor.chat.reconcile.progress')
                : status === 'finished' ? t('executor.chat.reconcile.finished')
                  : t('executor.chat.reconcile.drift'),
          event: status === 'drift' ? t('executor.chat.event.diff') : t('executor.chat.event.reconcile'),
          tone: status === 'failed' ? 'bad' : status === 'resolved' || status === 'finished' ? (outstanding ? 'bad' : 'ok') : status === 'started' || status === 'snapshot' ? 'info' : 'warn',
          ...(statusLabel === undefined ? {} : { status: statusLabel }),
          ...(decision === '' ? {} : { reconcileDecision: decision }),
          ...(driftId === '' ? {} : { driftId }),
          reconcileState: status,
          turnEndTime: terminal ? event.time : undefined,
          ...(body === undefined ? {} : { body }),
          meta: metaOf([
            ...(executorId === '' ? [] : [executorOf(t, view, executorId)]),
            ...(accountId === '' ? [] : [accountId]),
          ]),
          ...(card && copy !== undefined ? { fields: copy.fields } : {}),
        };
      }
      if (event.type.startsWith('stream/')) return {
        ...base, priority: event.type.includes('disconnected') ? 'high' : 'low', kind: 'system',
        title: event.type.includes('disconnected') ? t('executor.chat.stream.disconnected') : t('executor.chat.stream.connected'),
        event: t('executor.chat.event.connection'),
        tone: event.type.includes('disconnected') ? 'warn' : 'ok',
      };
      return {
        ...base, priority: 'low', kind: 'system',
        title: t('executor.chat.event.sessionFallback'), event: t('executor.chat.event.status'),
        unknown: { type: event.type, payload: event.data },
      };
    }
  }
}

function activityRow(t: Translate, event: ActivityEventView, view: ExecutorSessionView, results: ReadonlyMap<string, string>): ChatRow | undefined {
  const row = activityRowRaw(t, event, view, results);
  return row === undefined ? undefined : { ...row, seq: event.seq, rawType: event.type };
}

function approvalRow(t: Translate, approval: ApprovalView, view: ExecutorSessionView): ChatRow {
  const executorId = approval.target.kind === 'executor' ? approval.target.executorId : '';
  const decided = approval.outcome === 'approved' || approval.outcome === 'rejected' || approval.outcome === 'timeout';
  return {
    id: `approval:${approval.actionId}`,
    priority: 'high',
    kind: 'approval',
    time: approval.deadline === undefined ? 0 : Math.max(0, approval.deadline - approval.remainingMs),
    title: approval.order === undefined ? t('executor.chat.approval.request') : humanizeOrder(t, approval.order),
    body: approval.reason,
    actionId: approval.actionId,
    status: decided
      ? {
        label: approval.outcome === 'approved' ? t('executor.chat.approval.approved') : approval.outcome === 'timeout' ? t('executor.chat.approval.timeout') : t('executor.chat.approval.rejected'),
        tone: approval.outcome === 'approved' ? 'ok' : approval.outcome === 'timeout' ? 'warn' : 'bad',
      }
      : { label: t('executor.chat.approval.pending'), tone: 'warn' },
    meta: metaOf([
      ...(executorId === '' ? [] : [executorOf(t, view, executorId)]),
      t('executor.chat.policyMeta', { policy: policyText(t, approval.policy) }),
    ]),
    fields: compact([field(t('executor.chat.field.notional'), approval.notional)]),
  };
}

/**
 * 一张订单只留一张卡：把 pending/submitted/filled 等阶段按 clientOrderId
 * 合并，卡面用最新状态，detailed 再展开阶段轨迹。这对应 Tool 卡按 callId
 * 把 preparing/start/result 收在同一张卡里的做法，避免同一笔订单刷满列表。
 */
function mergeOrderRows(rows: readonly ChatRow[]): readonly ChatRow[] {
  const groups = new Map<string, ChatRow[]>();
  const rest: ChatRow[] = [];
  for (const row of rows) {
    if (row.orderKey === undefined) {
      rest.push(row);
      continue;
    }
    const group = groups.get(row.orderKey);
    if (group === undefined) groups.set(row.orderKey, [row]);
    else group.push(row);
  }
  for (const [key, group] of groups) {
    const ordered = [...group].sort((left, right) => left.time - right.time || left.id.localeCompare(right.id));
    const orderStages = ordered.filter((row) => row.orderKind !== 'fill');
    const fillStages = ordered.filter((row) => row.orderKind === 'fill');
    const base = (orderStages.length > 0 ? orderStages : fillStages)[orderStages.length > 0 ? orderStages.length - 1 : fillStages.length - 1]!;
    const latestFill = fillStages[fillStages.length - 1];
    const stages = [...new Set(ordered.map((row) => row.status?.label).filter((label): label is string => label !== undefined))];
    const fill = latestFill?.fill ?? [...ordered].reverse().find((row) => row.fill !== undefined)?.fill;
    rest.push({
      ...base,
      id: `order:${key}`,
      time: ordered[ordered.length - 1]!.time,
      ...(fill === undefined ? {} : { fill }),
      ...(stages.length === 0 ? {} : { stages }),
    });
  }
  return rest.sort((left, right) => left.time - right.time || left.id.localeCompare(right.id));
}

/**
 * 一轮只留一条分隔线：turn/start 的触发信息与 turn/end 的结果合成一行，
 * 而不是在列表里画「第 N 轮」「第 N 轮结束」两条。运行中的轮次仍保留 start。
 */
function mergeTurnRows(rows: readonly ChatRow[]): readonly ChatRow[] {
  const groups = new Map<string, ChatRow[]>();
  const rest: ChatRow[] = [];
  for (const row of rows) {
    if (row.turnKey === undefined) {
      rest.push(row);
      continue;
    }
    const group = groups.get(row.turnKey);
    if (group === undefined) groups.set(row.turnKey, [row]);
    else group.push(row);
  }
  for (const [key, group] of groups) {
    const ordered = [...group].sort((left, right) => left.time - right.time || left.id.localeCompare(right.id));
    const first = ordered[0]!;
    const last = ordered[ordered.length - 1]!;
    const meta = [...new Set([...(first.meta ?? []), ...(last.meta ?? [])])];
    const endTime = last.turnEndTime ?? (last.turnClosed === true ? last.time : undefined);
    rest.push({
      ...first,
      id: `turn:${key}`,
      /* 合并后的轮次行是折叠控件，落在轮次开始处；`turnClosed` 仍取结束事件。 */
      time: first.time,
      title: first.title,
      turnClosed: last.turnClosed === true,
      ...(endTime === undefined ? {} : { turnEndTime: endTime }),
      ...(last.turnReason === undefined ? {} : { turnReason: last.turnReason }),
      ...(meta.length === 0 ? { meta: undefined } : { meta }),
    });
  }
  return rest.sort((left, right) => left.time - right.time || left.id.localeCompare(right.id));
}

export function buildChatRows(
  view: ExecutorSessionView,
  t: Translate = LOCAL_TRANSLATE,
  selectedAccountIds: readonly string[] = [],
  activity: readonly ActivityEventView[] = view.activity ?? [],
): readonly ChatRow[] {
  const keep = (event: ActivityEventView): boolean => {
    if (selectedAccountIds.length === 0) return true;
    const data = objectOf(event.data) ?? {};
    const target = objectOf(data['target']);
    const accountId = text(data['accountId']) || text(data['account']) || text(target?.['accountId']);
    return accountId === '' || selectedAccountIds.includes(accountId);
  };
  /*
   * 空轮次的 cycle 事件不进对话；轮次本身仍留在视图里给轨迹页。
   * 用 turnSeq/endSeq 精确匹配，避免误伤有动作的同 seq 区间。
   */
  const emptyTurnSeqs = new Set<number>();
  for (const turn of view.turns ?? []) {
    if (turn.status !== 'closed') continue;
    if (turn.reason !== 'heartbeat' && turn.reason !== 'completed') continue;
    if (turn.steps === undefined || turn.steps > 1) continue;
    if (turn.anchorSeq !== undefined) emptyTurnSeqs.add(turn.anchorSeq);
    if (turn.turnSeq !== undefined) emptyTurnSeqs.add(turn.turnSeq);
    if (turn.endSeq !== undefined) emptyTurnSeqs.add(turn.endSeq);
  }
  const visibleActivity = emptyTurnSeqs.size === 0
    ? activity
    : activity.filter((event) => !(
      (event.type === 'cycle/start' || event.type === 'cycle/end' || event.type === 'scheduler/tick')
      && emptyTurnSeqs.has(event.seq)
    ));

  const approvals = new Map<string, ChatRow>();
  for (const approval of view.approvals) approvals.set(approval.actionId, approvalRow(t, approval, view));
  /** 待审批的 actionId 只留审批线程；已裁决的审批还要留动作本身，才看得到谁在什么之上做的决定。 */
  const pendingApprovalIds = new Set(view.approvals.filter((approval) => approval.outcome === undefined).map((approval) => approval.actionId));
  const approvalIds = new Set(approvals.keys());
  if (visibleActivity.length > 0) {
    const results = new Map<string, string>();
    for (const event of visibleActivity) {
      if (event.type !== 'action/result') continue;
      const data = objectOf(event.data) ?? {};
      const actionId = text(data['actionId']);
      if (actionId !== '' && text(data['status']) !== '') results.set(actionId, text(data['status']));
    }
    const rows = visibleActivity.filter(keep)
      .map((event) => activityRow(t, event, view, results))
      .filter((row): row is ChatRow => row !== undefined && (row.actionId === undefined || !pendingApprovalIds.has(row.actionId)));
    // 审批是独立事实:即使同一个 actionId 已经有动作气泡,也要画出审批线程。
    rows.push(...approvals.values());
    return mergeTurnRows(mergeOrderRows(rows));
  }
  const rows: ChatRow[] = [];
  const keepAccount = (accountId: string): boolean => selectedAccountIds.length === 0
    || accountId === ''
    || selectedAccountIds.includes(accountId);
  for (const item of view.inbox) {
    if (approvalIds.has(item.actionId)) continue;
    const executorId = item.executorId ?? (item.target.kind === 'executor' ? item.target.executorId : '');
    const accountId = item.accountId ?? (item.target.kind === 'executor' ? item.target.accountId : '');
    if (!keepAccount(accountId)) continue;
    rows.push({
      id: `inbox:${item.actionId}`,
      priority: 'high',
      kind: item.actor === 'human' ? 'user' : 'agent',
      time: item.time,
      title: item.actor === 'human' ? actionName(t, item.name) : `${actorText(t, item.actor)} ${actionName(t, item.name)}`,
      event: t('executor.chat.event.action'),
      status: item.status === 'settled'
        ? { label: item.result === 'rejected' ? t('executor.chat.approval.rejected') : t('executor.chat.result.handled'), tone: item.result === 'rejected' ? 'bad' : 'ok' }
        : { label: t('executor.chat.result.pending'), tone: 'warn' },
      meta: metaOf([
        ...(executorId === '' ? [] : [executorOf(t, view, executorId)]),
        t('executor.chat.admissionMeta', { value: admissionText(t, item.admission) }),
        item.actionId,
      ]),
      ...(item.rationale === undefined ? {} : { body: item.rationale }),
      actionId: item.actionId,
      ...(item.name === '' ? {} : { actionName: item.name }),
    });
  }
  for (const fill of view.fills) {
    if (!keepAccount(fill.accountId)) continue;
    rows.push({
      id: `fill:${fill.fillId}`,
      priority: 'high',
      kind: 'venue',
      time: fill.time ?? 0,
      title: fill.instrument === undefined ? t('executor.chat.fill.title') : t('executor.chat.fill.titled', { instrument: instrumentTickerOf(fill.instrument) ?? '' }),
      event: t('executor.chat.event.fill'),
      status: { label: t('executor.order.filled'), tone: 'ok' },
      meta: [executorOf(t, view, fill.executorId), fillSourceLabel(t, fill.source)],
      fields: compact([
        field(t('executor.chat.field.side'), sideText(t, fill.side), sideTone(fill.side)),
        field(t('executor.chat.field.qty'), fill.qty),
        field(t('executor.chat.field.price'), fill.price),
        field(t('executor.chat.field.fee'), fill.fee),
      ]),
      fill: { text: `${fill.qty} @ ${fill.price}`, pct: 100, ...(fill.fee === undefined ? {} : { value: t('executor.chat.fill.fee', { fee: fill.fee }) }) },
    });
  }
  rows.push(...approvals.values());
  for (const row of view.reconcile) {
    const copy = reconcileCopy(t, view, row, { detailed: false });
    const pending = row.status === 'drift' || row.outstanding === true;
    rows.push({
      id: `reconcile:${row.driftId}`, priority: 'high', kind: 'reconcile', time: row.seq,
      driftId: row.driftId,
      reconcileState: row.status,
      reconcileDecision: row.decision,
      title: pending ? (copy.subject ?? (row.status === 'resolved' ? t('executor.chat.reconcile.outstandingTitle') : t('executor.chat.reconcile.drift'))) : t('executor.chat.reconcile.resolved'),
      event: t('executor.chat.event.diff'), tone: row.outstanding === true ? 'bad' : row.status === 'resolved' ? 'ok' : 'warn',
      body: copy.body,
      meta: metaOf([
        ...(row.executorId === undefined ? [] : [executorOf(t, view, row.executorId)]),
        ...(row.accountId === undefined ? [] : [row.accountId]),
      ]),
      fields: copy.fields,
    });
  }
  return mergeTurnRows(mergeOrderRows(rows));
}

export type ChatHistoryStatus = 'idle' | 'loading' | 'pendingConsumption' | 'error';

/** Paged window owned by the page-level history store. */
