/**
 * AI 列编辑器:列名 + 1–2 个指标。
 *
 * 在表格设置弹窗的正文里原地展开(不叠第二个 Modal);有改动时返回/关闭要二次
 * 确认。模型选择复用动态分组的菜单与 `/models` 读面。
 *
 * @module dsh-invest-watchlist/client/components/ai-column-editor
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import { ChevronDown, Lock, Trash2 } from 'lucide-react';
import type { WatchlistAiColumn, WatchlistAiMetric } from 'dsh-invest/client/service';
import { AI_LIMITS, codePointsOf, newAiColumnId, newAiMetricId } from '../../shared/ai.ts';
import type { DynamicModelInfo } from '../dynamic.ts';
import type { Translate } from '../i18n.ts';
import type { AiColumnState } from '../ai-columns.ts';

/** 模型读取结果。 */
export type AiModelsResult =
  | { readonly ok: true; readonly models: readonly DynamicModelInfo[]; readonly default?: { readonly provider: string; readonly id: string } }
  | { readonly ok: false; readonly message: string };

/** 编辑器 props。 */
export interface AiColumnEditorProps {
  readonly t: Translate;
  readonly column: WatchlistAiColumn | undefined;
  readonly columnCount: number;
  readonly state: AiColumnState | undefined;
  readonly error: string | undefined;
  readonly models: () => Promise<AiModelsResult>;
  readonly onSave: (column: WatchlistAiColumn, refresh: boolean) => Promise<{ ok: boolean; message?: string }>;
  readonly onDelete: (columnId: string) => Promise<{ ok: boolean; message?: string }>;
  readonly onRefresh: (columnId: string) => Promise<{ ok: boolean; error?: string }>;
  readonly onBack: () => void;
  readonly onRequestBack: () => void;
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly confirming: boolean;
  readonly onConfirmDiscard: () => void;
  readonly onCancelDiscard: () => void;
}

interface MetricDraft {
  readonly id: string;
  readonly label: string;
  readonly prompt: string;
  readonly mode: 'each' | 'group';
  readonly kind: 'number' | 'text';
  readonly decimals: 0 | 1 | 2 | 3;
  readonly suffix: string;
  readonly direction: 'higher-is-up' | 'lower-is-up' | 'none';
  readonly provider: string;
  readonly model: string;
  readonly web: boolean;
}

const MODEL_STORAGE_KEY = 'dsh-invest-watchlist:ai-model';

function draftOf(metric: WatchlistAiMetric): MetricDraft {
  return {
    id: metric.id,
    label: metric.label ?? '',
    prompt: metric.prompt,
    mode: metric.mode,
    kind: metric.kind,
    decimals: metric.decimals ?? 0,
    suffix: metric.suffix ?? '',
    direction: metric.direction ?? 'higher-is-up',
    provider: metric.provider,
    model: metric.model,
    web: metric.web === true,
  };
}

function blankDraft(): MetricDraft {
  return {
    id: newAiMetricId(),
    label: '',
    prompt: '',
    mode: 'each',
    kind: 'number',
    decimals: 0,
    suffix: '',
    direction: 'higher-is-up',
    provider: '',
    model: '',
    web: false,
  };
}

function serialize(name: string, drafts: readonly MetricDraft[]): string {
  return JSON.stringify([name, drafts]);
}

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
}

function tokensOf(usage: { readonly inputTokens: number; readonly outputTokens: number } | undefined): number {
  return usage === undefined ? 0 : usage.inputTokens + usage.outputTokens;
}

/**
 * AI 列编辑器。
 * @param props - 当前列、模型面与保存/删除回调。
 * @returns 编辑器。
 */
