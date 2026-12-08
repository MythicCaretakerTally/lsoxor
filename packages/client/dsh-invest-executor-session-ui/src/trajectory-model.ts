// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 轨迹 tab 的纯投影：把会话日志的扁平事件序列折成
 * 「轮次分组 + 事件行 + 可搜索/筛选的时间轴」。
 *
 * 这里只回答问题，不画界面。分组规则来自 ui-trajectory 的启发
 * （turn-aware ledger），但事件形状是 executor 的：对话 tab 讲发生了什么，
 * 轨迹 tab 保留 seq、原始类型和完整字段，供事后核对。
 */
import type { ActivityEventView, ExecutorSessionView, InboxView } from 'dsh-invest-executor-api';
import { fallbackTranslate, type Translate } from './i18n.ts';
import {
  actionLabel,
  categoryLabel,
  createTrajectoryCopy,
  executorLabel,
  eventTitle,
  fieldLabel,
  fill,
  fillSourceLabel,
  filterLabel,
  modeLabel,
  orderStatusLabel,
  reasonLabel as copyReasonLabel,
  type TrajectoryCopy,
} from './trajectory-copy.ts';

export type TrajectoryCategory =
  | 'session' | 'link' | 'turn' | 'step' | 'clock' | 'market' | 'action' | 'risk'
  | 'venue' | 'order' | 'fill' | 'position' | 'account' | 'reconcile' | 'error'
  | 'title' | 'other';

export type TrajectoryTone = 'ok' | 'warn' | 'bad' | 'info' | 'muted';

export interface TrajectoryStatus {
  readonly label: string;
  readonly tone: TrajectoryTone;
}

/** 一行事实；primary 的几条会被压成行内摘要，其余只在展开后出现。 */
export interface TrajectoryFact {
  readonly label: string;
  readonly value: string;
  readonly primary?: boolean;
  readonly tone?: TrajectoryTone;
}

export interface TrajectoryRowModel {
  readonly id: string;
  readonly seq: number;
  readonly time: number;
  /** 原始事件类型；收件箱回退时是 `inbox/<status>`。 */
  readonly type: string;
  readonly category: TrajectoryCategory;
  readonly title: string;
  readonly summary: string;
  readonly tone: TrajectoryTone;
  readonly status?: TrajectoryStatus;
  readonly facts: readonly TrajectoryFact[];
  readonly body?: string;
  readonly data: unknown;
  readonly searchText: string;
}

export interface TrajectoryGroupModel {
  readonly id: string;
  readonly kind: 'turn' | 'session';
  readonly turn: number | null;
  readonly title: string;
  readonly startSeq: number;
  readonly endSeq: number;
  readonly startTime: number;
  readonly endTime: number;
  /** turn/end 的 reason（completed / heartbeat / denied / error / interrupted）。 */
  readonly reason?: string;
  /** turn/start 的 trigger，例如 `时钟 #18`。 */
  readonly trigger?: string;
  readonly rows: readonly TrajectoryRowModel[];
  readonly errorCount: number;
  readonly fallback: boolean;
}

export interface TrajectoryModel {
  readonly groups: readonly TrajectoryGroupModel[];
  readonly rows: number;
  readonly errors: number;
  readonly warnings: number;
  readonly startTime: number | null;
  readonly endTime: number | null;
  readonly spanMs: number;
  readonly categories: Readonly<Record<TrajectoryCategory, number>>;
  /** false 表示当前显示的是收件箱回退，而不是事件流。 */
  readonly fromActivity: boolean;
}

export type TrajectoryFilterId =
  | 'all' | 'action' | 'trade' | 'risk' | 'market' | 'venue' | 'books' | 'session' | 'error';

export interface TrajectoryFilterDef {
  readonly id: TrajectoryFilterId;
  readonly categories: readonly TrajectoryCategory[] | null;
}

export const TRAJECTORY_FILTERS: readonly TrajectoryFilterDef[] = [
  { id: 'all', categories: null },
  { id: 'action', categories: ['action'] },
  { id: 'trade', categories: ['order', 'fill'] },
  { id: 'risk', categories: ['risk'] },
  { id: 'market', categories: ['market', 'clock'] },
  { id: 'venue', categories: ['venue', 'reconcile'] },
  { id: 'books', categories: ['account', 'position'] },
  { id: 'session', categories: ['session', 'link', 'turn', 'step', 'title', 'other'] },
  { id: 'error', categories: ['error'] },
];

/** chip 文案跟着调用方下传的 `t`；id 与过滤集合是稳定的。 */
export function trajectoryFilterLabel(copy: TrajectoryCopy, id: TrajectoryFilterId): string {
  return filterLabel(copy, id);
}

