// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 任务详情页(页面栈里的一页)。
 *
 * 从发车板点一行进来:先给「下一次什么时候跑」,再给操作,然后是执行历史 ——
 * 最近若干次铺成一条状态带,下面按时间倒序列出每次的触发方式、耗时与错误。
 * 应用内置任务共用这一页,只读:没有操作,子项由声明方展开。
 *
 * @module dsh-invest-schedule/client/components/task-page
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from 'react';
import { PageHeader } from 'dsh-invest/client';
import { PencilLine } from 'lucide-react';
import type { ScheduleRun, ScheduleStatus, ScheduleTaskView } from '../../shared/schedule.ts';
import { eventAlertPayloadSchema, eventTargetsOf, type EventHit } from '../../shared/event-alert.ts';
import type { DeclaredScheduleChild, DeclaredScheduleDetail, DeclaredScheduleSummary, DeclaredScheduleStatus } from '../../shared/declared.ts';
import type { PageRenderProps } from 'dsh-invest/client/service';
import type { ScheduleApi } from '../api.ts';
import {
  boundTranslate,
  handlerLabel,
  localeIdOf,
  type LocaleSource,
  type Translate,
} from '../i18n.ts';
import {
  clockOf,
  countdownText,
  dayOf,
  declaredLastLabel,
  declaredStatusLabel,
  disabledText,
  formatDateTime,
  formatDuration,
  lastLabel,
  localized,
  statusLabel,
  timingText,
} from '../format.ts';
import type { ScheduleStore } from '../store.ts';
import type { SessionCatalog } from '../session-catalog.ts';
import { SessionTargets } from './session-targets.tsx';
import { hitDeliveryView } from '../delivery-view.ts';

/** 详情页的入口参数:任务或内置声明二选一。 */
export interface ScheduleTaskPageParams {
  readonly taskId?: string;
  readonly declaredId?: string;
  /** 列表已知的标题;数据还没到时先用它画页头。 */
  readonly title?: string;
}

/** 详情页注入。 */
export interface ScheduleTaskPageInjected {
  readonly store: ScheduleStore;
  readonly api: ScheduleApi;
  readonly localeSource: LocaleSource;
  readonly sessionCatalog: SessionCatalog;
  onEdit(task: ScheduleTaskView): void;
  /** 打开子项对应的执行会话整页。 */
  onOpenExecutorSession?(executorSessionId: string, title: string): void;
}

/** 详情页 props。 */
export type ScheduleTaskPageProps = PageRenderProps<ScheduleTaskPageParams> & ScheduleTaskPageInjected;

/** 状态徽章的 tone。 */
function toneOf(status: ScheduleStatus): 'ok' | 'warn' | 'bad' | 'muted' {
  if (status === 'active') return 'ok';
  if (status === 'disabled') return 'bad';
  if (status === 'paused') return 'warn';
  return 'muted';
}

/** 内置任务状态徽章的 tone。 */
function declaredToneOf(status: DeclaredScheduleStatus): 'ok' | 'warn' | 'bad' | 'muted' {
  if (status === 'active') return 'ok';
  if (status === 'error' || status === 'disabled') return 'bad';
  if (status === 'paused') return 'warn';
  return 'muted';
}

/** 状态带里最多铺几次。 */
const STRIP_LIMIT = 24;

/**
 * 详情页本体。
 * @param props - 页面栈 props 与注入的 store/api/语言面。
 * @returns 页面元素。
 */
