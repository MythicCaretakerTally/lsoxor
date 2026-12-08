// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 新建/编辑任务页(页面栈里的一页)。
 *
 * 处理器只剩事件提醒一种「有表单」的；其它处理器由下游插件自己定义 payload，
 * 这里只给标题、处理器与时间规则。事件订阅的表单与 `me.schedule.event-alert.*` 共用
 * `eventAlertPayloadSchema`：坏参数在客户端就被指出字段，服务端再校验一次。
 *
 * @module dsh-invest-schedule/client/components/editor-page
 */

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactElement } from 'react';
import { NAMESPACE as CORE_NAMESPACE, PageHeader, loadSources, openSymbolPicker } from 'dsh-invest/client';
import type { ScheduleRuleInput, ScheduleTaskView } from '../../shared/schedule.ts';
import {
  EVENT_ALERT_HANDLER,
  eventAlertPayloadSchema,
  eventTargetsOf,
  type EventSourceInfo,
  type EventWatchSpec,
} from '../../shared/event-alert.ts';
import type { PageRenderProps } from 'dsh-invest/client/service';
import type { ScheduleApi } from '../api.ts';
import { boundTranslate, handlerLabel, localeIdOf, type LocaleSource, type Translate } from '../i18n.ts';
import type { ScheduleStore } from '../store.ts';
import type { SessionCatalog } from '../session-catalog.ts';
import { SessionTargets } from './session-targets.tsx';

/** 编辑器入口参数。 */
export interface ScheduleEditorPageParams {
  readonly taskId?: string;
  /** 新建时的初始处理器；事件提醒页传 event-alert。 */
  readonly handler?: string;
  /** 事件提醒页只允许 event-alert；自动化任务页排除它。 */
  readonly scope?: 'schedule' | 'event-alert';
}

/** 编辑器注入。 */
export interface ScheduleEditorPageInjected {
  readonly store: ScheduleStore;
  readonly api: ScheduleApi;
  readonly localeSource: LocaleSource;
  readonly sessionCatalog: SessionCatalog;
}

/** 编辑器 props。 */
export type ScheduleEditorPageProps = PageRenderProps<ScheduleEditorPageParams> & ScheduleEditorPageInjected;

/** 表单里的一个标的。 */
interface SubjectDraft {
  venue: string;
  ticker: string;
  market?: string;
  /** spec 带来、表单不编辑的结构化元数据；身份不变时原样带回。 */
  assetClass?: string;
  family?: string;
}

/** 表单草稿。 */
interface Draft {
  readonly mode: 'new' | 'edit';
  readonly id?: string;
  title: string;
  handler: string;
  kind: ScheduleRuleInput['kind'];
  expression: string;
  timeZone: string;
  rrule: string;
  /** datetime-local 值；提交时转成 UTC。 */
  once: string;
  /** 间隔分钟数，字符串便于输入框。 */
  everyMinutes: string;
  /** every 的相位锚点；编辑时沿用原值。 */
  anchor: string;
  /** HH:mm。 */
  time: string;
  weekdays: readonly number[];
  workspace: string;
  expectedUpdatedAt?: string;
  /* ── 事件订阅 ── */
  query: string;
  subjects: readonly SubjectDraft[];
  sources: readonly string[];
  eventEveryMinutes: string;
  lookbackMinutes: string;
  keywordsText: string;
  judgePrompt: string;
  /** 投递目标；空数组表示只记录命中。 */
  agentSessionIds: readonly string[];
  /** detail 源取数时用的语言；新建时取当前界面语言。 */
  locale: 'zh' | 'en';
}