export function trajectoryCategoryLabel(copy: TrajectoryCopy, category: TrajectoryCategory): string {
  return categoryLabel(copy, category);
}

const PRIMARY_KEYS: ReadonlySet<string> = new Set([
  'instrument', 'side', 'qty', 'price', 'fee', 'filledQty', 'avg', 'verdict', 'reason',
  'cause', 'barCount', 'coalescedCount', 'code', 'equity', 'cash', 'text', 'diff', 'resolvedBy',
  'pendingCount', 'schedule',
]);

const DENY_KEYS: ReadonlySet<string> = new Set([
  'target', 'args', 'approval', 'data', 'result', 'balances', 'margin', 'diff', 'rationale',
]);

const FACT_KEYS_EXACT: Readonly<Record<string, readonly string[]>> = {
  'action/call': [
    'name', 'instrument', 'side', 'type', 'qty', 'price', 'takeProfit', 'stopLoss', 'reduceOnly',
    'actor', 'admission', 'executorId', 'accountId', 'actionId',
  ],
  'action/result': ['actionId', 'approvalOutcome', 'approvalDecidedBy', 'approvalPolicy', 'approvalDeadline'],
  'action/rejected': ['actionId', 'reason'],
  'risk/assess': ['verdict', 'reason', 'policy', 'actionId', 'deadline'],
  'risk/kill-switch': ['reason', 'policy'],
  'venue/call': ['requestId', 'actionId', 'executorId', 'accountId', 'mode'],
  'venue/result': ['requestId', 'executorId', 'accountId', 'mode'],
  'venue/error': ['requestId', 'executorId'],
  'scheduler/tick': ['cause', 'evaluated', 'fired', 'selected', 'nextAt'],
  'scheduler/coalesced': ['pendingCount', 'causes'],
  'scheduler/armed': ['committedAt', 'nextAt', 'schedule'],
  'scheduler/stalled': ['lateMs', 'expectedAt', 'blockedBy'],
  'scheduler/stopped': ['reason', 'lastTickAt'],
  'session/created': ['by'],
  'session/started': ['by'],
  'session/recovered': ['previousOwner', 'gapMs', 'by'],
  'session/stopped': ['reason'],
  'session/failed': ['code', 'reason'],
  'cycle/start': ['cycleId'],
  'cycle/end': ['cycleId', 'reason'],
  'market/watch-opened': ['watchId', 'mode'],
  'market/watch-degraded': ['watchId', 'mode', 'reason'],
  'market/watch-closed': ['watchId', 'reason'],
  'market/watch-truncated': ['watchId', 'skipped'],
  'market/observation': ['watchId', 'at'],
  'market/gap': ['watchId', 'from', 'to', 'missingBars'],
  'book/snapshot': ['executorId', 'accountId', 'source'],
  'inject/prepared': ['injectionId', 'subscriptionId', 'agentSessionId', 'messageId'],
  'inject/sent': ['injectionId', 'at'],
  'inject/delivered': ['injectionId', 'agentSeq'],
  'inject/failed': ['injectionId', 'reason'],
  'agent/turn': ['agentSessionId', 'decision', 'seqFrom', 'seqTo'],
  'policy/set': ['policyId', 'version', 'by'],
  'trigger/fired': ['triggerId', 'fireId', 'occurrenceKey'],
  'trigger/closed': ['triggerId', 'fireId', 'outcome'],
  'error/raised': ['code', 'scope', 'retryable', 'message'],
  'error/cleared': ['code', 'scope'],
  'title/title': ['title'],
  'link/agent-opened': ['agentSessionId', 'by'],
  'link/agent-closed': ['agentSessionId', 'reason'],
  'fill/fill': ['qty', 'price', 'fee', 'source', 'orderId', 'executorId', 'accountId', 'mode'],
  'reconcile/resolved': ['diff', 'resolvedBy', 'executorId'],
};

const FACT_KEYS_GROUP: Readonly<Record<string, readonly string[]>> = {
  order: ['qty', 'price', 'executorId', 'accountId', 'mode', 'clientOrderId', 'orderId', 'kind'],
  reconcile: ['diff', 'resolvedBy', 'executorId', 'accountId'],
};

/** 时间轴在超过这个行数后退化成「每轮一段」，避免窄面板里出现上千个按钮。 */
const TIMELINE_MAX_SEGMENTS = 180;