export function ScheduleTaskPage(props: ScheduleTaskPageProps): ReactElement {
  const { store, api, localeSource, sessionCatalog, onEdit, onOpenExecutorSession, params, back } = props;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const localeFace = useSyncExternalStore(localeSource.subscribe, localeSource.getSnapshot);
  const t = boundTranslate(localeFace);
  const locale = localeIdOf(localeFace);
  const [now, setNow] = useState(() => Date.now());

  const task = useMemo(
    () => (params.taskId === undefined ? undefined : snapshot.tasks.find((one) => one.id === params.taskId)),
    [snapshot.tasks, params.taskId],
  );
  const declared = useMemo(
    () => (params.declaredId === undefined ? undefined : snapshot.declared.find((one) => one.id === params.declaredId)),
    [snapshot.declared, params.declaredId],
  );

  useEffect(() => {
    const timer = setInterval(() => { setNow(Date.now()); }, 30_000);
    return () => { clearInterval(timer); };
  }, []);

  const title = task !== undefined
    ? task.title
    : declared !== undefined
      ? localized(declared.title, locale)
      : params.title ?? t('detail.title');

  return (
    <div
      className="dsh-invest-schedule-root dsh-invest-schedule-task"
      data-testid="schedule-task-page"
    >
      <PageHeader
        title={title}
        back={back}
        t={props.t}
        actions={task === undefined ? undefined : (
          <button
            type="button"
            className="dsh-invest-schedule-header-action"
            data-testid="schedule-task-edit"
            onClick={() => { onEdit(task); }}
          >
            <PencilLine size={13} strokeWidth={1.8} aria-hidden="true" />
            {t('action.edit')}
          </button>
        )}
      />
      <div className="dsh-invest-schedule-body">
        {task !== undefined ? (
          <TaskDetail
            task={task}
            api={api}
            store={store}
            revision={snapshot.revision}
            now={now}
            locale={locale}
            t={t}
            sessionCatalog={sessionCatalog}
            onBack={back}
          />
        ) : declared !== undefined ? (
          <DeclaredDetail
            summary={declared}
            api={api}
            revision={snapshot.revision}
            now={now}
            locale={locale}
            t={t}
            onOpenExecutorSession={onOpenExecutorSession}
          />
        ) : snapshot.status === 'loading' ? (
          <p className="dsh-invest-schedule-muted">{t('entry.loading')}</p>
        ) : (
          <p className="dsh-invest-schedule-muted">
            {params.declaredId === undefined ? t('detail.missing') : t('declared.missing')}
          </p>
        )}
      </div>
    </div>
  );
}