/** 浏览器时区。 */
function systemZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** 浏览器本地时间 → datetime-local 的 `YYYY-MM-DDTHH:mm`。 */
function localInputOf(iso: string | undefined): string {
  if (iso === undefined) return '';
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** datetime-local 值 → 规范 UTC；空值或坏值返回 undefined。 */
function instantOfLocalInput(value: string): string | undefined {
  const at = Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : undefined;
}

/** 毫秒间隔 → 分钟输入值。 */
function minutesOf(ms: number): string {
  return String(Math.max(1, Math.round(ms / 60_000)));
}

/** 空白草稿。 */
function blankDraft(
  workspace: string,
  locale: 'zh' | 'en',
  handler: string = EVENT_ALERT_HANDLER,
  sessionId?: string,
): Draft {
  return {
    mode: 'new',
    title: '',
    handler,
    kind: 'cron',
    expression: '',
    timeZone: systemZone(),
    rrule: '',
    once: '',
    everyMinutes: '15',
    anchor: new Date().toISOString(),
    time: '09:00',
    weekdays: [1, 2, 3, 4, 5],
    workspace,
    query: '',
    subjects: [],
    sources: [],
    eventEveryMinutes: '60',
    lookbackMinutes: '1440',
    keywordsText: '',
    judgePrompt: '',
    agentSessionIds: sessionId === undefined ? [] : [sessionId],
    locale,
  };
}

/** 任务 → 草稿。优先用原始规则，老记录回退到规范化后的 cron/rrule。 */
function draftOf(task: ScheduleTaskView, locale: 'zh' | 'en'): Draft {
  const rule = task.rule;
  const kind = rule?.kind ?? task.timing.kind;
  const base: Draft = {
    mode: 'edit',
    id: task.id,
    title: task.title,
    handler: task.handler,
    kind,
    expression: '',
    timeZone: systemZone(),
    rrule: '',
    once: '',
    everyMinutes: '15',
    anchor: new Date().toISOString(),
    time: '09:00',
    weekdays: [1, 2, 3, 4, 5],
    workspace: task.workspace ?? '',
    expectedUpdatedAt: task.updatedAt,
    query: '',
    subjects: [],
    sources: [],
    eventEveryMinutes: '60',
    lookbackMinutes: '1440',
    keywordsText: '',
    judgePrompt: '',
    agentSessionIds: [],
    locale,
  };
  const parsed = task.handler === EVENT_ALERT_HANDLER ? eventAlertPayloadSchema.safeParse(task.payload) : undefined;
  if (parsed?.success === true) {
    const spec = parsed.data.spec;
    return {
      ...base,
      query: spec.query,
      subjects: (spec.subjects ?? []).map((one) => ({
        venue: one.venue,
        ticker: one.ticker,
        ...(one.market === undefined ? {} : { market: one.market }),
        ...(one.assetClass === undefined ? {} : { assetClass: one.assetClass }),
        ...(one.family === undefined ? {} : { family: one.family }),
      })),
      sources: spec.sources ?? [],
      eventEveryMinutes: minutesOf(spec.every),
      lookbackMinutes: minutesOf(spec.lookbackMs),
      keywordsText: (spec.judge?.keywords ?? []).join('，'),
      judgePrompt: spec.judge?.prompt ?? '',
      agentSessionIds: eventTargetsOf(spec, task.sessionId),
      locale: spec.locale ?? locale,
    };
  }
  if (rule?.kind === 'cron') return { ...base, expression: rule.expression, timeZone: rule.timeZone };
  if (rule?.kind === 'rrule') return { ...base, rrule: rule.rrule };
  if (rule?.kind === 'once') return { ...base, once: localInputOf(rule.at) };
  if (rule?.kind === 'every') return { ...base, everyMinutes: minutesOf(rule.everyMs), anchor: rule.anchor };
  if (rule?.kind === 'daily') return { ...base, time: rule.time, timeZone: rule.timeZone };
  if (rule?.kind === 'weekly') return { ...base, time: rule.time, weekdays: rule.weekdays, timeZone: rule.timeZone };
  return task.timing.kind === 'cron'
    ? { ...base, kind: 'cron', expression: task.timing.expression, timeZone: task.timing.timeZone }
    : { ...base, kind: 'rrule', rrule: task.timing.rrule };
}

/** 草稿 → 规则输入;缺字段时 undefined。 */
function timingOf(draft: Draft): ScheduleRuleInput | undefined {
  if (draft.kind === 'cron') {
    const expression = draft.expression.trim();
    const timeZone = draft.timeZone.trim();
    return expression === '' || timeZone === '' ? undefined : { kind: 'cron', expression, timeZone };
  }
  if (draft.kind === 'rrule') {
    const rrule = draft.rrule.trim();
    return rrule === '' ? undefined : { kind: 'rrule', rrule };
  }
  if (draft.kind === 'once') {
    const at = instantOfLocalInput(draft.once);
    return at === undefined ? undefined : { kind: 'once', at };
  }
  if (draft.kind === 'every') {
    const minutes = Number(draft.everyMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1_440) return undefined;
    return { kind: 'every', everyMs: minutes * 60_000, anchor: draft.anchor };
  }
  const timeZone = draft.timeZone.trim();
  const time = draft.time.trim();
  if (time === '' || timeZone === '') return undefined;
  if (draft.kind === 'daily') return { kind: 'daily', time, timeZone };
  if (draft.weekdays.length === 0) return undefined;
  return { kind: 'weekly', time, weekdays: [...draft.weekdays], timeZone };
}

/** 关键词输入 → 去重后的数组。 */
function keywordsOf(text: string): string[] {
  return [...new Set(text.split(/[,，\n、]+/).map((one) => one.trim()).filter((one) => one !== ''))];
}

/** 草稿 → 事件订阅 spec + 任务 timing；校验失败返回一句带字段的说明。 */
function eventOf(draft: Draft, t: Translate): { ok: true; spec: EventWatchSpec; timing: ScheduleRuleInput } | { ok: false; message: string } {
  const title = draft.title.trim();
  const query = draft.query.trim();
  const everyMinutes = Number(draft.eventEveryMinutes);
  const lookbackMinutes = Number(draft.lookbackMinutes);
  const subjects = draft.subjects.map((one) => ({
    venue: one.venue.trim(),
    ticker: one.ticker.trim(),
    ...(one.market === undefined ? {} : { market: one.market }),
    ...(one.assetClass === undefined ? {} : { assetClass: one.assetClass }),
    ...(one.family === undefined ? {} : { family: one.family }),
  }));
  // 缺代码的标的以前被静默丢掉，订阅会悄悄变成全市场；这里直接拦下。
  const missingTicker = subjects.findIndex((one) => one.ticker === '');
  if (missingTicker >= 0) {
    return { ok: false, message: t('form.event.subject.ticker.missing', { row: String(missingTicker + 1) }) };
  }
  const keywords = keywordsOf(draft.keywordsText);
  const prompt = draft.judgePrompt.trim();
  const spec = {
    title,
    ...(subjects.length === 0 ? {} : { subjects }),
    query,
    ...(draft.sources.length === 0 ? {} : { sources: [...draft.sources] }),
    every: Number.isFinite(everyMinutes) ? everyMinutes * 60_000 : 0,
    lookbackMs: Number.isFinite(lookbackMinutes) ? lookbackMinutes * 60_000 : 0,
    ...(keywords.length === 0 && prompt === '' ? {} : {
      judge: {
        ...(keywords.length === 0 ? {} : { keywords }),
        ...(prompt === '' ? {} : { prompt }),
      },
    }),
    agentSessionIds: [...draft.agentSessionIds],
    locale: draft.locale,
  };
  const parsed = eventAlertPayloadSchema.safeParse({ spec });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue === undefined ? 'payload' : issue.path.map((part) => String(part)).join('.');
    return { ok: false, message: `${field}: ${issue?.message ?? '参数不合法'}` };
  }
  return {
    ok: true,
    spec: parsed.data.spec,
    timing: { kind: 'every', everyMs: parsed.data.spec.every, anchor: draft.anchor },
  };
}

