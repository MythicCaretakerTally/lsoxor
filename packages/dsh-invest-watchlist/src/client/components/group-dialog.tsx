// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 新建 / 重命名分组弹窗。
 *
 * 走宿主 `Modal`：遮罩、Esc、焦点层与焦点归还都由宿主负责，这里只提供名称输入与
 * 两个动作。分组名在整份文档里唯一，与宿主 `watchlist.group.add` / `rename` 的
 * 规则一致：去首尾空白后精确比较。
 *
 * @module dsh-invest-watchlist/client/components/group-dialog
 */

import { useState, type ReactElement } from 'react';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type { Translate } from '../i18n.ts';

export interface GroupDialogName {
  readonly id: string;
  readonly name: string;
}

export interface GroupDialogProps {
  readonly t: Translate;
  readonly mode?: 'create' | 'rename';
  readonly initialName?: string;
  /** 用于同名检查；重命名时通过 `exceptId` 排除自己。 */
  readonly existingNames?: readonly GroupDialogName[];
  readonly exceptId?: string;
  readonly onClose: () => void;
  /** 名称已去掉首尾空白，且保证非空。 */
  readonly onSubmit: (name: string) => void;
}

/** 新建 / 重命名分组。 */
export function GroupDialog(props: GroupDialogProps): ReactElement {
  const { t, mode = 'create' } = props;
  const initial = props.initialName ?? '';
  const [name, setName] = useState(initial);
  const trimmed = name.trim();
  const taken = trimmed !== ''
    && (props.existingNames ?? []).some((one) => one.id !== props.exceptId && one.name.trim() === trimmed);
  const unchanged = mode === 'rename' && trimmed === initial.trim();
  const canSubmit = trimmed !== '' && !taken && !unchanged;

  const submit = (): void => {
    if (!canSubmit) return;
    props.onSubmit(trimmed);
  };

  return (
    <Modal
      open
      title={mode === 'rename' ? t('group.renameTitle') : t('group.new')}
      closeLabel={t('surface.close')}
      onClose={props.onClose}
      className="dsh-invest-watchlist-group-dialog"
      footer={(
        <>
          <button type="button" className="dsh-invest-watchlist-button" onClick={props.onClose}>
            {t('group.cancel')}
          </button>
          <button
            type="button"
            className="dsh-invest-watchlist-button is-primary"
            data-testid="group-dialog-create"
            data-mode={mode}
            disabled={!canSubmit}
            onClick={submit}
          >
            {mode === 'rename' ? t('group.save') : t('group.create')}
          </button>
        </>
      )}
    >
      <label className="dsh-invest-watchlist-group-dialog-field">
        <span>{t('group.namePlaceholder')}</span>
        <input
          data-modal-autofocus
          data-testid="group-dialog-input"
          value={name}
          placeholder={t('group.namePlaceholder')}
          aria-invalid={taken ? 'true' : undefined}
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => { if (mode === 'rename') event.currentTarget.select(); }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            submit();
          }}
        />
      </label>
      {taken
        ? <p className="dsh-invest-watchlist-group-dialog-error" role="alert">{t('group.nameTaken')}</p>
        : null}
    </Modal>
  );
}