/** 用户任务的详情:下一次、操作、执行历史、任务信息。 */
function TaskDetail(props: {
  readonly task: ScheduleTaskView;
  readonly api: ScheduleApi;
  readonly store: ScheduleStore;
  readonly revision: number;
  readonly now: number;
  readonly locale: string | undefined;
  readonly t: Translate;
  readonly sessionCatalog: SessionCatalog;
  readonly onBack: () => void;
}): ReactElement {
  const { task, api, store, revision, now, locale, t, sessionCatalog, onBack } = props;
  const [runs, setRuns] = useState<readonly ScheduleRun[] | undefined>(undefined);
  const [hits, setHits] = useState<readonly EventHit[]>([]);
  const [runsError, setRunsError] = useState<string | undefined>(undefined);
  const [runsNonce, setRunsNonce] = useState(0);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'bad'; text: string } | undefined>(undefined);
  const [busy, setBusy] = useState<'run' | 'toggle' | 'delete' | undefined>(undefined);
  const [deleteArmed, setDeleteArmed] = useState(false);

  useEffect(() => {
    let live = true;
    void api.detail(task.id).then((result) => {
      if (!live) return;
      if (result.ok) {
        setRuns(result.value.runs);
        setHits(result.value.hits ?? []);
        setRunsError(undefined);
      } else {
        setRuns([]);
        setHits([]);
        setRunsError(result.message);
      }
    });
    return () => { live = false; };
  }, [api, task.id, revision, runsNonce]);

  const failure = disabledText(task, t);
  const retrying = task.status === 'active' && task.nextAttemptAt !== undefined;
  const eventState = task.handler === 'event-alert' ? eventAlertPayloadSchema.safeParse(task.payload) : undefined;
  const notCovered = eventState?.success ? eventState.data.state?.notCovered ?? [] : [];

  const run = useCallback((): void => {
    setBusy('run');
    void api.run(task.id).then((result) => {
      setBusy(undefined);
      if (!result.ok) {
        setNotice({ tone: 'bad', text: t('notice.error', { message: result.message }) });
        return;
      }
      const run = result.value;
      setNotice({
        tone: run.ok ? 'ok' : 'bad',
        text: run.ok
          ? `${t('notice.ran')} · ${formatDuration(run.durationMs)}`
          : t('notice.error', { message: run.error ?? 'handler failed' }),
      });
      setRunsNonce((value) => value + 1);
      void store.refresh();
    });
  }, [api, store, t, task.id]);

  const toggle = useCallback((): void => {
    const action = task.status === 'active' ? 'pause' : 'resume';
    setBusy('toggle');
    const call = action === 'pause' ? api.pause(task.id, task.updatedAt) : api.resume(task.id, task.updatedAt);
    void call.then((result) => {
      setBusy(undefined);
      if (!result.ok) {
        setNotice({ tone: 'bad', text: t('notice.error', { message: result.message }) });
        return;
      }
      setNotice({ tone: 'ok', text: action === 'pause' ? t('status.paused') : t('status.active') });
      void store.refresh();
    });
  }, [api, store, task.id, task.status, task.updatedAt, t]);

  const remove = useCallback((): void => {
    if (!deleteArmed) {
      setDeleteArmed(true);
      return;
    }
    setBusy('delete');
    void api.remove(task.id).then((result) => {
      setBusy(undefined);
      setDeleteArmed(false);
      if (!result.ok) {
        setNotice({ tone: 'bad', text: t('notice.error', { message: result.message }) });
        return;
      }
      void store.refresh();
      onBack();
    });
  }, [api, deleteArmed, onBack, store, task.id, t]);

  return (
    <div className="dsh-invest-schedule-detail" data-testid="schedule-detail">
      {notice !== undefined && (
        <p className="dsh-invest-schedule-notice" data-tone={notice.tone} role="status">{notice.text}</p>
      )}

      <section className="dsh-invest-schedule-hero" data-testid="schedule-next">
        <div className="dsh-invest-schedule-hero-main">
          <span className="dsh-invest-schedule-hero-label">{t('detail.next')}</span>
          {task.nextAt === undefined ? (
            <span className="dsh-invest-schedule-hero-off">{t('row.noNext')}</span>
          ) : (
            <p className="dsh-invest-schedule-hero-clock">
              <span className="dsh-invest-schedule-hero-time">{clockOf(task.nextAt, locale)}</span>
              <span className="dsh-invest-schedule-hero-day">{dayOf(task.nextAt, now, locale, t)}</span>
            </p>
          )}
          <Countdown at={task.nextAt} t={t} />
        </div>
        <span className="dsh-invest-schedule-badge" data-tone={retrying ? 'warn' : toneOf(task.status)}>
          {retrying ? t('status.retrying') : statusLabel(task.status, t)}
        </span>
      </section>

      <RuleStrip task={task} locale={locale} t={t} />

      {(failure !== undefined || task.failures > 0) && (
        <p className="dsh-invest-schedule-alert" data-tone={failure === undefined ? 'warn' : 'bad'}>
          {failure ?? t('row.failures', { count: task.failures })}
        </p>
      )}

      <div className="dsh-invest-schedule-actions">
        <button
          type="button"
          className="dsh-invest-schedule-button"
          data-variant="primary"
          disabled={busy === 'run'}
          onClick={run}
        >{busy === 'run' ? t('action.running') : t('action.run')}</button>
        <button
          type="button"
          className="dsh-invest-schedule-button"
          disabled={busy === 'toggle'}
          onClick={toggle}
        >{task.status === 'active' ? t('action.pause') : t('action.resume')}</button>
        <button
          type="button"
          className="dsh-invest-schedule-button dsh-invest-schedule-actions-end"
          data-variant="danger"
          disabled={busy === 'delete'}
          onClick={remove}
          onBlur={() => { setDeleteArmed(false); }}
        >{deleteArmed ? t('action.confirmDelete') : t('action.delete')}</button>
      </div>

      <RunHistory
        runs={runs}
        error={runsError}
        locale={locale}
        t={t}
        onRetry={() => { setRunsNonce((value) => value + 1); }}
      />

      <HitHistory hits={hits} locale={locale} t={t} />

      {notCovered.length > 0 && (
        <p className="dsh-invest-schedule-note" data-tone="warn" data-testid="schedule-not-covered">
          {t('hits.notCovered')}: {notCovered.slice(0, 6).join(' · ')}
        </p>
      )}

      <section className="dsh-invest-schedule-facts">
        <h2 className="dsh-invest-schedule-section-title">{t('detail.info')}</h2>
        <div className="dsh-invest-schedule-fields">
          <Field label={t('detail.handler')} value={handlerLabel(t, task.handler)} />
          <Field label={t('detail.workspace')} value={task.workspace ?? t('detail.workspace.global')} mono={task.workspace !== undefined} />
          <Field label={t('detail.session')} value={task.sessionId ?? t('detail.session.unbound')} mono={task.sessionId !== undefined} />
          {task.handler === 'event-alert' ? (
            <div className="dsh-invest-schedule-field">
              <span className="dsh-invest-schedule-field-label">{t('sessionTargets.title')}</span>
              <SessionTargets
                ids={eventTargetsOf(eventSpecOf(task), task.sessionId)}
                catalog={sessionCatalog}
                t={t}
                readOnly
                compact
              />
            </div>
          ) : null}
          <Field label={t('detail.last')} value={lastLabel(task, locale, t)} />
          <Field label={t('detail.created')} value={formatDateTime(task.createdAt, locale)} />
          <Field label={t('detail.updated')} value={formatDateTime(task.updatedAt, locale)} />
        </div>
      </section>
    </div>
  );
}