const ALL_CATEGORIES: readonly TrajectoryCategory[] = [
  'session', 'link', 'turn', 'step', 'clock', 'market', 'action', 'risk', 'venue',
  'order', 'fill', 'position', 'account', 'reconcile', 'error', 'title', 'other',
];

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function scalarOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return '';
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

/** 本地时钟，精确到毫秒；轨迹是诊断面，不省略秒以下。 */
export function formatClockTime(time: number): string {
  if (!Number.isFinite(time) || time <= 0) return '—';
  const date = new Date(time);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

/** 时长：毫秒 → `340 ms` / `1.2 s` / `2m 05s` / `1h 02m`。 */
export function formatSpan(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '—';
  if (milliseconds < 1_000) return `${Math.round(milliseconds)} ms`;
  if (milliseconds < 60_000) return `${(milliseconds / 1_000).toFixed(1)} s`;
  if (milliseconds < 3_600_000) {
    const minutes = Math.floor(milliseconds / 60_000);
    const seconds = Math.floor((milliseconds % 60_000) / 1_000);
    return `${minutes}m ${pad(seconds)}s`;
  }
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  return `${hours}h ${pad(minutes)}m`;
}

/** 行与上一行（或轮次开始）的间隔；负值说明日志时间乱序。 */
export function formatDelta(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '—';
  return `+${formatSpan(milliseconds)}`;
}

export function reasonLabel(copy: TrajectoryCopy, reason: string | undefined): string {
  return copyReasonLabel(copy, reason);
}

function categoryOf(type: string): TrajectoryCategory {
  const prefix = type.includes('/') ? type.slice(0, type.indexOf('/')) : type;
  switch (prefix) {
    case 'session': case 'link': case 'turn': case 'step': case 'clock': case 'market':
    case 'action': case 'risk': case 'venue': case 'order': case 'fill': case 'position':
    case 'account': case 'reconcile': case 'error': case 'title':
      return prefix;
    case 'scheduler': return 'clock';
    case 'cycle': return 'turn';
    case 'book': return 'account';
    case 'inject': return 'action';
    case 'agent': return 'turn';
    case 'policy': return 'risk';
    case 'trigger': return 'market';
    case 'approval': return 'action';
    case 'stream': return 'market';
    default: return 'other';
  }
}

function statusOf(type: string, data: Record<string, unknown>, copy: TrajectoryCopy): TrajectoryStatus | undefined {
  if (type.startsWith('order/')) {
    const status = textOf(data['status']);
    const tone: TrajectoryTone = status === 'filled' ? 'ok'
      : status === 'rejected' || status === 'unknown' ? 'bad'
        : status === 'partial' ? 'warn'
          : status === 'canceled' || status === 'cancelled' || status === 'expired' ? 'muted'
            : 'info';
    return { label: orderStatusLabel(copy, status), tone };
  }
  switch (type) {
    case 'fill/fill': return { label: copy.orderStatus['filled']!, tone: 'ok' };
    case 'risk/assess': {
      const verdict = textOf(data['verdict']);
      return {
        label: copy.verdict[verdict] ?? copy.dash,
        tone: verdict === 'deny' ? 'bad' : verdict === 'ask' ? 'warn' : 'ok',
      };
    }
    case 'action/result': {
      const status = textOf(data['status']);
      return {
        label: copy.actionResult[status] ?? copy.dash,
        tone: status === 'rejected' ? 'bad' : status === 'accepted' ? 'ok' : 'warn',
      };
    }
    case 'action/rejected': return { label: copy.actionResult['rejected']!, tone: 'bad' };
    case 'step/end': {
      const status = textOf(data['status']);
      if (status === '') return undefined;
      return {
        label: copy.stepStatus[status] ?? status,
        tone: status === 'error' ? 'bad' : status === 'denied' ? 'warn' : status === 'ok' ? 'ok' : 'info',
      };
    }
    case 'venue/result': {
      const failed = textOf(data['status']) === 'error';
      return failed
        ? { label: copy.venueFailed, tone: 'bad' }
        : { label: copy.venueReturned, tone: 'ok' };
    }
    case 'venue/error': return { label: copy.venueFailed, tone: 'bad' };
    case 'error/raised': return { label: copy.categories['error']!, tone: 'bad' };
    case 'reconcile/started': case 'reconcile/drift': case 'reconcile/assigned':
    case 'reconcile/resolved': case 'reconcile/finished': case 'reconcile/failed': {
      const status = type.slice('reconcile/'.length);
      return {
        label: copy.reconcile[status] ?? status,
        tone: status === 'failed' ? 'bad' : status === 'drift' ? 'warn' : status === 'resolved' || status === 'finished' ? 'ok' : 'info',
      };
    }
    default: return undefined;
  }
}

function toneOf(type: string, data: Record<string, unknown>, status: TrajectoryStatus | undefined): TrajectoryTone {
  if (status !== undefined) return status.tone;
  if (type === 'session/failed') return 'bad';
  if (type === 'session/stopped') return 'warn';
  if (type === 'session/started' || type === 'session/recovered') return 'ok';
  if (type === 'session/created' || type === 'link/agent-opened' || type === 'link/agent-closed') return 'info';
  if (type === 'action/call') {
    const name = textOf(data['name']);
    return name.startsWith('session.stop') ? 'bad' : 'info';
  }
  if (type === 'market/gap' || type === 'market/watch-degraded' || type === 'scheduler/stalled') return 'warn';
  if (type === 'market/observation' || type === 'book/snapshot' || type === 'inject/delivered') return 'info';
  if (type === 'trigger/fired' || type === 'venue/call') return 'info';
  if (type === 'inject/failed' || type === 'error/raised') return 'bad';
  return 'muted';
}

function valueForFact(
  key: string,
  value: unknown,
  type: string,
  copy: TrajectoryCopy,
  view: ExecutorSessionView,
): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (key === 'executorId' && typeof value === 'string') {
    const executor = view.executors.find((entry) => entry.executorId === value);
    return executor === undefined ? value : executorLabel(copy, executor);
  }
  if (key === 'side') return (copy.side[String(value)] ?? scalarOf(value)) || undefined;
  if (key === 'type') return (copy.orderType[String(value)] ?? scalarOf(value)) || undefined;
  if (key === 'actor') return copy.actor[String(value)] ?? scalarOf(value);
  if (key === 'admission') return copy.admission[String(value)] ?? scalarOf(value);
  if (key === 'mode') return modeLabel(copy, String(value));
  if (key === 'source') {
    if (value === 'session' || value === 'external' || value === 'reconciled' || value === 'auto' || value === 'manual') {
      return fillSourceLabel(copy, String(value));
    }
    return scalarOf(value) || undefined;
  }
  if (key === 'reduceOnly') return value === true ? copy.orderKind['protective'] : copy.orderKind['standard'];
  if (key === 'retryable' || key === 'unknown' || key === 'marketCall' || key === 'venueCall') {
    return value === true ? copy.yes : copy.no;
  }
  if (key === 'deadline' || key === 'at' || key === 'scheduledAt' || key === 'nextAt' || key === 'closeTime') {
    return typeof value === 'number' ? formatClockTime(value) : scalarOf(value) || undefined;
  }
  if (key === 'cause') return (copy.cause[String(value)] ?? scalarOf(value)) || undefined;
  if (key === 'barCount') return fill(copy.barCountValue, { count: scalarOf(value) });
  if (key === 'coalescedCount') return fill(copy.coalescedValue, { count: scalarOf(value) });
  if (key === 'pendingCount') return fill(copy.pendingValue, { count: scalarOf(value) });
  if (key === 'turn') return fill(copy.groupTurn, { turn: scalarOf(value) });
  if (key === 'step') return fill(copy.stepValue, { step: scalarOf(value) });
  if (key === 'schedule') {
    const schedule = objectOf(value);
    if (schedule === undefined) return scalarOf(value) || undefined;
    const kind = textOf(schedule['kind']);
    if (kind === 'every') return fill(copy.every, { ms: scalarOf(schedule['everyMs']) });
    if (kind === 'cron') return fill(copy.cron, { expr: textOf(schedule['expression']) });
    if (kind === 'rrule') return fill(copy.rrule, { expr: textOf(schedule['rrule']) });
    return kind || copy.configured;
  }
  if (key === 'diff') {
    if (!Array.isArray(value)) return scalarOf(value) || undefined;
    const first = objectOf(value[0]);
    const summary = fill(copy.diffSummary, { count: value.length });
    if (first === undefined) return summary;
    return `${summary} · ${fill(copy.diffFirst, {
      field: textOf(first['field']), local: textOf(first['local']), external: textOf(first['external']),
    })}`;
  }
  if (key === 'approvalOutcome') return (copy.approvalOutcome[String(value)] ?? scalarOf(value)) || undefined;
  if (key === 'status') {
    if (type.startsWith('order/')) return orderStatusLabel(copy, String(value));
    if (type === 'action/result') return (copy.actionResult[String(value)] ?? scalarOf(value)) || undefined;
    if (type === 'step/end') return (copy.stepStatus[String(value)] ?? scalarOf(value)) || undefined;
    return scalarOf(value) || undefined;
  }
  if (key === 'verdict') return (copy.verdict[String(value)] ?? scalarOf(value)) || undefined;
  if (key === 'name') return actionLabel(copy, String(value));
  if (key === 'kind') return (copy.orderKind[String(value)] ?? scalarOf(value)) || undefined;
  if (typeof value === 'object') {
    try { return JSON.stringify(value); } catch { return undefined; }
  }
  return scalarOf(value) || undefined;
}

