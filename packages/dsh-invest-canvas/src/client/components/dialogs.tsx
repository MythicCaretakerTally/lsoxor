// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布的四个弹层:加卡、卡片设置(含订阅)、改名、删除确认。
 *
 * 都是**受控**组件(open 由页面给),弹层本身不读文档、不发请求 —— 页面拿到
 * 回调再走同一条 `mutate` 路径。
 *
 * 用 `createPortal` 到 `document.body`:画布根有 `container-type`,它会成为
 * `position: fixed` 后代的包含块,不 portal 的弹层会被裁在画布里。
 *
 * @module dsh-invest-canvas/client/components/dialogs
 */

import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Plus, X } from 'lucide-react';
import type { CanvasCard, CanvasSubscription } from '../../shared/canvas.ts';
import type { CanvasCardTypeEntry, Translate } from '../card-contract.ts';

/** 弹层外壳。 */
function Dialog(props: {
  readonly open: boolean;
  readonly title: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly footer?: ReactNode;
}): ReactElement | null {
  useEffect(() => {
    if (!props.open) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') props.onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); };
  }, [props.open, props.onClose]);

  if (!props.open) return null;
  return createPortal(
    <div className="dsh-invest-canvas-dialog-layer">
      <div className="dsh-invest-canvas-dialog-backdrop" aria-hidden="true" onClick={props.onClose} />
      <div className="dsh-invest-canvas-dialog" role="dialog" aria-modal="true" aria-label={props.title}>
        <header className="dsh-invest-canvas-dialog-head">
          <h2 className="dsh-invest-canvas-dialog-title">{props.title}</h2>
          <button type="button" className="dsh-invest-canvas-icon" aria-label={props.closeLabel} onClick={props.onClose}>
            <X size={14} />
          </button>
        </header>
        <div className="dsh-invest-canvas-dialog-body">{props.children}</div>
        {props.footer === undefined ? null : <footer className="dsh-invest-canvas-dialog-foot">{props.footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/** 加卡弹层。 */
export function AddCardDialog(props: {
  readonly open: boolean;
  readonly types: readonly CanvasCardTypeEntry[];
  readonly locale?: string;
  readonly t: Translate;
  readonly onClose: () => void;
  readonly onAdd: (typeId: string) => void;
}): ReactElement {
  const titleOf = (entry: CanvasCardTypeEntry): string => localizedText(entry.descriptor.label, props.locale);
  return (
    <Dialog
      open={props.open}
      title={props.t('addCard.title')}
      closeLabel={props.t('action.close')}
      onClose={props.onClose}
    >
      {props.types.length === 0
        ? (
          <div className="dsh-invest-canvas-empty">
            <span>{props.t('addCard.empty')}</span>
            <span className="dsh-invest-canvas-empty-hint">{props.t('addCard.emptyHint')}</span>
          </div>
        )
        : (
          <div className="dsh-invest-canvas-type-list">
            {props.types.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="dsh-invest-canvas-type-item"
                onClick={() => { props.onAdd(entry.id); props.onClose(); }}
              >
                <span className="dsh-invest-canvas-type-name">{titleOf(entry)}</span>
                {entry.descriptor.description === undefined
                  ? null
                  : <span className="dsh-invest-canvas-type-desc">{localizedText(entry.descriptor.description, props.locale)}</span>}
                <Plus size={14} className="dsh-invest-canvas-type-plus" />
              </button>
            ))}
          </div>
        )}
    </Dialog>
  );
}

/** 一个本地化的双语文本。 */
export function localizedText(text: { readonly zh: string; readonly en: string } | undefined, locale?: string): string {
  if (text === undefined) return '';
  return locale?.toLowerCase().startsWith('zh') === true ? text.zh : text.en;
}

function parseObject(text: string, what: string): { readonly ok: true; readonly value?: Record<string, unknown> } | { readonly ok: false; readonly message: string } {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true };
  try {
    const value: unknown = JSON.parse(trimmed);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { ok: false, message: `${what}: 必须是 JSON 对象` };
    }
    return { ok: true, value: value as Record<string, unknown> };
  } catch {
    return { ok: false, message: `${what}: JSON 解析失败` };
  }
}