/**
 * 编辑器页本体。
 * @param props - 页面栈 props 与注入的 store/api/语言面。
 * @returns 页面元素。
 */
export function ScheduleEditorPage(props: ScheduleEditorPageProps): ReactElement {
  const { store, api, localeSource, sessionCatalog, params, back, workspace, sessionId } = props;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const localeFace = useSyncExternalStore(localeSource.subscribe, localeSource.getSnapshot);
  const t = boundTranslate(localeFace);
  // 核心 symbol picker 的字典在 `dsh-invest` 命名空间，不能用本插件的 t。
  const coreT = boundTranslate(localeFace, CORE_NAMESPACE);
  const locale = localeIdOf(localeFace) === 'en' ? 'en' as const : 'zh' as const;

  const task = params.taskId === undefined
    ? undefined
    : snapshot.tasks.find((one) => one.id === params.taskId);

  const [draft, setDraft] = useState<Draft | undefined>(
    params.taskId === undefined ? blankDraft('', locale, params.handler ?? EVENT_ALERT_HANDLER, sessionId) : undefined,
  );
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  // 编辑:任务比对目录晚到时补一次草稿;用户已经改过就不再覆盖。
  useEffect(() => {
    if (params.taskId === undefined || task === undefined) return;
    setDraft((current) => current ?? draftOf(task, locale));
  }, [params.taskId, task, locale]);

  const patch = useCallback((part: Partial<Draft>): void => {
    setDraft((current) => (current === undefined ? current : { ...current, ...part }));
    setError(undefined);
  }, []);

  const pickSubject = useCallback((index: number, venue: string): void => {
    const current = draft?.subjects[index]?.ticker;
    void openSymbolPicker({ venue, ...(current === undefined ? {} : { current }), t: coreT })
      .then((pick) => {
        if (pick === undefined) return;
        patch({
          subjects: (draft?.subjects ?? []).map((one, at) => (at === index
            ? {
              ...one,
              venue: pick.venue,
              ticker: pick.ticker,
              market: pick.market,
              assetClass: pick.assetClass,
              family: undefined,
            }
            : one)),
        });
      })
      .catch(() => { /* 目录读不到时保持原值，用户仍可手填 */ });
  }, [draft, patch, coreT]);

  const save = useCallback((): void => {
    if (draft === undefined) return;
    const title = draft.title.trim();
    if (title === '') {
      setError(draft.handler === EVENT_ALERT_HANDLER ? t('form.invalid.event') : t('form.invalid'));
      return;
    }
    const workspacePath = draft.workspace.trim();
    let timing: ScheduleRuleInput | undefined;
    let payload: Readonly<Record<string, unknown>> = {};
    // 编辑同一种处理器时保留它的 payload；换处理器则不把旧 payload 带过去。
    const sameHandler = draft.mode === 'edit' && task !== undefined && task.handler === draft.handler;
    if (draft.handler === EVENT_ALERT_HANDLER) {
      const event = eventOf(draft, t);
      if (!event.ok) { setError(event.message); return; }
      timing = event.timing;
      // cursor / occurrenceKey 窗口属于这条订阅的运行状态，编辑 spec 不该把它清掉。
      const previousState = sameHandler ? task?.payload['state'] : undefined;
      const state = typeof previousState === 'object' && previousState !== null && !Array.isArray(previousState)
        ? previousState as Record<string, unknown>
        : undefined;
      payload = { spec: event.spec, ...(state === undefined ? {} : { state }) };
    } else {
      timing = timingOf(draft);
      if (timing === undefined) { setError(t('form.invalid')); return; }
      payload = sameHandler ? { ...(task?.payload ?? {}) } : {};
    }
    setError(undefined);
    setBusy(true);
    if (draft.mode === 'new') {
      void api.create({
        title,
        handler: draft.handler,
        ...(workspacePath === '' ? {} : { workspace: workspacePath }),
        ...(sessionId === undefined ? {} : { sessionId }),
        payload,
        timing,
      }).then((result) => {
        setBusy(false);
        if (!result.ok) {
          setError(t('notice.error', { message: result.message }));
          return;
        }
        void store.refresh();
        back();
      });
      return;
    }
    if (draft.id === undefined) {
      setBusy(false);
      setError(t('form.invalid'));
      return;
    }
    void api.update(draft.id, { title, handler: draft.handler, payload, timing, workspace: workspacePath === '' ? null : workspacePath }, draft.expectedUpdatedAt).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError(result.code === 'schedule_conflict'
          ? t('notice.conflict')
          : t('notice.error', { message: result.message }));
        if (result.code === 'schedule_conflict') void store.refresh();
        return;
      }
      void store.refresh();
      back();
    });
  }, [api, back, draft, store, t]);

  const eventScope = params.scope === 'event-alert' || task?.handler === EVENT_ALERT_HANDLER;
  const allowedHandlers = eventScope
    ? [EVENT_ALERT_HANDLER]
    : snapshot.handlers.map((one) => one.id).filter((id) => id !== EVENT_ALERT_HANDLER);
  const handlerId = task?.handler ?? draft?.handler;
  const eventEditor = params.scope === 'event-alert' || handlerId === EVENT_ALERT_HANDLER;
  const headerTitle = params.taskId === undefined
    ? (eventEditor ? t('eventAlert.new') : t('form.new'))
    : (eventEditor ? t('eventAlert.edit') : t('form.edit'));

  const missing = params.taskId !== undefined && snapshot.status !== 'loading' && task === undefined;

  return (
    <div className="dsh-invest-schedule-root dsh-invest-schedule-editor" data-testid="schedule-editor-page">
      <PageHeader
        title={headerTitle}
        back={back}
        t={props.t}
      />
      <div className="dsh-invest-schedule-body">
        {missing ? (
          <p className="dsh-invest-schedule-muted">{t('detail.missing')}</p>
        ) : draft === undefined ? (
          <p className="dsh-invest-schedule-muted">{t('entry.loading')}</p>
        ) : (
          <DraftForm
            draft={draft}
            currentWorkspace={workspace}
            handlers={allowedHandlers}
            sources={snapshot.sources}
            locale={locale}
            t={t}
            catalog={sessionCatalog}
            onPatch={patch}
            onPickSubject={pickSubject}
          />
        )}
      </div>
      {!missing && draft !== undefined && (
        <div className="dsh-invest-schedule-editor-footer" data-testid="schedule-editor-footer">
          <div className="dsh-invest-schedule-editor-footer-inner">
            {error !== undefined && <p className="dsh-invest-schedule-form-error" role="alert">{error}</p>}
            <div className="dsh-invest-schedule-editor-footer-actions">
              <button type="button" className="dsh-invest-schedule-button" onClick={back}>
                {t('action.cancel')}
              </button>
              <button
                type="button"
                className="dsh-invest-schedule-button"
                data-variant="primary"
                disabled={busy}
                onClick={save}
              >{busy ? t('action.saving') : t('action.save')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** 新建/编辑表单。 */
function DraftForm(props: {
  readonly draft: Draft;
  readonly currentWorkspace?: string;
  readonly handlers: readonly string[];
  readonly sources: readonly EventSourceInfo[];
  readonly locale: 'zh' | 'en';
  readonly t: Translate;
  readonly catalog: SessionCatalog;
  onPatch(patch: Partial<Draft>): void;
  onPickSubject(index: number, venue: string): void;
}): ReactElement {
  const { draft, currentWorkspace, handlers, sources, locale, t, catalog, onPatch, onPickSubject } = props;
  const choices = [...new Set([draft.handler, ...handlers])].filter((id) => id !== '');
  const isEvent = draft.handler === EVENT_ALERT_HANDLER;
  return (
    <div className="dsh-invest-schedule-form" data-testid="schedule-form">
      <label className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label">{t('form.title')}</span>
        <input
          className="dsh-invest-schedule-input"
          data-field="title"
          value={draft.title}
          maxLength={120}
          onChange={(event) => { onPatch({ title: event.target.value }); }}
        />
      </label>
      {choices.length > 1 && (
        <div className="dsh-invest-schedule-form-row">
          <span className="dsh-invest-schedule-form-label">{t('form.handler')}</span>
          <div className="dsh-invest-schedule-chips" role="group" aria-label={t('form.handler')}>
            {choices.map((id) => (
              <button
                key={id}
                type="button"
                className="dsh-invest-schedule-chip"
                data-handler={id}
                aria-pressed={draft.handler === id}
                onClick={() => { onPatch({ handler: id }); }}
              >{handlerLabel(t, id)}</button>
            ))}
          </div>
        </div>
      )}
      {isEvent && (
        <EventFields
          draft={draft}
          sources={sources}
          locale={locale}
          t={t}
          catalog={catalog}
          onPatch={onPatch}
          onPickSubject={onPickSubject}
        />
      )}
      {!isEvent && (
        <TimingFields draft={draft} t={t} onPatch={onPatch} />
      )}
      <label className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label-row">
          <span className="dsh-invest-schedule-form-label">{t('form.workspace')}</span>
          {currentWorkspace !== undefined && currentWorkspace !== '' && (
            <button
              type="button"
              className="dsh-invest-schedule-link"
              onClick={() => { onPatch({ workspace: currentWorkspace }); }}
            >{t('form.workspace.current')}</button>
          )}
        </span>
        <input
          className="dsh-invest-schedule-input"
          data-field="workspace"
          value={draft.workspace}
          placeholder={t('form.workspace.placeholder')}
          onChange={(event) => { onPatch({ workspace: event.target.value }); }}
        />
      </label>
    </div>
  );
}

/** 事件订阅字段。 */
function EventFields(props: {
  readonly draft: Draft;
  readonly sources: readonly EventSourceInfo[];
  readonly locale: 'zh' | 'en';
  readonly t: Translate;
  readonly catalog: SessionCatalog;
  onPatch(patch: Partial<Draft>): void;
  onPickSubject(index: number, venue: string): void;
}): ReactElement {
  const { draft, sources, locale, t, catalog, onPatch, onPickSubject } = props;
  const [venues, setVenues] = useState<readonly { id: string; label: string }[]>([]);
  useEffect(() => {
    let live = true;
    void loadSources()
      .then((loaded) => {
        if (!live) return;
        setVenues((loaded?.sources ?? []).map((one) => ({
          id: one.id,
          label: (locale === 'en' ? one.label.en : one.label.zh) || one.id,
        })));
      })
      .catch(() => { /* 读不到就只用手填的市场 id */ });
    return () => { live = false; };
  }, [locale]);
  const venueChoices = venues.length > 0 ? venues : [{ id: 'tencent', label: 'tencent' }];
  const setSubject = (index: number, part: Partial<SubjectDraft>): void => {
    onPatch({ subjects: draft.subjects.map((one, at) => (at === index ? { ...one, ...part } : one)) });
  };
  const addSubject = (): void => {
    onPatch({ subjects: [...draft.subjects, { venue: venueChoices[0]?.id ?? 'tencent', ticker: '' }] });
  };
  return (
    <>
      <div className="dsh-invest-schedule-form-section">
        <span className="dsh-invest-schedule-form-section-title">{t('form.event.section')}</span>
      </div>
      <label className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label">{t('form.event.query')}</span>
        <textarea
          className="dsh-invest-schedule-textarea"
          data-field="query"
          value={draft.query}
          placeholder={t('form.event.query.placeholder')}
          onChange={(event) => { onPatch({ query: event.target.value }); }}
        />
      </label>
      <label className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label">{t('form.event.every')}</span>
        <span className="dsh-invest-schedule-form-inline">
          <input
            className="dsh-invest-schedule-input dsh-invest-schedule-mono"
            type="number"
            min={1}
            max={1440}
            step={1}
            data-field="event-every"
            value={draft.eventEveryMinutes}
            onChange={(event) => { onPatch({ eventEveryMinutes: event.target.value }); }}
          />
          <span className="dsh-invest-schedule-unit">{t('form.minutes')}</span>
        </span>
      </label>
      <label className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label">{t('form.event.lookback')}</span>
        <span className="dsh-invest-schedule-form-inline">
          <input
            className="dsh-invest-schedule-input dsh-invest-schedule-mono"
            type="number"
            min={1}
            max={43200}
            step={1}
            data-field="event-lookback"
            value={draft.lookbackMinutes}
            onChange={(event) => { onPatch({ lookbackMinutes: event.target.value }); }}
          />
          <span className="dsh-invest-schedule-unit">{t('form.minutes')}</span>
        </span>
      </label>
      <div className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label">{t('form.event.sources')}</span>
        {sources.length === 0 && draft.sources.length === 0 ? (
          <span className="dsh-invest-schedule-muted">{t('form.event.sources.hint')}</span>
        ) : (
          <div className="dsh-invest-schedule-chips" role="group" aria-label={t('form.event.sources')}>
            {draft.sources.filter((id) => !sources.some((source) => source.id === id)).map((id) => (
              <button
                key={`missing-${id}`}
                type="button"
                className="dsh-invest-schedule-chip"
                data-source={id}
                data-missing="true"
                aria-pressed="true"
                title={t('form.event.sources.missing')}
                onClick={() => { onPatch({ sources: draft.sources.filter((one) => one !== id) }); }}
              >{id}</button>
            ))}
            {sources.map((source) => {
              const pressed = draft.sources.includes(source.id);
              return (
                <button
                  key={source.id}
                  type="button"
                  className="dsh-invest-schedule-chip"
                  data-source={source.id}
                  aria-pressed={pressed}
                  onClick={() => {
                    onPatch({
                      sources: pressed
                        ? draft.sources.filter((id) => id !== source.id)
                        : [...draft.sources, source.id],
                    });
                  }}
                >{source.title[locale]}</button>
              );
            })}
          </div>
        )}
      </div>
      <div className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label">{t('form.event.subjects')}</span>
        <div className="dsh-invest-schedule-subjects">
          {draft.subjects.map((subject, index) => (
            <div key={`${index}-${subject.venue}`} className="dsh-invest-schedule-subject" data-subject={index}>
              <select
                className="dsh-invest-schedule-select"
                aria-label={t('form.event.subject.venue')}
                value={subject.venue}
                onChange={(event) => { setSubject(index, { venue: event.target.value, assetClass: undefined, family: undefined }); }}
              >
                {venueChoices.every((one) => one.id !== subject.venue) && subject.venue !== '' && (
                  <option value={subject.venue}>{subject.venue}</option>
                )}
                {venueChoices.map((one) => <option key={one.id} value={one.id}>{one.label}</option>)}
              </select>
              <input
                className="dsh-invest-schedule-input dsh-invest-schedule-mono"
                aria-label={t('form.event.subject.ticker')}
                value={subject.ticker}
                placeholder={t('form.event.subject.ticker')}
                onChange={(event) => {
                  const ticker = event.target.value;
                  // 换了标的，旧的 assetClass / family 就不属于它了。
                  setSubject(index, ticker === subject.ticker ? { ticker } : { ticker, assetClass: undefined, family: undefined });
                }}
              />
              <input
                className="dsh-invest-schedule-input dsh-invest-schedule-mono"
                aria-label={t('form.event.subject.market')}
                value={subject.market ?? ''}
                placeholder={t('form.event.subject.market')}
                onChange={(event) => {
                  const market = event.target.value.trim();
                  setSubject(index, market === '' ? { market: undefined } : { market });
                }}
              />
              <button
                type="button"
                className="dsh-invest-schedule-button"
                onClick={() => { onPickSubject(index, subject.venue); }}
              >{t('form.event.subject.pick')}</button>
              <button
                type="button"
                className="dsh-invest-schedule-link"
                onClick={() => { onPatch({ subjects: draft.subjects.filter((_, at) => at !== index) }); }}
              >{t('form.event.subject.remove')}</button>
            </div>
          ))}
          {draft.subjects.length === 0 ? (
            <div className="dsh-invest-schedule-subjects-empty">
              <span className="dsh-invest-schedule-subjects-hint">{t('form.event.subject.empty')}</span>
              <button type="button" className="dsh-invest-schedule-button" onClick={addSubject}>
                {t('form.event.subject.add')}
              </button>
            </div>
          ) : (
            <button type="button" className="dsh-invest-schedule-subject-add" onClick={addSubject}>
              {t('form.event.subject.add')}
            </button>
          )}
        </div>
      </div>
      <div className="dsh-invest-schedule-form-section">
        <span className="dsh-invest-schedule-form-section-title">{t('form.event.judge.section')}</span>
      </div>
      <label className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label">{t('form.event.keywords')}</span>
        <input
          className="dsh-invest-schedule-input"
          data-field="keywords"
          value={draft.keywordsText}
          placeholder={t('form.event.keywords.placeholder')}
          onChange={(event) => { onPatch({ keywordsText: event.target.value }); }}
        />
      </label>
      <label className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label">{t('form.event.prompt')}</span>
        <textarea
          className="dsh-invest-schedule-textarea"
          data-field="judge-prompt"
          value={draft.judgePrompt}
          placeholder={t('form.event.prompt.placeholder')}
          onChange={(event) => { onPatch({ judgePrompt: event.target.value }); }}
        />
      </label>
      <div className="dsh-invest-schedule-form-section">
        <span className="dsh-invest-schedule-form-section-title">{t('form.event.delivery.section')}</span>
      </div>
      <SessionTargets
        ids={draft.agentSessionIds}
        catalog={catalog}
        t={t}
        onChange={(ids) => { onPatch({ agentSessionIds: ids }); }}
      />
    </>
  );
}

/** 非事件处理器的通用时间规则。 */
function TimingFields(props: {
  readonly draft: Draft;
  readonly t: Translate;
  onPatch(patch: Partial<Draft>): void;
}): ReactElement {
  const { draft, t, onPatch } = props;
  return (
    <>
      <div className="dsh-invest-schedule-form-row">
        <span className="dsh-invest-schedule-form-label">{t('form.timing')}</span>
        <div className="dsh-invest-schedule-chips" role="group" aria-label={t('form.timing')}>
          {(['daily', 'weekly', 'every', 'once', 'cron', 'rrule'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              className="dsh-invest-schedule-chip"
              data-kind={kind}
              aria-pressed={draft.kind === kind}
              onClick={() => { onPatch({ kind }); }}
            >{t(`form.kind.${kind}`)}</button>
          ))}
        </div>
      </div>
      {(draft.kind === 'cron' || draft.kind === 'daily' || draft.kind === 'weekly') && (
        <label className="dsh-invest-schedule-form-row">
          <span className="dsh-invest-schedule-form-label">
            {draft.kind === 'cron' ? t('form.cron') : t('form.time')}
          </span>
          {draft.kind === 'cron' ? (
            <input
              className="dsh-invest-schedule-input dsh-invest-schedule-mono"
              data-field="expression"
              value={draft.expression}
              placeholder="20 9 * * 1-5"
              onChange={(event) => { onPatch({ expression: event.target.value }); }}
            />
          ) : (
            <input
              className="dsh-invest-schedule-input dsh-invest-schedule-mono"
              type="time"
              data-field="time"
              value={draft.time}
              onChange={(event) => { onPatch({ time: event.target.value }); }}
            />
          )}
        </label>
      )}
      {draft.kind === 'weekly' && (
        <div className="dsh-invest-schedule-form-row">
          <span className="dsh-invest-schedule-form-label">{t('form.weekdays')}</span>
          <div className="dsh-invest-schedule-chips" role="group" aria-label={t('form.weekdays')}>
            {[0, 1, 2, 3, 4, 5, 6].map((day) => {
              const pressed = draft.weekdays.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  className="dsh-invest-schedule-chip"
                  data-weekday={day}
                  aria-pressed={pressed}
                  onClick={() => {
                    onPatch({
                      weekdays: pressed
                        ? draft.weekdays.filter((one) => one !== day)
                        : [...draft.weekdays, day].sort((left, right) => left - right),
                    });
                  }}
                >{t(`weekday.${day}`)}</button>
              );
            })}
          </div>
        </div>
      )}
      {(draft.kind === 'cron' || draft.kind === 'daily' || draft.kind === 'weekly') && (
        <label className="dsh-invest-schedule-form-row">
          <span className="dsh-invest-schedule-form-label-row">
            <span className="dsh-invest-schedule-form-label">{t('form.zone')}</span>
            <button
              type="button"
              className="dsh-invest-schedule-link"
              onClick={() => { onPatch({ timeZone: systemZone() }); }}
            >{t('form.zone.system')}</button>
          </span>
          <input
            className="dsh-invest-schedule-input dsh-invest-schedule-mono"
            data-field="zone"
            value={draft.timeZone}
            placeholder="Asia/Shanghai"
            onChange={(event) => { onPatch({ timeZone: event.target.value }); }}
          />
        </label>
      )}
      {draft.kind === 'rrule' && (
        <label className="dsh-invest-schedule-form-row">
          <span className="dsh-invest-schedule-form-label">{t('form.rrule')}</span>
          <textarea
            className="dsh-invest-schedule-textarea"
            data-field="rrule"
            value={draft.rrule}
            placeholder={'DTSTART:20260101T090000Z\nRRULE:FREQ=DAILY'}
            onChange={(event) => { onPatch({ rrule: event.target.value }); }}
          />
        </label>
      )}
      {draft.kind === 'every' && (
        <label className="dsh-invest-schedule-form-row">
          <span className="dsh-invest-schedule-form-label">{t('form.every')}</span>
          <span className="dsh-invest-schedule-form-inline">
            <input
              className="dsh-invest-schedule-input dsh-invest-schedule-mono"
              type="number"
              min={1}
              max={1440}
              step={1}
              data-field="every"
              value={draft.everyMinutes}
              onChange={(event) => { onPatch({ everyMinutes: event.target.value }); }}
            />
            <span className="dsh-invest-schedule-unit">{t('form.minutes')}</span>
          </span>
        </label>
      )}
      {draft.kind === 'once' && (
        <label className="dsh-invest-schedule-form-row">
          <span className="dsh-invest-schedule-form-label">{t('form.once')}</span>
          <input
            className="dsh-invest-schedule-input dsh-invest-schedule-mono"
            type="datetime-local"
            data-field="once"
            value={draft.once}
            onChange={(event) => { onPatch({ once: event.target.value }); }}
          />
        </label>
      )}
    </>
  );
}