function flattenData(data: unknown): Record<string, unknown> {
  const base = objectOf(data);
  if (base === undefined) return {};
  const target = objectOf(base['target']);
  const args = objectOf(base['args']);
  const approval = objectOf(base['approval']);
  // target.kind 是 'executor' / 'compose' 的结构标记，不是订单的 protective/standard，不能覆盖 kind。
  const targetFields = target === undefined ? {} : {
    ...(target['executorId'] === undefined ? {} : { executorId: target['executorId'] }),
    ...(target['accountId'] === undefined ? {} : { accountId: target['accountId'] }),
  };
  return {
    ...base,
    ...targetFields,
    ...(args ?? {}),
    ...(approval === undefined ? {} : {
      approvalOutcome: approval['outcome'],
      approvalDecidedBy: approval['decidedBy'],
      approvalPolicy: approval['policy'],
      approvalDeadline: approval['deadline'],
    }),
  };
}

function factKeys(type: string, flat: Record<string, unknown>, copy: TrajectoryCopy): readonly string[] {
  const exact = FACT_KEYS_EXACT[type];
  const group = type.slice(0, type.indexOf('/'));
  const base = exact ?? FACT_KEYS_GROUP[group] ?? [];
  const known = new Set(base);
  const rest = Object.keys(flat).filter((key) => !known.has(key)
    && !DENY_KEYS.has(key)
    && copy.fields[key] !== undefined
    && !['status', 'approvalOutcome', 'approvalDecidedBy', 'approvalPolicy', 'approvalDeadline'].includes(key));
  return [...base, ...rest];
}