/** 卡片设置:标题 + 数据订阅。 */
export function CardSettingsDialog(props: {
  readonly open: boolean;
  readonly card: CanvasCard | undefined;
  readonly typeLabel: string;
  readonly locale?: string;
  readonly t: Translate;
  readonly onClose: () => void;
  readonly onApply: (patch: { readonly title: string | null; readonly subscription: CanvasSubscription | null; readonly enabled: boolean }) => void;
}): ReactElement | null {
  const { card, t } = props;
  const [title, setTitle] = useState('');
  const [dataset, setDataset] = useState('');
  const [scene, setScene] = useState('');
  const [params, setParams] = useState('');
  const [sceneParams, setSceneParams] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    if (!props.open || card === undefined) return;
    setTitle(card.title ?? '');
    setEnabled(card.enabled);
    setDataset(card.subscription?.id ?? '');
    setScene(card.subscription?.scene ?? '');
    setParams(card.subscription?.params === undefined ? '' : JSON.stringify(card.subscription.params, null, 2));
    setSceneParams(card.subscription?.sceneParams === undefined ? '' : JSON.stringify(card.subscription.sceneParams, null, 2));
    setError(undefined);
  }, [props.open, card?.id]);

  if (card === undefined) return null;

  const apply = (): void => {
    if (dataset.trim() === '') {
      props.onApply({ title: title.trim() === '' ? null : title.trim(), subscription: null, enabled });
      return;
    }
    const paramsResult = parseObject(params, t('subscription.params'));
    if (!paramsResult.ok) { setError(paramsResult.message); return; }
    const sceneParamsResult = parseObject(sceneParams, t('subscription.sceneParams'));
    if (!sceneParamsResult.ok) { setError(sceneParamsResult.message); return; }
    props.onApply({
      title: title.trim() === '' ? null : title.trim(),
      enabled,
      subscription: {
        id: dataset.trim(),
        ...(scene.trim() === '' ? {} : { scene: scene.trim() }),
        ...(paramsResult.value === undefined ? {} : { params: paramsResult.value }),
        ...(sceneParamsResult.value === undefined ? {} : { sceneParams: sceneParamsResult.value }),
      },
    });
  };

  return (
    <Dialog
      open={props.open}
      title={t('card.settings')}
      closeLabel={t('action.close')}
      onClose={props.onClose}
      footer={(
        <>
          <button type="button" className="dsh-invest-canvas-link" onClick={() => { props.onApply({ title: title.trim() === '' ? null : title.trim(), subscription: null, enabled }); }}>
            {t('subscription.clear')}
          </button>
          <span className="dsh-invest-canvas-card-spacer" />
          <button type="button" className="dsh-invest-canvas-btn" onClick={props.onClose}>{t('action.cancel')}</button>
          <button type="button" className="dsh-invest-canvas-btn dsh-invest-canvas-btn-primary" onClick={apply}>{t('action.apply')}</button>
        </>
      )}
    >
      <div className="dsh-invest-canvas-field">
        <span className="dsh-invest-canvas-field-label">{props.typeLabel}</span>
        <input
          className="dsh-invest-canvas-input"
          value={title}
          placeholder={t('card.titlePlaceholder')}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <label className="dsh-invest-canvas-check">
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        <span>{t('card.enabled')}</span>
      </label>
      <div className="dsh-invest-canvas-field">
        <label className="dsh-invest-canvas-field-label" htmlFor="dsh-invest-canvas-dataset">{t('subscription.dataset')}</label>
        <input
          id="dsh-invest-canvas-dataset"
          className="dsh-invest-canvas-input"
          value={dataset}
          placeholder={t('subscription.datasetPlaceholder')}
          onChange={(event) => setDataset(event.target.value)}
        />
      </div>
      <div className="dsh-invest-canvas-field">
        <label className="dsh-invest-canvas-field-label" htmlFor="dsh-invest-canvas-scene">{t('subscription.scene')}</label>
        <input
          id="dsh-invest-canvas-scene"
          className="dsh-invest-canvas-input"
          value={scene}
          placeholder={t('subscription.scenePlaceholder')}
          onChange={(event) => setScene(event.target.value)}
        />
      </div>
      <div className="dsh-invest-canvas-field">
        <label className="dsh-invest-canvas-field-label" htmlFor="dsh-invest-canvas-params">{t('subscription.params')}</label>
        <textarea
          id="dsh-invest-canvas-params"
          className="dsh-invest-canvas-code"
          value={params}
          onChange={(event) => setParams(event.target.value)}
          rows={3}
        />
      </div>
      <div className="dsh-invest-canvas-field">
        <label className="dsh-invest-canvas-field-label" htmlFor="dsh-invest-canvas-scene-params">{t('subscription.sceneParams')}</label>
        <textarea
          id="dsh-invest-canvas-scene-params"
          className="dsh-invest-canvas-code"
          value={sceneParams}
          onChange={(event) => setSceneParams(event.target.value)}
          rows={3}
        />
      </div>
      {error === undefined ? null : <div className="dsh-invest-canvas-error">{error}</div>}
    </Dialog>
  );
}

/** 单行输入弹层(改名 / 新建)。 */
export function PromptDialog(props: {
  readonly open: boolean;
  readonly title: string;
  readonly label: string;
  readonly initial: string;
  readonly placeholder: string;
  readonly confirmLabel: string;
  readonly t: Translate;
  readonly onClose: () => void;
  readonly onConfirm: (value: string) => void;
}): ReactElement | null {
  const [value, setValue] = useState(props.initial);
  useEffect(() => { if (props.open) setValue(props.initial); }, [props.open, props.initial]);
  const submit = (): void => {
    const trimmed = value.trim();
    if (trimmed === '') return;
    props.onConfirm(trimmed);
  };
  return (
    <Dialog
      open={props.open}
      title={props.title}
      closeLabel={props.t('action.close')}
      onClose={props.onClose}
      footer={(
        <>
          <button type="button" className="dsh-invest-canvas-btn" onClick={props.onClose}>{props.t('action.cancel')}</button>
          <button type="button" className="dsh-invest-canvas-btn dsh-invest-canvas-btn-primary" onClick={submit}>{props.confirmLabel}</button>
        </>
      )}
    >
      <label className="dsh-invest-canvas-field">
        <span className="dsh-invest-canvas-field-label">{props.label}</span>
        <input
          className="dsh-invest-canvas-input"
          value={value}
          autoFocus
          placeholder={props.placeholder}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') submit(); }}
        />
      </label>
    </Dialog>
  );
}

/** 删除确认。 */
export function ConfirmDialog(props: {
  readonly open: boolean;
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  readonly t: Translate;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}): ReactElement {
  return (
    <Dialog
      open={props.open}
      title={props.title}
      closeLabel={props.t('action.close')}
      onClose={props.onClose}
      footer={(
        <>
          <button type="button" className="dsh-invest-canvas-btn" onClick={props.onClose}>{props.t('action.cancel')}</button>
          <button type="button" className="dsh-invest-canvas-btn dsh-invest-canvas-btn-danger" onClick={props.onConfirm}>{props.confirmLabel}</button>
        </>
      )}
    >
      <p className="dsh-invest-canvas-confirm-body">{props.body}</p>
    </Dialog>
  );
}
