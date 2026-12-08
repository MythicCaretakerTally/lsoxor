// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 新建「我的」脚本：标题、范围与 Pine 源码。
 *
 * @module dsh-invest-indicator/client/picker/save-dialog
 */

import { useState, type ReactElement } from 'react';
import type { Translate } from '../i18n.ts';
import { CloseIcon } from './icons.tsx';

/** 保存输入。 */
export interface SaveScriptInput {
  readonly title: string;
  readonly scope: 'global' | 'workspace';
  readonly pine: string;
}

/** 弹窗依赖。 */
export interface SaveScriptDialogProps {
  readonly t: Translate;
  readonly close: () => void;
  readonly save: (input: SaveScriptInput) => Promise<void>;
  readonly initial?: SaveScriptInput;
  readonly editing?: boolean;
}

/** 新建脚本弹窗。 */
export function SaveScriptDialog({ t, close, save, initial, editing = false }: SaveScriptDialogProps): ReactElement {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [scope, setScope] = useState<'global' | 'workspace'>(initial?.scope ?? 'global');
  const [pine, setPine] = useState(initial?.pine ?? '');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    if (title.trim() === '' || pine.trim() === '') {
      setError(t('indicatorPicker.save.required'));
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await save({ title: title.trim(), scope, pine });
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dsh-invest-source-backdrop">
      <div className="dsh-invest-source-dialog" role="dialog" aria-modal="true" aria-label={t('indicatorPicker.mine.saveTitle')}>
        <div className="dsh-invest-source-head">
          <h2>{editing ? t('indicatorPicker.mine.editTitle') : t('indicatorPicker.mine.saveTitle')}</h2>
          <button type="button" className="dsh-invest-indicator-close" onClick={close} aria-label={t('indicatorPicker.close')}><CloseIcon size={16} /></button>
        </div>
        <form className="dsh-invest-source-body dsh-invest-source-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label className="dsh-invest-source-field">
            <span>{t('indicatorPicker.save.name')} <em>*</em></span>
            <input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
          </label>
          <div className="dsh-invest-source-field">
            <span>{t('indicatorPicker.save.scope')}</span>
            <div className="dsh-invest-source-transport" role="tablist">
              <button type="button" role="tab" aria-selected={scope === 'global'} className={scope === 'global' ? 'is-active' : ''} onClick={() => setScope('global')}>{t('indicatorPicker.save.global')}</button>
              <button type="button" role="tab" aria-selected={scope === 'workspace'} className={scope === 'workspace' ? 'is-active' : ''} onClick={() => setScope('workspace')}>{t('indicatorPicker.save.workspace')}</button>
            </div>
          </div>
          <label className="dsh-invest-source-field">
            <span>{t('indicatorPicker.save.code')} <em>*</em></span>
            <textarea className="dsh-invest-indicator-save-code" value={pine} onChange={(event) => setPine(event.target.value)} spellCheck={false} />
          </label>
          {error === undefined ? null : <p className="dsh-invest-source-error-text" role="alert">{error}</p>}
          <div className="dsh-invest-source-actions">
            <button type="button" className="is-ghost" onClick={close}>{t('indicatorPicker.cancel')}</button>
            <button type="submit" disabled={busy || title.trim() === '' || pine.trim() === ''}>{busy ? t('indicatorPicker.adding') : t('indicatorPicker.save.submit')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