function factsOf(
  type: string,
  data: unknown,
  copy: TrajectoryCopy,
  view: ExecutorSessionView,
): readonly TrajectoryFact[] {
  const flat = flattenData(data);
  const keys = type === 'action/result' ? FACT_KEYS_EXACT[type] ?? [] : factKeys(type, flat, copy);
  const facts: TrajectoryFact[] = [];
  for (const key of keys) {
    const value = valueForFact(key, flat[key], type, copy, view);
    if (value === undefined) continue;
    facts.push({ label: fieldLabel(copy, key), value, primary: PRIMARY_KEYS.has(key) });
  }
  // session/created|running 的载荷是空对象；执行器与账户只在 view 里，补上才不让行摘要只剩一个破折号。
  if (type === 'session/created' || type === 'session/started') {
    const executors = view.executors.map((executor) => executorLabel(copy, executor)).join(' · ');
    if (executors !== '') facts.push({ label: fieldLabel(copy, 'executorId'), value: executors, primary: true });
    if (view.accounts.length > 0) {
      facts.push({ label: fieldLabel(copy, 'accountId'), value: view.accounts.map((account) => account.accountId).join(' · ') });
    }
  }
  return facts;
}

function summarize(facts: readonly TrajectoryFact[]): string {
  const primary = facts.filter((fact) => fact.primary === true).slice(0, 4);
  const picked = primary.length > 0 ? primary : facts.slice(0, 3);
  return picked.map((fact) => fact.value).join(' · ');
}

function bodyOf(type: string, data: unknown): string | undefined {
  if (type !== 'action/call') return undefined;
  const rationale = textOf(flattenData(data)['rationale']);
  return rationale === '' ? undefined : rationale;
}

function titleOf(type: string, data: unknown, copy: TrajectoryCopy): string {
  if (type === 'action/call') {
    const name = textOf(objectOf(data)?.['name']);
    return name === '' ? eventTitle(copy, type) : actionLabel(copy, name);
  }
  if (type === 'title/title') {
    const title = textOf(objectOf(data)?.['text']);
    return title === '' ? eventTitle(copy, type) : `${eventTitle(copy, type)} · ${title}`;
  }
  return eventTitle(copy, type);
}

function searchTextOf(row: Omit<TrajectoryRowModel, 'searchText'>, copy: TrajectoryCopy): string {
  return [
    `#${row.seq}`, row.type, row.title, row.summary, categoryLabel(copy, row.category),
    ...row.facts.map((fact) => `${fact.label} ${fact.value}`),
  ].join(' ').toLowerCase();
}