/**
 * 下次触发的倒计时:一秒一跳;已经到点就停在一句「已到点」。
 * 单独的组件让这一秒的重渲染不带动整页。
 */
function Countdown({ at, t }: { readonly at: string | undefined; readonly t: Translate }): ReactElement | null {
  const atMs = at === undefined ? undefined : Date.parse(at);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (atMs === undefined || !Number.isFinite(atMs) || atMs <= Date.now()) return undefined;
    const timer = setInterval(() => { setNow(Date.now()); }, 1000);
    return () => { clearInterval(timer); };
  }, [atMs]);
  if (at === undefined || atMs === undefined || !Number.isFinite(atMs)) return null;
  const due = atMs <= now;
  const soon = !due && atMs - now < 3_600_000;
  return (
    <p
      className="dsh-invest-schedule-countdown"
      data-testid="schedule-countdown"
      data-due={due ? 'true' : undefined}
      data-soon={soon ? 'true' : undefined}
    >
      {!due && <span className="dsh-invest-schedule-countdown-label">{t('countdown.label')}</span>}
      <span className="dsh-invest-schedule-countdown-time">{countdownText(at, now, t)}</span>
    </p>
  );
}

/** 时间规则的原文:cron 拆成表达式 + 时区,其余用可读文案。 */
function RuleStrip(props: {
  readonly task: ScheduleTaskView;
  readonly locale: string | undefined;
  readonly t: Translate;
}): ReactElement {
  const { task, locale, t } = props;
  const readable = task.rule !== undefined && task.rule.kind !== 'cron' && task.rule.kind !== 'rrule';
  return (
    <p
      className="dsh-invest-schedule-rule"
      data-testid="schedule-rule"
      data-readable={readable ? 'true' : undefined}
    >
      {readable ? (
        <span>{timingText(task.timing, task.rule, locale, t)}</span>
      ) : task.timing.kind === 'cron' ? (
        <>
          <code>{task.timing.expression}</code>
          <span>{task.timing.timeZone}</span>
        </>
      ) : (
        <code>{task.timing.rrule}</code>
      )}
    </p>
  );
}