export function AiColumnEditor(props: AiColumnEditorProps): ReactElement {
  const { t } = props;
  const editing = props.column !== undefined;
  const touched = useRef(false);
  const initialDrafts = useRef<MetricDraft[]>(
    props.column === undefined ? [blankDraft()] : props.column.metrics.map(draftOf),
  );
  const initial = useRef(serialize(props.column?.name ?? '', initialDrafts.current));
  const [name, setName] = useState(props.column?.name ?? '');
  const [drafts, setDrafts] = useState<MetricDraft[]>(() => initialDrafts.current);
  const [models, setModels] = useState<readonly DynamicModelInfo[]>([]);
  const [modelLoading, setModelLoading] = useState(true);
  const [modelsError, setModelsError] = useState<string | undefined>(undefined);
  const [modelOpen, setModelOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [deleteStep, setDeleteStep] = useState(false);
  const modelsRef = useRef(props.models);
  modelsRef.current = props.models;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await modelsRef.current();
      if (cancelled) return;
      if (!result.ok) {
        setModelsError(result.message);
        setModelLoading(false);
        return;
      }
      setModels(result.models);
      let saved = '';
      try { saved = globalThis.localStorage?.getItem(MODEL_STORAGE_KEY) ?? ''; } catch { saved = ''; }
      const preferred = result.models.find((model) => `${model.provider}::${model.id}` === saved)
        ?? result.models.find((model) => model.provider === result.default?.provider && model.id === result.default.id)
        ?? result.models[0];
      setModelLoading(false);
      if (preferred === undefined) return;
      setDrafts((current) => current.map((draft) => draft.provider === '' || draft.model === ''
        ? { ...draft, provider: preferred.provider, model: preferred.id }
        : draft));
    })();
    return () => { cancelled = true; };
  }, []);

  const dirty = touched.current && serialize(name, drafts) !== initial.current;
  useEffect(() => { props.onDirtyChange(dirty); }, [dirty, props.onDirtyChange]);

  const grouped = useMemo(() => {
    const map = new Map<string, DynamicModelInfo[]>();
    for (const model of models) {
      const list = map.get(model.provider) ?? [];
      list.push(model);
      map.set(model.provider, list);
    }
    return [...map.entries()];
  }, [models]);
  const modelItems = useMemo<readonly MenuEntry[]>(() => grouped.flatMap(([provider, list]) => [
    { type: 'label', id: `provider:${provider}`, text: provider },
    ...list.map((model) => ({ id: `${model.provider}::${model.id}`, label: model.name })),
  ]), [grouped]);

  const update = (index: number, patch: Partial<MetricDraft>): void => {
    touched.current = true;
    setDrafts((current) => current.map((draft, at) => at === index ? { ...draft, ...patch } : draft));
    setError(undefined);
  };

  const modelLabelOf = (draft: MetricDraft): string => {
    if (modelLoading) return t('aiColumn.modelsLoading');
    const model = models.find((one) => one.provider === draft.provider && one.id === draft.model);
    return model?.name ?? t('aiColumn.noModels');
  };

  const validate = (): string | undefined => {
    const trimmed = name.trim();
    if (trimmed === '' || [...trimmed].length > AI_LIMITS.name) return t('aiColumn.nameRequired');
    if (drafts.length === 0 || drafts.length > AI_LIMITS.metrics) return t('aiColumn.metricsRequired');
    for (const [index, draft] of drafts.entries()) {
      if (draft.prompt.trim() === '') return t('aiColumn.promptRequired', { n: index + 1 });
      if (draft.provider === '' || draft.model === '') return t('aiColumn.modelRequired');
      if (draft.label.length > AI_LIMITS.label) return t('aiColumn.labelTooLong');
    }
    if (drafts.length === 2) {
      if (drafts.some((draft) => draft.label.trim() === '')) return t('aiColumn.labelsRequired');
      if (drafts[0]!.label.trim() === drafts[1]!.label.trim()) return t('aiColumn.labelsDistinct');
    }
    return undefined;
  };

  const buildColumn = (): WatchlistAiColumn => ({
    id: props.column?.id ?? newAiColumnId(),
    name: name.trim(),
    metrics: drafts.map((draft): WatchlistAiMetric => ({
      id: draft.id,
      ...(draft.label.trim() === '' ? {} : { label: codePointsOf(draft.label.trim(), AI_LIMITS.label) }),
      prompt: codePointsOf(draft.prompt.trim(), AI_LIMITS.prompt),
      mode: draft.mode,
      kind: draft.kind,
      ...(draft.kind === 'number' ? { decimals: draft.decimals } : {}),
      ...(draft.kind === 'number' && draft.suffix.trim() !== ''
        ? { suffix: codePointsOf(draft.suffix.trim(), AI_LIMITS.suffix) }
        : {}),
      ...(draft.kind === 'number' ? { direction: draft.direction } : {}),
      provider: draft.provider,
      model: draft.model,
      ...(draft.web ? { web: true } : {}),
    })),
  });

  const save = async (): Promise<void> => {
    const problem = validate();
    if (problem !== undefined) { setError(problem); return; }
    setBusy(true);
    setError(undefined);
    try {
      const result = await props.onSave(buildColumn(), true);
      if (!result.ok) { setError(result.message ?? t('aiColumn.saveFailed')); return; }
      if (result.message !== undefined) {
        setError(result.message);
        touched.current = false;
        initial.current = serialize(name, drafts);
        return;
      }
      try {
        const [provider = '', model = ''] = `${drafts[0]!.provider}::${drafts[0]!.model}`.split('::');
        if (provider !== '' && model !== '') globalThis.localStorage?.setItem(MODEL_STORAGE_KEY, `${provider}::${model}`);
      } catch { /* 隐私模式 */ }
      props.onBack();
    } finally {
      setBusy(false);
    }
  };

  const refresh = async (): Promise<void> => {
    if (props.column === undefined) return;
    setRefreshing(true);
    setError(undefined);
    try {
      const result = await props.onRefresh(props.column.id);
      if (!result.ok) setError(result.error ?? t('aiColumn.refreshFailed'));
    } finally {
      setRefreshing(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (props.column === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await props.onDelete(props.column.id);
      if (!result.ok) { setError(result.message ?? t('aiColumn.deleteFailed')); return; }
      props.onBack();
    } finally {
      setBusy(false);
    }
  };

  const statusText = (() => {
    if (props.error !== undefined) return props.error;
    if (props.state === undefined || props.state.status === 'idle') return t('aiColumn.state.idle');
    if (props.state.status === 'refreshing') return t('aiColumn.state.refreshing');
    const at = props.state.computedAt === undefined ? '' : timeOf(props.state.computedAt);
    const calls = props.state.calls ?? 0;
    const tokens = tokensOf(props.state.usage);
    if (props.state.status === 'error') return t('aiColumn.state.error', { time: at, calls });
    if (props.state.status === 'partial') {
      return `${props.state.degraded === undefined ? '' : `${t('aiColumn.degraded')} · `}${t('aiColumn.state.partial', { time: at, calls, tokens, failed: props.state.failed })}`;
    }
    return `${props.state.degraded === undefined ? '' : `${t('aiColumn.degraded')} · `}${t('aiColumn.state.ok', { time: at, calls, tokens })}`;
  })();

  const metricSection = (draft: MetricDraft, index: number): ReactElement => (
    <section className="dsh-invest-watchlist-ai-metric" key={draft.id} data-testid={`ai-metric-${index}`}>
      <div className="dsh-invest-watchlist-ai-metric-head">
        <h5>{t('aiColumn.metric', { n: index + 1 })}</h5>
        <button
          type="button"
          className="dsh-invest-watchlist-icon-button"
          aria-label={t('aiColumn.removeMetric')}
          disabled={drafts.length <= 1 || busy}
          onClick={() => {
            touched.current = true;
            setDrafts((current) => current.filter((_, at) => at !== index));
          }}
        >
          <Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
      <label className="dsh-invest-watchlist-ai-field">
        <span>{t('aiColumn.label')}</span>
        <input
          value={draft.label}
          maxLength={AI_LIMITS.label}
          placeholder={t('aiColumn.labelPlaceholder')}
          data-testid={`ai-metric-label-${index}`}
          onChange={(event) => update(index, { label: event.target.value })}
        />
      </label>
      <label className="dsh-invest-watchlist-ai-field is-wide">
        <span>{t('aiColumn.prompt')}</span>
        <textarea
          value={draft.prompt}
          rows={3}
          placeholder={t('aiColumn.promptPlaceholder')}
          data-testid={`ai-metric-prompt-${index}`}
          onChange={(event) => update(index, { prompt: event.target.value })}
        />
      </label>
      <div className="dsh-invest-watchlist-ai-field is-wide">
        <span>{t('aiColumn.mode')}</span>
        <div className="dsh-invest-watchlist-ai-segment" role="group" aria-label={t('aiColumn.mode')}>
          {(['each', 'group'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={draft.mode === mode ? 'is-active' : ''}
              data-testid={`ai-metric-mode-${mode}-${index}`}
              onClick={() => update(index, { mode })}
            >
              {t(mode === 'each' ? 'aiColumn.modeEach' : 'aiColumn.modeGroup')}
            </button>
          ))}
        </div>
      </div>
      <div className="dsh-invest-watchlist-ai-field is-wide">
        <span>{t('aiColumn.kind')}</span>
        <div className="dsh-invest-watchlist-ai-segment" role="group" aria-label={t('aiColumn.kind')}>
          {(['number', 'text'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              className={draft.kind === kind ? 'is-active' : ''}
              data-testid={`ai-metric-kind-${kind}-${index}`}
              onClick={() => update(index, { kind })}
            >
              {t(kind === 'number' ? 'aiColumn.kindNumber' : 'aiColumn.kindText')}
            </button>
          ))}
        </div>
      </div>
      {draft.kind === 'number' ? (
        <>
          <div className="dsh-invest-watchlist-ai-field is-wide">
            <span>{t('aiColumn.decimals')}</span>
            <div className="dsh-invest-watchlist-ai-segment" role="group" aria-label={t('aiColumn.decimals')}>
              {[0, 1, 2, 3].map((value) => (
                <button
                  key={value}
                  type="button"
                  className={draft.decimals === value ? 'is-active' : ''}
                  onClick={() => update(index, { decimals: value as 0 | 1 | 2 | 3 })}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          <label className="dsh-invest-watchlist-ai-field">
            <span>{t('aiColumn.suffix')}</span>
            <input
              value={draft.suffix}
              maxLength={AI_LIMITS.suffix}
              placeholder="%"
              onChange={(event) => update(index, { suffix: event.target.value })}
            />
          </label>
          <div className="dsh-invest-watchlist-ai-field is-wide">
            <span>{t('aiColumn.direction')}</span>
            <div className="dsh-invest-watchlist-ai-segment" role="group" aria-label={t('aiColumn.direction')}>
              {(['higher-is-up', 'lower-is-up', 'none'] as const).map((direction) => (
                <button
                  key={direction}
                  type="button"
                  className={draft.direction === direction ? 'is-active' : ''}
                  onClick={() => update(index, { direction })}
                >
                  {t(direction === 'higher-is-up'
                    ? 'aiColumn.dirUp'
                    : direction === 'lower-is-up' ? 'aiColumn.dirDown' : 'aiColumn.dirNone')}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
      <div className="dsh-invest-watchlist-ai-field is-wide">
        <span>{t('aiColumn.model')}</span>
        <Menu
          open={modelOpen === index}
          onClose={() => setModelOpen(null)}
          portal
          minWidthFromAnchor
          className="dsh-invest-watchlist-dynamic-select-anchor"
          selectedId={`${draft.provider}::${draft.model}`}
          items={modelItems}
          onSelect={(id) => {
            setModelOpen(null);
            const [provider = '', model = ''] = id.split('::');
            update(index, { provider, model });
          }}
          anchor={(
            <button
              type="button"
              className="dsh-invest-watchlist-dynamic-select"
              data-testid={`ai-metric-model-${index}`}
              disabled={busy || modelLoading || models.length === 0}
              aria-haspopup="menu"
              aria-expanded={modelOpen === index}
              aria-label={`${t('aiColumn.model')}: ${modelLabelOf(draft)}`}
              onClick={() => setModelOpen((open) => open === index ? null : index)}
            >
              <span className="dsh-invest-watchlist-dynamic-select-value">{modelLabelOf(draft)}</span>
              <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
        />
      </div>
      <label className="dsh-invest-watchlist-ai-field is-wide is-toggle">
        <span>{t('aiColumn.web')}</span>
        <input
          type="checkbox"
          checked={draft.web}
          data-testid={`ai-metric-web-${index}`}
          onChange={(event) => update(index, { web: event.target.checked })}
        />
      </label>
    </section>
  );

  return (
    <div className="dsh-invest-watchlist-ai-editor" data-testid="ai-column-editor">
      <div className="dsh-invest-watchlist-ai-editor-head">
        <button type="button" className="dsh-invest-watchlist-settings-back" data-testid="ai-editor-back"
          onClick={props.onRequestBack}>
          ← {t('aiColumn.back')}
        </button>
        <h3>{t(editing ? 'aiColumn.editTitle' : 'aiColumn.title')}</h3>
      </div>
      {modelsError === undefined ? null : (
        <p className="dsh-invest-watchlist-dynamic-error" role="alert">{modelsError}</p>
      )}
      <label className="dsh-invest-watchlist-ai-field is-wide is-name">
        <span>{t('aiColumn.name')}</span>
        <input
          data-modal-autofocus
          value={name}
          maxLength={AI_LIMITS.name}
          placeholder={t('aiColumn.namePlaceholder')}
          data-testid="ai-column-name"
          onChange={(event) => { touched.current = true; setName(event.target.value); setError(undefined); }}
        />
      </label>
      {drafts.map(metricSection)}
      <button
        type="button"
        className="dsh-invest-watchlist-ai-add"
        disabled={drafts.length >= AI_LIMITS.metrics || busy}
        data-testid="ai-add-metric"
        onClick={() => {
          touched.current = true;
          const preferred = models[0];
          setDrafts((current) => [...current, {
            ...blankDraft(),
            provider: current[0]?.provider ?? preferred?.provider ?? '',
            model: current[0]?.model ?? preferred?.id ?? '',
          }]);
        }}
      >
        + {t('aiColumn.addMetric', { n: AI_LIMITS.metrics })}
      </button>
      <p className="dsh-invest-watchlist-ai-editor-status" data-testid="ai-editor-status" role="status">
        {statusText}
      </p>
      {error === undefined ? null : (
        <p className="dsh-invest-watchlist-dynamic-error" role="alert" data-testid="ai-editor-error">{error}</p>
      )}
      {props.confirming ? (
        <div className="dsh-invest-watchlist-ai-confirm" role="alert" data-testid="ai-editor-discard">
          <span>{t('aiColumn.discardTitle')}</span>
          <div>
            <button type="button" className="dsh-invest-watchlist-button" onClick={props.onCancelDiscard}>
              {t('aiColumn.keepEditing')}
            </button>
            <button type="button" className="dsh-invest-watchlist-button is-danger" data-testid="ai-discard-confirm"
              onClick={props.onConfirmDiscard}>
              {t('aiColumn.discard')}
            </button>
          </div>
        </div>
      ) : null}
      <div className="dsh-invest-watchlist-ai-editor-actions">
        <div>
          {editing ? (
            deleteStep ? (
              <>
                <span className="dsh-invest-watchlist-ai-delete-confirm">{t('aiColumn.deleteConfirm')}</span>
                <button type="button" className="dsh-invest-watchlist-button" onClick={() => setDeleteStep(false)}>
                  {t('aiColumn.cancel')}
                </button>
                <button type="button" className="dsh-invest-watchlist-button is-danger" data-testid="ai-delete-confirm"
                  disabled={busy} onClick={() => { void remove(); }}>
                  {t('aiColumn.delete')}
                </button>
              </>
            ) : (
              <button type="button" className="dsh-invest-watchlist-button is-danger" data-testid="ai-delete"
                disabled={busy} onClick={() => setDeleteStep(true)}>
                {t('aiColumn.delete')}
              </button>
            )
          ) : null}
        </div>
        <div>
          <button type="button" className="dsh-invest-watchlist-button" onClick={props.onRequestBack}>
            {t('aiColumn.cancel')}
          </button>
          {editing ? (
            <button type="button" className="dsh-invest-watchlist-button" data-testid="ai-refresh"
              disabled={busy || refreshing || dirty} onClick={() => { void refresh(); }}>
              {refreshing ? t('aiColumn.refreshing') : t('aiColumn.refresh')}
            </button>
          ) : null}
          <button type="button" className="dsh-invest-watchlist-button is-primary" data-testid="ai-save"
            disabled={busy || modelLoading || models.length === 0} onClick={() => { void save(); }}>
            {busy ? t('aiColumn.saving') : t('aiColumn.saveAndRefresh')}
          </button>
        </div>
      </div>
      {props.columnCount >= AI_LIMITS.columns && !editing ? (
        <p className="dsh-invest-watchlist-ai-limit">
          <Lock size={12} strokeWidth={1.8} aria-hidden="true" />
          {t('aiColumn.limit', { n: AI_LIMITS.columns })}
        </p>
      ) : null}
    </div>
  );
}