function actionNameOf(view: ExecutorSessionView, actionId: string): string | undefined {
  if (actionId === '') return undefined;
  for (const event of view.activity ?? []) {
    if (event.type !== 'action/call') continue;
    const data = objectOf(event.data);
    if (textOf(data?.['actionId']) !== actionId) continue;
    const name = textOf(data?.['name']);
    if (name !== '') return name;
  }
  const name = view.inbox.find((item) => item.actionId === actionId)?.name;
  return name === undefined || name === '' ? undefined : name;
}

function buildRow(event: ActivityEventView, view: ExecutorSessionView, copy: TrajectoryCopy): TrajectoryRowModel {
  const data = objectOf(event.data) ?? {};
  const category = categoryOf(event.type);
  const status = statusOf(event.type, data, copy);
  const tone = toneOf(event.type, data, status);
  const facts = factsOf(event.type, event.data, copy, view);
  const body = bodyOf(event.type, event.data);
  const actionId = event.type === 'action/result' ? textOf(data['actionId']) : '';
  const actionName = actionId === '' ? undefined : actionNameOf(view, actionId);
  const row: Omit<TrajectoryRowModel, 'searchText'> = {
    id: `event:${String(event.seq)}`,
    seq: event.seq,
    time: event.time,
    type: event.type,
    category,
    title: titleOf(event.type, event.data, copy),
    summary: event.type === 'action/result'
      ? actionName === undefined ? '' : actionLabel(copy, actionName)
      : summarize(facts),
    tone,
    ...(status === undefined ? {} : { status }),
    facts,
    ...(body === undefined ? {} : { body }),
    data: event.data,
  };
  return { ...row, searchText: searchTextOf(row, copy) };
}

function inboxStatus(item: InboxView, copy: TrajectoryCopy): TrajectoryStatus {
  if (item.status !== 'settled') return { label: copy.stepStatus['pending']!, tone: 'warn' };
  return item.result === 'rejected'
    ? { label: copy.actionResult['rejected']!, tone: 'bad' }
    : { label: copy.actionResult['accepted']!, tone: 'ok' };
}

/** 事件流还没到达时，收件箱是唯一的投影；保留它，但明确标注。 */
function buildInboxGroup(view: ExecutorSessionView, copy: TrajectoryCopy): TrajectoryGroupModel | undefined {
  if (view.inbox.length === 0) return undefined;
  const rows: TrajectoryRowModel[] = view.inbox.map((item, index) => {
    const executorId = item.executorId ?? (item.target.kind === 'executor' ? item.target.executorId : '');
    const executor = view.executors.find((entry) => entry.executorId === executorId);
    const status = inboxStatus(item, copy);
    const facts: TrajectoryFact[] = [
      ...(executor === undefined ? [] : [{ label: fieldLabel(copy, 'executorId'), value: executorLabel(copy, executor) }]),
      ...(item.accountId === undefined ? [] : [{ label: fieldLabel(copy, 'accountId'), value: item.accountId }]),
      { label: fieldLabel(copy, 'actor'), value: copy.actor[item.actor] ?? item.actor },
      { label: fieldLabel(copy, 'admission'), value: copy.admission[item.admission] ?? item.admission },
      { label: fieldLabel(copy, 'actionId'), value: item.actionId },
      { label: fieldLabel(copy, 'status'), value: status.label },
    ];
    const title = actionLabel(copy, item.name);
    const base: Omit<TrajectoryRowModel, 'searchText'> = {
      id: `inbox:${item.actionId}`,
      seq: index + 1,
      time: item.time,
      type: `inbox/${item.status}`,
      category: 'action',
      title,
      summary: [executorLabel(copy, executor ?? { pluginId: item.pluginId, kind: item.kind }), status.label].join(' · '),
      tone: status.tone,
      status,
      facts,
      data: item,
    };
    return { ...base, searchText: searchTextOf(base, copy) };
  });
  return {
    id: 'session:inbox',
    kind: 'session',
    turn: null,
    title: copy.groupInbox,
    startSeq: rows[0]?.seq ?? 0,
    endSeq: rows.at(-1)?.seq ?? 0,
    startTime: rows[0]?.time ?? 0,
    endTime: rows.at(-1)?.time ?? 0,
    rows,
    errorCount: rows.filter((row) => row.tone === 'bad').length,
    fallback: true,
  };
}

interface OpenTurn {
  turn: number;
  startSeq: number;
  startTime: number;
  trigger?: string;
  rows: TrajectoryRowModel[];
}

