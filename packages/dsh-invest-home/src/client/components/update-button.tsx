/**
 * 首页头像右边的插件更新按钮。
 *
 * 只在「真有事要说」时出现:有新版本、正在更新、需重启、上次更新失败。检查失败与
 * 「这个安装不支持在线更新」都不画 —— 那是设置页的事,首页头部不该天天冒错。
 *
 * 与 desktop 那个指示器的差异只有一处:那边点击把动作交给外壳的更新对话框,这边
 * 点击由我们自己确认后调 DSH 插件管理器安装;进度也只有步骤(没有百分比)。
 *
 * @module dsh-invest-home/client/components/update-button
 */

import { createElement, useCallback, useState, useSyncExternalStore, type ReactElement } from 'react';
import { Download, LoaderCircle, RotateCcw } from 'lucide-react';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type { InvestUpdateFace, InvestUpdateState } from '../types.ts';
import type { Translate } from '../i18n.ts';
import { stepLabelOf, updateTitleOf } from '../update-copy.ts';

/** 图标尺寸(与 hero 里的搜索/消息一致)。 */
const ICON_SIZE = 14;

/** 可以出现在 hero 里的阶段。 */
const VISIBLE_PHASES: ReadonlySet<InvestUpdateState['phase']> = new Set([
  'available', 'updating', 'restart-required', 'failed',
]);

/** 订阅 store。 */
function useUpdateState(update: InvestUpdateFace): InvestUpdateState {
  const subscribe = useCallback((listener: () => void) => update.subscribe(listener), [update]);
  const getSnapshot = useCallback(() => update.getSnapshot(), [update]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** 按钮文案。 */
function labelOf(state: InvestUpdateState, t: Translate): string {
  switch (state.phase) {
    case 'updating': return t('update.updating');
    case 'restart-required': return t('update.restart');
    case 'failed': return t('update.retry');
    default: return t('update.available');
  }
}

/** 按钮的长说明(同时给 `title` 与 `aria-label`)。 */
function detailOf(state: InvestUpdateState, t: Translate, locale: string | undefined): string {
  const check = state.check?.check;
  if (check !== undefined && check.state === 'available') {
    return t('update.detail', {
      name: updateTitleOf(check.bundle.title, check.bundle.name, locale),
      from: check.bundle.installed,
      to: check.latest,
    });
  }
  if (state.phase === 'updating') return stepLabelOf(t, state.step);
  if (state.phase === 'restart-required') return t('update.restartDetail', { version: state.receipt?.to ?? '' });
  return state.failure ?? t('update.failedDetail');
}

/** 图标。 */
function iconOf(state: InvestUpdateState): ReactElement {
  if (state.phase === 'updating') {
    return createElement(LoaderCircle, { size: ICON_SIZE, strokeWidth: 2, 'aria-hidden': true, className: 'dsh-invest-home-update-spin' });
  }
  if (state.phase === 'restart-required') {
    return createElement(RotateCcw, { size: ICON_SIZE, strokeWidth: 1.75, 'aria-hidden': true });
  }
  return createElement(Download, { size: ICON_SIZE, strokeWidth: 1.75, 'aria-hidden': true });
}

/** 确认/说明弹窗的开合。 */
type Dialog = 'confirm' | 'restart' | null;

/**
 * 更新按钮。
 * @param props - 更新面、语言与翻译。
 * @returns 按钮(可能什么都不画)与它自己的弹窗。
 */
export function UpdateButton(props: {
  readonly update: InvestUpdateFace;
  readonly locale?: string;
  readonly t: Translate;
}): ReactElement | null {
  const { update, t } = props;
  const state = useUpdateState(update);
  const [dialog, setDialog] = useState<Dialog>(null);
  const label = labelOf(state, t);
  const detail = detailOf(state, t, props.locale);

  if (!state.allowed || !VISIBLE_PHASES.has(state.phase)) return null;

  const check = state.check?.check;
  const available = check !== undefined && check.state === 'available' ? check : undefined;
  const open = (): void => {
    if (state.phase === 'updating') return;
    if (state.phase === 'restart-required') {
      setDialog('restart');
      return;
    }
    if (available !== undefined) {
      setDialog('confirm');
      return;
    }
    // 上一次失败且已经没有可装的版本信息:重新查一次,让按钮回到真实状态。
    void update.check({ force: true });
  };

  const button = createElement('button', {
    type: 'button',
    className: 'dsh-invest-home-update',
    'data-phase': state.phase,
    'aria-label': t('update.aria', { label, detail }),
    title: detail,
    ...(state.phase === 'updating' ? { 'aria-disabled': true } : {}),
    onClick: open,
  },
  createElement('span', { className: 'dsh-invest-home-update-icon', 'aria-hidden': true }, iconOf(state)),
  createElement('span', { className: 'dsh-invest-home-update-label' }, label),
  createElement('span', { className: 'dsh-invest-home-update-dot', 'aria-hidden': true }));

  const close = (): void => { setDialog(null); };

  const confirm = dialog === 'confirm' && available !== undefined
    ? createElement(Modal, {
      open: true,
      title: t('update.confirm.title', { name: updateTitleOf(available.bundle.title, available.bundle.name, props.locale) }),
      closeLabel: t('update.close'),
      onClose: close,
      className: 'dsh-invest-home-update-dialog',
    },
    createElement('div', { className: 'dsh-invest-home-update-dialog-body' },
      createElement('p', { className: 'dsh-invest-home-update-dialog-versions' },
        t('update.confirm.versions', { from: available.bundle.installed, to: available.latest })),
      createElement('p', { className: 'dsh-invest-home-update-dialog-hint' },
        t('update.confirm.rollback', { from: available.bundle.installed })),
      createElement('p', { className: 'dsh-invest-home-update-dialog-warn' }, t('update.confirm.warn'))),
    createElement('div', { className: 'dsh-invest-home-update-dialog-actions' },
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-home-button',
        onClick: close,
      }, t('update.confirm.cancel')),
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-home-button',
        'data-primary': 'true',
        onClick: () => { close(); void update.start(); },
      }, t('update.confirm.action'))))
    : null;

  const restart = dialog === 'restart'
    ? createElement(Modal, {
      open: true,
      title: t('update.restartTitle'),
      closeLabel: t('update.close'),
      onClose: close,
      className: 'dsh-invest-home-update-dialog',
    },
    createElement('div', { className: 'dsh-invest-home-update-dialog-body' },
      createElement('p', { className: 'dsh-invest-home-update-dialog-hint' },
        t('update.restartBody', { version: state.receipt?.to ?? '' }))),
    createElement('div', { className: 'dsh-invest-home-update-dialog-actions' },
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-home-button',
        onClick: close,
      }, t('update.close')),
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-home-button',
        'data-primary': 'true',
        onClick: () => {
          close();
          try {
            globalThis.location?.reload();
          } catch {
            /* 拿不到 location 时用户自己刷新即可 */
          }
        },
      }, t('update.restartReload'))))
    : null;

  return createElement('span', { className: 'dsh-invest-home-update-slot' }, button, confirm, restart);
}