/** 执行历史:状态带 + 逐次记录。 */
function RunHistory(props: {
  readonly runs: readonly ScheduleRun[] | undefined;
  readonly error?: string;
  readonly locale: string | undefined;
  readonly t: Translate;
  onRetry(): void;
}): ReactElement {
  const { runs, error, locale, t, onRetry } = props;
  const ordered = useMemo(
    () => (runs === undefined ? [] : [...runs].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))),
    [runs],
  );
  const strip = useMemo(() => [...ordered].reverse().slice(-STRIP_LIMIT), [ordered]);
  const failed = ordered.filter((one) => !one.ok).length;
  return (
    <section className="dsh-invest-schedule-history" data-testid="schedule-history">
      <header className="dsh-invest-schedule-section-head">
        <h2 className="dsh-invest-schedule-section-title">{t('history.title')}</h2>
        {ordered.length > 0 && (
          <span className="dsh-invest-schedule-section-meta">
            {t('history.summary', { count: ordered.length, ok: ordered.length - failed, failed })}
          </span>
        )}
      </header>
      {error !== undefined ? (
        <p className="dsh-invest-schedule-muted">
          {error}
          <button type="button" className="dsh-invest-schedule-link" onClick={onRetry}>{t('action.retry')}</button>
        </p>
      ) : runs === undefined ? (
        <p className="dsh-invest-schedule-muted">{t('entry.loading')}</p>
      ) : ordered.length === 0 ? (
        <p className="dsh-invest-schedule-muted">{t('history.empty')}</p>
      ) : (
        <>
          <div className="dsh-invest-schedule-strip" aria-hidden="true">
            {strip.map((run) => (
              <span
                key={run.id}
                className="dsh-invest-schedule-tick"
                data-ok={run.ok}
                title={`${formatDateTime(run.startedAt, locale)} · ${run.ok ? t('result.ok') : t('result.failed')} · ${formatDuration(run.durationMs)}`}
              />
            ))}
          </div>
          <ol className="dsh-invest-schedule-run-list">
            {ordered.map((run) => (
              <li key={run.id} className="dsh-invest-schedule-run" data-ok={run.ok}>
                <span className="dsh-invest-schedule-run-mark" aria-hidden="true" />
                <span className="dsh-invest-schedule-run-when">{formatDateTime(run.startedAt, locale)}</span>
                <span className="dsh-invest-schedule-run-trigger">{t(`trigger.${run.trigger}`)}</span>
                <span className="dsh-invest-schedule-run-duration">{formatDuration(run.durationMs)}</span>
                <span className="dsh-invest-schedule-run-result">
                  {run.ok ? t('result.ok') : t('result.failed')}
                </span>
                {run.error !== undefined && <span className="dsh-invest-schedule-run-error">{run.error}</span>}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/** 命中投递徽章 + 原因；新记录按目标汇总，旧记录沿用单值。 */
function DeliveryBadge({ hit, t }: { readonly hit: EventHit; readonly t: Translate }): ReactElement {
  const view = hitDeliveryView(hit, t);
  const detail = view.detail;
  return (
    <span className="dsh-invest-schedule-hit-delivery">
      <span className="dsh-invest-schedule-badge" data-tone={view.tone}>{view.label}</span>
      {detail !== undefined && <span className="dsh-invest-schedule-hit-ref">{detail}</span>}
    </span>
  );
}

/** 事件任务的订阅 spec；解析失败时给一个空壳，目标列表按空处理。 */
function eventSpecOf(task: ScheduleTaskView) {
  const parsed = eventAlertPayloadSchema.safeParse(task.payload);
  return parsed.success
    ? parsed.data.spec
    : { title: task.title, query: '', every: 60_000, lookbackMs: 86_400_000, agentSessionIds: [] };
}

/** 命中记录：事件提醒的核心产物；判定与投递回执各一列。 */
function HitHistory(props: {
  readonly hits: readonly EventHit[];
  readonly locale: string | undefined;
  readonly t: Translate;
}): ReactElement {
  const { hits, locale, t } = props;
  return (
    <section className="dsh-invest-schedule-hits" data-testid="schedule-hits">
      <header className="dsh-invest-schedule-section-head">
        <h2 className="dsh-invest-schedule-section-title">{t('hits.title')}</h2>
        {hits.length > 0 && (
          <span className="dsh-invest-schedule-section-meta">{t('hits.summary', { count: hits.length })}</span>
        )}
      </header>
      {hits.length === 0 ? (
        <p className="dsh-invest-schedule-muted">{t('hits.empty')}</p>
      ) : (
        <ol className="dsh-invest-schedule-hit-list">
          {hits.map((hit) => (
            <li key={hit.id} className="dsh-invest-schedule-hit" data-verdict={hit.verdict} data-delivery={hit.deliveries === undefined ? hit.delivery : 'targets'}>
              <span className="dsh-invest-schedule-hit-main">
                <span className="dsh-invest-schedule-hit-title">
                  {hit.url === undefined
                    ? hit.title
                    : <a href={hit.url} target="_blank" rel="noreferrer">{hit.title}</a>}
                </span>
                <span className="dsh-invest-schedule-hit-meta">
                  <span>{formatDateTime(hit.at, locale)}</span>
                  <span>{hit.source}</span>
                  {hit.summary !== undefined && <span>{hit.summary}</span>}
                </span>
                {hit.reason !== undefined && (
                  <span className="dsh-invest-schedule-hit-reason">{t('hits.reason')}: {hit.reason}</span>
                )}
                {hit.deliveries === undefined && hit.deliveryError !== undefined && (
                  <span className="dsh-invest-schedule-hit-reason" data-tone="bad">{hit.deliveryError}</span>
                )}
              </span>
              <span className="dsh-invest-schedule-hit-tail">
                <span className="dsh-invest-schedule-badge" data-tone={hit.verdict === 'unknown' ? 'warn' : 'ok'}>
                  {t(`hits.verdict.${hit.verdict}`)}
                </span>
                <DeliveryBadge hit={hit} t={t} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** 内置任务详情:只读;子项由声明方展开。 */
function DeclaredDetail(props: {
  readonly summary: DeclaredScheduleSummary;
  readonly api: ScheduleApi;
  readonly revision: number;
  readonly now: number;
  readonly locale: string | undefined;
  readonly t: Translate;
  onOpenExecutorSession?(executorSessionId: string, title: string): void;
}): ReactElement {
  const { summary, api, revision, now, locale, t, onOpenExecutorSession } = props;
  const [detail, setDetail] = useState<DeclaredScheduleDetail | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    void api.declaredDetail(summary.id).then((result) => {
      if (!live) return;
      if (result.ok) {
        setDetail(result.value);
        setError(undefined);
      } else {
        setDetail(undefined);
        setError(result.message);
      }
    });
    return () => { live = false; };
  }, [api, summary.id, revision, nonce]);

  return (
    <div className="dsh-invest-schedule-detail" data-testid="schedule-declared-detail">
      <section className="dsh-invest-schedule-hero">
        <div className="dsh-invest-schedule-hero-main">
          <span className="dsh-invest-schedule-hero-label">{t('detail.next')}</span>
          {summary.nextAt === undefined ? (
            <span className="dsh-invest-schedule-hero-off">{t('declared.noNext')}</span>
          ) : (
            <p className="dsh-invest-schedule-hero-clock">
              <span className="dsh-invest-schedule-hero-time">{clockOf(summary.nextAt, locale)}</span>
              <span className="dsh-invest-schedule-hero-day">{dayOf(summary.nextAt, now, locale, t)}</span>
            </p>
          )}
          <Countdown at={summary.nextAt} t={t} />
        </div>
        <span className="dsh-invest-schedule-badge" data-tone={declaredToneOf(summary.status)}>
          {declaredStatusLabel(summary.status, t)}
        </span>
      </section>

      <p className="dsh-invest-schedule-owner">
        <span>{t('declared.owner', { owner: summary.owner })}</span>
        <span>{t('declared.readonly')}</span>
      </p>

      <section className="dsh-invest-schedule-facts">
        <h2 className="dsh-invest-schedule-section-title">{t('detail.info')}</h2>
        <div className="dsh-invest-schedule-fields">
          <Field label={t('declared.cadence')} value={localized(summary.cadence, locale)} />
          <Field label={t('detail.last')} value={declaredLastLabel(summary.lastRun, locale, t)} />
        </div>
      </section>

      <section className="dsh-invest-schedule-children">
        <h2 className="dsh-invest-schedule-section-title">
          {t('declared.children', { count: detail?.children.length ?? summary.childrenCount ?? 0 })}
        </h2>
        {error !== undefined ? (
          <p className="dsh-invest-schedule-muted">
            {t('declared.error', { message: error })}
            <button type="button" className="dsh-invest-schedule-link" onClick={() => { setNonce((value) => value + 1); }}>
              {t('action.retry')}
            </button>
          </p>
        ) : detail === undefined ? (
          <p className="dsh-invest-schedule-muted">{t('entry.loading')}</p>
        ) : detail.children.length === 0 ? (
          <p className="dsh-invest-schedule-muted">{t('declared.empty')}</p>
        ) : (
          <ul className="dsh-invest-schedule-child-list">
            {detail.children.map((child) => {
              const executorSessionId = child.executorSessionId;
              return (
                <DeclaredChildRow
                  key={child.id}
                  child={child}
                  locale={locale}
                  now={now}
                  t={t}
                  {...(executorSessionId === undefined || onOpenExecutorSession === undefined
                    ? {}
                    : { onOpen: (title: string) => { onOpenExecutorSession(executorSessionId, title); } })}
                />
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

/** 内置任务的子项;带执行会话 id 的行整行可点,点了打开那条执行会话。 */
function DeclaredChildRow(props: {
  readonly child: DeclaredScheduleChild;
  readonly locale: string | undefined;
  readonly now: number;
  readonly t: Translate;
  onOpen?(title: string): void;
}): ReactElement {
  const { child, locale, now, t, onOpen } = props;
  const title = localized(child.title, locale);
  const content = (
    <>
      <span className="dsh-invest-schedule-child-mark" data-tone={declaredToneOf(child.status)} aria-hidden="true" />
      <span className="dsh-invest-schedule-child-main">
        <span className="dsh-invest-schedule-child-title">{title}</span>
        {(child.detail !== undefined || child.cadence !== undefined) && (
          <span className="dsh-invest-schedule-child-meta">
            {localized(child.detail ?? child.cadence, locale)}
          </span>
        )}
      </span>
      <span className="dsh-invest-schedule-child-when">
        {child.nextAt === undefined
          ? t('declared.noNext')
          : `${clockOf(child.nextAt, locale)} ${dayOf(child.nextAt, now, locale, t)}`}
      </span>
    </>
  );
  if (onOpen === undefined) {
    return <li className="dsh-invest-schedule-child">{content}</li>;
  }
  return (
    <li className="dsh-invest-schedule-child" data-clickable="true">
      <button
        type="button"
        className="dsh-invest-schedule-child-hit"
        data-testid={`schedule-child-${child.id}`}
        onClick={() => { onOpen(title); }}
      >{content}</button>
    </li>
  );
}

/** 一行字段。 */
function Field(props: { readonly label: string; readonly value: string; readonly mono?: boolean }): ReactElement {
  return (
    <div className="dsh-invest-schedule-field">
      <span className="dsh-invest-schedule-field-label">{props.label}</span>
      <span
        className="dsh-invest-schedule-field-value"
        data-mono={props.mono === true ? 'true' : undefined}
      >{props.value}</span>
    </div>
  );
}