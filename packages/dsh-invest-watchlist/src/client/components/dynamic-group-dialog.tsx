/**
 * 新建动态分组弹窗。
 *
 * 用户只输入问句、可选的名称与模型；宿主把问句翻译成一条只读 SQL 并执行，
 * 数据源不再单独选（SQL 的空间就是整个标的目录）。表单本身不知道
 * 自己在弹窗还是页面栈整页；壳由 `variant` 决定 —— 宽屏弹窗，窄屏页面栈
 * （见 `../dynamic-page.tsx`）。
 *
 * @module dsh-invest-watchlist/client/components/dynamic-group-dialog
 */

import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { Menu, Modal, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import { PageHeader } from 'dsh-invest/client';
import { Check, ChevronDown } from 'lucide-react';
import type { DynamicApi, DynamicModelInfo, DynamicOutcome } from '../dynamic.ts';
import type { Translate } from '../i18n.ts';

export interface DynamicGroupDialogProps {
  readonly t: Translate;
  readonly dynamicApi: DynamicApi;
  /**
   * 已存在的动态分组。有它就更新并重新运行这一组（run），没有就新建（create）。
   */
  readonly group?: DynamicGroupInitial;
  readonly onCreated: (groupId: string, outcome?: DynamicOutcome) => void;
  readonly onUpdated?: (groupId: string, outcome?: DynamicOutcome) => void;
  readonly onClose: () => void;
  /**
   * 壳：宽屏弹窗（缺省）或窄屏页面栈整页。表单状态与提交两条壳共用。
   */
  readonly variant?: 'dialog' | 'page';
}

/** 编辑已有动态分组时预填的字段。 */
export interface DynamicGroupInitial {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly provider: string;
  readonly model: string;
}

const MODEL_STORAGE_KEY = 'dsh-invest-watchlist:dynamic-model';

/** 新建动态分组。 */
export function DynamicGroupDialog(props: DynamicGroupDialogProps): ReactElement {
  const { t } = props;
  const [name, setName] = useState(props.group?.name ?? '');
  const [prompt, setPrompt] = useState(props.group?.prompt ?? '');
  const [models, setModels] = useState<readonly DynamicModelInfo[]>([]);
  const [modelKey, setModelKey] = useState('');
  const [modelOpen, setModelOpen] = useState(false);
  const [modelLoading, setModelLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'generating' | 'done'>('idle');
  const [error, setError] = useState<string | undefined>(undefined);
  const [loadErrorP, setLoadErrorP] = useState(false);

  /*
   * 只认分组的**身份**：文档在后台刷新会换一个新对象。`reloadKey` 是读取失败后
   * 的重试。
   */
  useEffect(() => {
    let cancelled = false;
    setModelLoading(true);
    setLoadErrorP(false);
    void (async () => {
      const result = await props.dynamicApi.models();
      if (cancelled) return;
      if (result.ok) {
        setModels(result.models);
        let saved = '';
        try { saved = globalThis.localStorage?.getItem(MODEL_STORAGE_KEY) ?? ''; } catch { saved = ''; }
        const preferred = (props.group === undefined
          ? result.models.find((model) => `${model.provider}::${model.id}` === saved)
          : result.models.find((model) =>
            model.provider === props.group!.provider && model.id === props.group!.model))
          ?? result.models.find((model) =>
            model.provider === result.default?.provider && model.id === result.default.id)
          ?? result.models[0];
        if (preferred !== undefined) setModelKey(`${preferred.provider}::${preferred.id}`);
      } else {
        setLoadErrorP(true);
        setError(result.message);
      }
      setModelLoading(false);
    })();
    return () => { cancelled = true; };
  }, [props.dynamicApi, props.group?.id, reloadKey]);

  const grouped = useMemo(() => {
    const map = new Map<string, DynamicModelInfo[]>();
    for (const model of models) {
      const list = map.get(model.provider) ?? [];
      list.push(model);
      map.set(model.provider, list);
    }
    return [...map.entries()];
  }, [models]);
  const currentModel = models.find((model) => `${model.provider}::${model.id}` === modelKey);
  const currentModelLabel = modelLoading
    ? t('dynamic.modelsLoading')
    : currentModel?.name ?? t('dynamic.noModels');
  const modelItems = useMemo<readonly MenuEntry[]>(() => grouped.flatMap(([provider, list]) => [
    { type: 'label', id: `provider:${provider}`, text: provider },
    ...list.map((model) => ({
      id: `${model.provider}::${model.id}`,
      label: model.name,
    })),
  ]), [grouped]);

  const submit = async (): Promise<void> => {
    const text = prompt.trim();
    const [provider = '', model = ''] = modelKey.split('::');
    if (text === '') { setError(t('dynamic.promptRequired')); return; }
    if (provider === '' || model === '') { setError(t('dynamic.modelRequired')); return; }
    setBusy(true);
    setPhase('generating');
    setError(undefined);
    try {
      const typedName = name.trim();
      const nameField = typedName === '' ? {} : { name: typedName };
      const result = props.group === undefined
        ? await props.dynamicApi.create({ ...nameField, prompt: text, provider, model })
        : await props.dynamicApi.run({
          ...nameField,
          groupId: props.group.id,
          prompt: text,
          provider,
          model,
          persistResult: true,
        });
      if (!result.ok) { setPhase('idle'); setError(result.message); return; }
      try { globalThis.localStorage?.setItem(MODEL_STORAGE_KEY, modelKey); } catch { /* 隐私模式 */ }
      setPhase('done');
      await new Promise((resolve) => setTimeout(resolve, 450));
      if (props.group === undefined) props.onCreated(result.groupId, result.outcome);
      else (props.onUpdated ?? props.onCreated)(result.groupId, result.outcome);
    } finally {
      setBusy(false);
    }
  };

  const retryLoad = (): void => {
    setError(undefined);
    setLoadErrorP(false);
    setReloadKey((value) => value + 1);
  };

  const title = t(props.group === undefined ? 'dynamic.title' : 'dynamic.editTitle');
  const idle = !busy && phase === 'idle';
  const progressText = modelLoading
    ? t('dynamic.modelsLoading')
    : phase === 'generating'
      ? t('dynamic.generating')
      : phase === 'done'
        ? t('dynamic.progressDone')
        : undefined;
  const footer = (
    <div className="dsh-invest-watchlist-dynamic-actions">
      <div className="dsh-invest-watchlist-dynamic-actions-copy">
        {error === undefined ? null : (
          <p className="dsh-invest-watchlist-dynamic-error" role="alert" data-testid="dynamic-error">
            {error}
            {loadErrorP ? (
              <button type="button" className="dsh-invest-watchlist-dynamic-retry" onClick={retryLoad}>
                {t('surface.retry')}
              </button>
            ) : null}
          </p>
        )}
        {error !== undefined || progressText === undefined ? null : (
          <p className="dsh-invest-watchlist-dynamic-progress" role="status"
            data-testid="dynamic-progress" data-phase={phase}>
            {phase === 'done'
              ? <Check size={13} strokeWidth={2} aria-hidden="true" />
              : <span className="dsh-invest-watchlist-dynamic-spinner" aria-hidden="true" />}
            {progressText}
          </p>
        )}
      </div>
      <div className="dsh-invest-watchlist-dynamic-actions-buttons">
        <button type="button" className="dsh-invest-watchlist-button" onClick={props.onClose}>
          {t('dynamic.cancel')}
        </button>
        <button type="button" className="dsh-invest-watchlist-button is-primary"
          data-testid="dynamic-create"
          disabled={busy || modelLoading || models.length === 0}
          onClick={() => { void submit(); }}>
          {busy
            ? t('dynamic.creating')
            : t(props.group === undefined
              ? (props.variant === 'page' ? 'dynamic.createShort' : 'dynamic.create')
              : 'dynamic.update')}
        </button>
      </div>
    </div>
  );

  const body = (
    <div className="dsh-invest-watchlist-dynamic-body" data-testid="dynamic-dialog">
      <div className="dsh-invest-watchlist-dynamic-field">
        <span className="dsh-invest-watchlist-dynamic-label">{t('dynamic.prompt')}</span>
        <textarea data-modal-autofocus data-testid="dynamic-prompt" value={prompt} rows={4}
          disabled={busy}
          aria-label={t('dynamic.prompt')}
          placeholder={t('dynamic.promptPlaceholder')}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || !idle) return;
            event.preventDefault();
            void submit();
          }} />
        <div className="dsh-invest-watchlist-dynamic-chips">
          <span className="dsh-invest-watchlist-dynamic-chips-label">{t('dynamic.examples')}</span>
          {[
            t('dynamic.example1'),
            t('dynamic.example2'),
            t('dynamic.example3'),
          ].map((example) => (
            <button key={example} type="button" disabled={busy} onClick={() => setPrompt(example)}>
              {example}
            </button>
          ))}
        </div>
      </div>

      <label className="dsh-invest-watchlist-dynamic-field dsh-invest-watchlist-dynamic-name">
        <span className="dsh-invest-watchlist-dynamic-label">{t('dynamic.name')}</span>
        <input data-testid="dynamic-name" value={name} disabled={busy}
          placeholder={t('dynamic.namePlaceholder')}
          onChange={(event) => setName(event.target.value)} />
      </label>

      <div className="dsh-invest-watchlist-dynamic-run">
        <div className="dsh-invest-watchlist-dynamic-run-row">
          <span className="dsh-invest-watchlist-dynamic-run-label">{t('dynamic.model')}</span>
          <Menu
            open={modelOpen}
            onClose={() => setModelOpen(false)}
            portal
            minWidthFromAnchor
            className="dsh-invest-watchlist-dynamic-select-anchor"
            selectedId={modelKey}
            items={modelItems}
            onSelect={(id) => { setModelOpen(false); setModelKey(id); setError(undefined); }}
            anchor={(
              <button type="button" className="dsh-invest-watchlist-dynamic-select"
                data-testid="dynamic-model"
                disabled={busy || modelLoading || models.length === 0}
                aria-haspopup="menu"
                aria-expanded={modelOpen}
                aria-label={`${t('dynamic.model')}: ${currentModelLabel}`}
                onClick={() => setModelOpen((open) => !open)}>
                <span className="dsh-invest-watchlist-dynamic-select-value">{currentModelLabel}</span>
                <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
          />
        </div>
      </div>
    </div>
  );

  /*
   * 窄屏下这一页由核心的页面栈承载（见 dynamic-page.tsx），自己不画 Modal；
   * 宽屏仍是弹窗。两份壳共用上面的 fields 与 footer。
   */
  if (props.variant === 'page') {
    return (
      <div className="dsh-invest-watchlist-dynamic-page" data-testid="dynamic-page">
        <PageHeader title={title} back={props.onClose} t={t} />
        <div className="dsh-invest-watchlist-dynamic-page-body">
          {body}
          <div className="dsh-invest-watchlist-dynamic-page-actions">{footer}</div>
        </div>
      </div>
    );
  }

  return (
    <Modal
      open
      title={title}
      closeLabel={t('surface.close')}
      onClose={props.onClose}
      className="dsh-invest-watchlist-dynamic"
      contentClassName="dsh-invest-watchlist-dynamic-content"
      footer={footer}
    >
      {body}
    </Modal>
  );
}