function closeTurn(
  turn: OpenTurn,
  endSeq: number | undefined,
  endTime: number | undefined,
  reason: string | undefined,
  copy: TrajectoryCopy,
): TrajectoryGroupModel {
  const rows = turn.rows;
  const first = rows[0];
  const last = rows.at(-1);
  const startTime = Math.min(turn.startTime, first?.time ?? turn.startTime);
  const end = Math.max(endTime ?? turn.startTime, last?.time ?? turn.startTime);
  return {
    id: `turn:${String(turn.startSeq)}`,
    kind: 'turn',
    turn: turn.turn,
    title: fill(copy.groupTurn, { turn: turn.turn }),
    startSeq: turn.startSeq,
    endSeq: endSeq ?? last?.seq ?? turn.startSeq,
    startTime,
    endTime: end,
    ...(reason === undefined || reason === '' ? {} : { reason }),
    ...(turn.trigger === undefined ? {} : { trigger: turn.trigger }),
    rows,
    errorCount: rows.filter((row) => row.tone === 'bad').length,
    fallback: false,
  };
}

function computeModel(groups: readonly TrajectoryGroupModel[], fromActivity: boolean): TrajectoryModel {
  const rows = groups.flatMap((group) => group.rows);
  const categories = Object.fromEntries(
    ALL_CATEGORIES.map((category) => [category, 0]),
  ) as Record<TrajectoryCategory, number>;
  for (const row of rows) categories[row.category] += 1;
  const startTime = rows.length === 0 ? null : Math.min(...rows.map((row) => row.time));
  const endTime = rows.length === 0 ? null : Math.max(...rows.map((row) => row.time));
  return {
    groups,
    rows: rows.length,
    errors: rows.filter((row) => row.tone === 'bad').length,
    warnings: rows.filter((row) => row.tone === 'warn').length,
    startTime,
    endTime,
    spanMs: startTime === null || endTime === null ? 0 : Math.max(0, endTime - startTime),
    categories,
    fromActivity,
  };
}

/** 折事件；turn/start..turn/end 之间是「轮次」组，轮外是「会话」组。 */
export function buildTrajectoryModel(view: ExecutorSessionView, t: Translate = fallbackTranslate): TrajectoryModel {
  const copy = createTrajectoryCopy(t);
  const activity = [...(view.activity ?? [])].sort((left, right) => left.seq - right.seq);
  if (activity.length === 0) {
    const fallback = buildInboxGroup(view, copy);
    return computeModel(fallback === undefined ? [] : [fallback], false);
  }

  const groups: TrajectoryGroupModel[] = [];
  let buffer: TrajectoryRowModel[] = [];
  let bufferStartSeq: number | undefined;
  let bufferStartTime: number | undefined;
  let pendingClock: TrajectoryRowModel[] = [];
  let current: OpenTurn | undefined;
  let seenTurn = false;
  let turnCounter = 0;

  const pushBuffer = (row: TrajectoryRowModel): void => {
    if (bufferStartSeq === undefined) {
      bufferStartSeq = row.seq;
      bufferStartTime = row.time;
    }
    buffer.push(row);
  };
  const flushPendingClock = (): void => {
    for (const row of pendingClock) pushBuffer(row);
    pendingClock = [];
  };
  const flushBuffer = (): void => {
    flushPendingClock();
    if (buffer.length === 0 || bufferStartSeq === undefined || bufferStartTime === undefined) return;
    const first = buffer[0]!;
    const last = buffer.at(-1)!;
    groups.push({
      id: `session:${String(bufferStartSeq)}`,
      kind: 'session',
      turn: null,
      title: seenTurn ? copy.groupBetween : copy.groupSessionStart,
      startSeq: bufferStartSeq,
      endSeq: last.seq,
      startTime: Math.min(bufferStartTime, first.time),
      endTime: last.time,
      rows: buffer,
      errorCount: buffer.filter((row) => row.tone === 'bad').length,
      fallback: false,
    });
    buffer = [];
    bufferStartSeq = undefined;
    bufferStartTime = undefined;
  };
  const flushTurn = (endSeq: number | undefined, endTime: number | undefined, reason: string | undefined): void => {
    if (current === undefined) return;
    groups.push(closeTurn(current, endSeq, endTime, reason, copy));
    current = undefined;
  };

  for (const event of activity) {
    const data = objectOf(event.data) ?? {};
    if (event.type === 'cycle/start') {
      // clock tick 是这一轮的前置事实：先摘出来，别让 flushBuffer 把它留在会话组。
      const prelude = pendingClock;
      pendingClock = [];
      flushBuffer();
      flushTurn(undefined, undefined, undefined);
      seenTurn = true;
      turnCounter += 1;
      const turn = turnCounter;
      const tick = prelude.at(-1);
      current = {
        turn,
        startSeq: event.seq,
        startTime: event.time,
        ...(tick === undefined
          ? {}
          : { trigger: `${copy.event['scheduler/tick'] ?? 'Clock'} #${String(tick.seq)}` }),
        rows: [...prelude],
      };
      continue;
    }
    if (event.type === 'cycle/end') {
      if (current !== undefined) {
        flushTurn(event.seq, event.time, textOf(data['reason']) || undefined);
      } else {
        pushBuffer(buildRow(event, view, copy));
      }
      continue;
    }
    const row = buildRow(event, view, copy);
    if (current !== undefined) {
      current.rows.push(row);
      continue;
    }
    // scheduler/tick 与 scheduler/coalesced 是 cycle 的前置事实：先攥着，等 cycle/start 一起归组。
    if (event.type === 'scheduler/tick' || event.type === 'scheduler/coalesced') {
      pendingClock.push(row);
      continue;
    }
    flushPendingClock();
    pushBuffer(row);
  }
  flushTurn(undefined, undefined, undefined);
  flushBuffer();
  return computeModel(groups, true);
}

