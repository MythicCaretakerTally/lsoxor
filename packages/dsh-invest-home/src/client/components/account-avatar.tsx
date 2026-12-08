// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 第一行左边的登录头像。
 *
 * 头像的**外观**归首页(半径、尺寸、状态点),**登录态**归登录协议。协议缺席时
 * 画一个未登录的通用头像 —— 点击仍然会打开账号面板,里面说清「还没有登录方式」,
 * 而不是把整行藏掉(藏掉的话用户连「这里能登录」都不知道)。
 *
 * @module dsh-invest-home/client/components/account-avatar
 */

import { createElement, type ReactElement } from 'react';
import { UserRound } from 'lucide-react';
import type { InvestHomeAccountSnapshot } from '../account.ts';
import type { Translate } from '../i18n.ts';

/** 头像 props。 */
export interface AccountAvatarProps {
  readonly snapshot: InvestHomeAccountSnapshot;
  readonly hasProvider: boolean;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly t: Translate;
}

/**
 * 头像的替代文字。读屏听到的是**状态**,不是「按钮」。
 * @param snapshot - 登录态。
 * @param t - 翻译。
 * @returns 一句话。
 */
function labelOf(snapshot: InvestHomeAccountSnapshot, t: Translate): string {
  switch (snapshot.status) {
    case 'loading':
      return t('account.loading');
    case 'unavailable':
      return t('account.unavailable');
    case 'authenticated':
      return t('account.signedInAs', { name: snapshot.user?.name ?? '' });
    default:
      return t('account.signIn');
  }
}

/**
 * 取名字的第一个字(没有名字时退回问号)。
 * @param name - 显示名。
 * @returns 一个大写字符。
 */
function initialOf(name: string | undefined): string {
  const text = (name ?? '').trim();
  return text === '' ? '?' : text.slice(0, 1).toUpperCase();
}

/**
 * 登录头像。
 * @param props - 登录态与开关回调。
 * @returns 圆形按钮。
 */
export function AccountAvatar(props: AccountAvatarProps): ReactElement {
  const { snapshot, t } = props;
  const authenticated = snapshot.status === 'authenticated' && snapshot.user !== undefined;
  const name = snapshot.user?.name;
  const avatarUrl = snapshot.user?.avatarUrl;

  const content = snapshot.status === 'loading'
    ? createElement('span', { className: 'dsh-invest-home-spinner', 'aria-hidden': true })
    : authenticated && avatarUrl !== undefined
      ? createElement('img', { src: avatarUrl, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' })
      : authenticated
        ? createElement('span', { className: 'dsh-invest-home-avatar-initials', 'aria-hidden': true }, initialOf(name))
        : createElement(UserRound, { size: 18, strokeWidth: 1.75, 'aria-hidden': true });

  return createElement('button', {
    type: 'button',
    className: 'dsh-invest-home-avatar',
    'data-status': snapshot.status,
    'aria-label': labelOf(snapshot, t),
    'aria-haspopup': 'dialog',
    'aria-expanded': props.open,
    title: props.hasProvider ? t('account.menu') : t('account.noProvider'),
    onClick: props.onToggle,
  }, content);
}
