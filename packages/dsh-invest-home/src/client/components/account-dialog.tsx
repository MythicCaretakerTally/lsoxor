// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 账号弹窗:头像点开后的**模态认证面**。
 *
 * 模态层用宿主的 `Modal`(portal 到 `document.body`、遮罩、只关最上层的 Esc、焦点
 * 归还)。为什么不自己写一层:首页根节点开了 `container-type`,它是 `position: fixed`
 * 后代的包含块,原地画的覆盖层只会盖住右侧栏;而焦点/键盘/置顶层序是一整套容易做漏的
 * 行为,宿主的实现已经在所有对话框上被验证过。
 *
 * 弹窗里只有三种内容:协议缺席的说明、账号状态(加载/不可用/已登录),以及
 * 未登录时提供方的 `AuthPanel`(登录与注册都在它里面)。标题用协议自己的名字。
 *
 * @module dsh-invest-home/client/components/account-dialog
 */

import { createElement, useState, type ReactElement } from 'react';
import { LogOut, RefreshCw } from 'lucide-react';
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  accountLabel,
  type InvestHomeAccountProtocol,
  type InvestHomeAccountSnapshot,
} from '../account.ts';
import type { Translate } from '../i18n.ts';

/** 账号弹窗 props。 */
export interface AccountDialogProps {
  readonly t: Translate;
  readonly protocol?: InvestHomeAccountProtocol;
  readonly snapshot: InvestHomeAccountSnapshot;
  readonly locale?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  readonly onClose: () => void;
  readonly onSignedIn: () => void;
}

/** 头像里的首字。 */
function initialOf(name: string | undefined): string {
  const text = (name ?? '').trim();
  return text === '' ? '?' : text.slice(0, 1).toUpperCase();
}

/**
 * 账号弹窗。
 * @param props - 协议、快照与环境。
 * @returns 宿主 `Modal` 里的一张账号卡。
 */
export function AccountDialog(props: AccountDialogProps): ReactElement {
  const { t, protocol, snapshot } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signOut = (): void => {
    if (protocol?.signOut === undefined || busy) return;
    setBusy(true);
    setError(null);
    void Promise.resolve()
      .then(() => protocol.signOut?.())
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => { setBusy(false); });
  };

  const refresh = (): void => {
    try {
      protocol?.refresh?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const body = ((): ReactElement => {
    if (protocol === undefined) {
      return createElement('div', { className: 'dsh-invest-home-account-text' },
        createElement('div', null, t('account.noProvider')),
        createElement('div', { className: 'dsh-invest-home-account-hint' }, t('account.noProviderHint')));
    }
    if (snapshot.status === 'loading') {
      return createElement('div', { className: 'dsh-invest-home-account-row' },
        createElement('span', { className: 'dsh-invest-home-spinner', 'aria-hidden': true }),
        createElement('span', { className: 'dsh-invest-home-account-text' }, t('account.loading')));
    }
    if (snapshot.status === 'unavailable') {
      return createElement('div', null,
        createElement('div', { className: 'dsh-invest-home-account-text' },
          snapshot.detail ?? t('account.unavailableHint')),
        error === null ? null : createElement('div', { className: 'dsh-invest-home-account-hint', role: 'alert' }, error),
        protocol.refresh === undefined
          ? null
          : createElement(Button, {
            variant: 'ghost',
            size: 'sm',
            className: 'dsh-invest-home-account-action',
            icon: createElement(RefreshCw, { size: 14, 'aria-hidden': true }),
            onClick: refresh,
          }, t('account.retry')));
    }
    if (snapshot.status === 'authenticated') {
      const user = snapshot.user;
      return createElement('div', null,
        createElement('div', { className: 'dsh-invest-home-account-row' },
          createElement('span', { className: 'dsh-invest-home-account-avatar', 'aria-hidden': true },
            user?.avatarUrl === undefined
              ? initialOf(user?.name)
              : createElement('img', {
                src: user.avatarUrl,
                alt: '',
                loading: 'lazy',
                referrerPolicy: 'no-referrer',
              })),
          createElement('div', { style: { minWidth: 0 } },
            createElement('div', { className: 'dsh-invest-home-account-name' }, user?.name ?? ''),
            user?.handle === undefined
              ? null
              : createElement('div', { className: 'dsh-invest-home-account-handle' }, `@${user.handle}`))),
        error === null ? null : createElement('div', { className: 'dsh-invest-home-account-hint', role: 'alert' }, error),
        createElement(Button, {
          variant: 'outline',
          size: 'sm',
          className: 'dsh-invest-home-account-action',
          icon: createElement(LogOut, { size: 14, 'aria-hidden': true }),
          disabled: busy,
          onClick: signOut,
        }, t('account.signOut')));
    }
    const AuthPanel = protocol.AuthPanel;
    if (AuthPanel === undefined) {
      return createElement('div', { className: 'dsh-invest-home-account-text' },
        createElement('div', null, t('account.noForm')),
        createElement('div', { className: 'dsh-invest-home-account-hint' }, t('account.noFormHint')));
    }
    return createElement(AuthPanel, {
      ...(props.locale === undefined ? {} : { locale: props.locale }),
      ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
      onSignedIn: props.onSignedIn,
    });
  })();

  return createElement(Modal, {
    open: true,
    title: protocol === undefined ? t('account.menu') : accountLabel(protocol),
    closeLabel: t('account.close'),
    onClose: props.onClose,
    className: 'dsh-invest-home-account-dialog',
  }, createElement('div', { className: 'dsh-invest-home-account-body' }, body));
}