export interface TrajectoryFilter {
  readonly query: string;
  readonly category: TrajectoryFilterId;
  readonly onlyIssues: boolean;
}

export function searchTokens(query: string): readonly string[] {
  return query.trim().toLowerCase().split(/\s+/u).filter((token) => token !== '');
}

/** 搜索是 AND（每个词都出现），与类型 chip、异常开关叠加。 */
export function filterTrajectoryModel(model: TrajectoryModel, filter: TrajectoryFilter): TrajectoryModel {
  const tokens = searchTokens(filter.query);
  const definition = TRAJECTORY_FILTERS.find((entry) => entry.id === filter.category) ?? TRAJECTORY_FILTERS[0]!;
  const categories = definition.categories === null ? null : new Set<TrajectoryCategory>(definition.categories);
  const active = tokens.length > 0 || categories !== null || filter.onlyIssues;
  const groups = model.groups.flatMap((group) => {
    const rows = group.rows.filter((row) => {
      if (categories !== null && !categories.has(row.category)) return false;
      if (filter.onlyIssues && row.tone !== 'bad') return false;
      return tokens.every((token) => row.searchText.includes(token));
    });
    if (rows.length === 0) return active ? [] : [{ ...group, rows: [] }];
    return [{
      ...group,
      rows,
      startTime: Math.min(group.startTime, rows[0]!.time),
      endTime: Math.max(group.endTime, rows.at(-1)!.time),
      endSeq: rows.at(-1)!.seq,
      errorCount: rows.filter((row) => row.tone === 'bad').length,
    }];
  });
  const filtered = computeModel(groups, model.fromActivity);
  return { ...filtered, categories: model.categories };
}

export type TrajectoryTimelineItem =
  | { readonly kind: 'row'; readonly row: TrajectoryRowModel; readonly weight: 1 }
  | {
    readonly kind: 'group';
    readonly groupId: string;
    readonly title: string;
    readonly count: number;
    readonly tone: TrajectoryTone;
    readonly category: TrajectoryCategory;
    readonly weight: number;
  };

/** 事件不多时一段一行；超过上限后每轮一段，保持可点击但不再堆按钮。 */
export function buildTrajectoryTimeline(groups: readonly TrajectoryGroupModel[]): readonly TrajectoryTimelineItem[] {
  const total = groups.reduce((count, group) => count + group.rows.length, 0);
  if (total <= TIMELINE_MAX_SEGMENTS) {
    return groups.flatMap<TrajectoryTimelineItem>((group) => group.rows.length === 0
      ? [{
        kind: 'group', groupId: group.id, title: group.title, count: 0,
        tone: 'muted', category: 'session', weight: 1,
      }]
      : group.rows.map((row) => ({ kind: 'row', row, weight: 1 })));
  }
  return groups.map((group) => {
    const first = group.rows[0];
    return {
      kind: 'group',
      groupId: group.id,
      title: group.title,
      count: group.rows.length,
      tone: group.errorCount > 0 ? 'bad' : first?.tone ?? 'muted',
      category: first?.category ?? 'session',
      weight: Math.max(1, group.rows.length),
    };
  });
}

/** 展开面板里展示的原始 JSON；循环/函数等不可序列化值退回字符串。 */
export function prettyData(data: unknown): string {
  try {
    return JSON.stringify(data, null, 2) ?? String(data);
  } catch {
    return String(data);
  }
}
