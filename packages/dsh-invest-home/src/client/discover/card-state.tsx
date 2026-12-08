/**
 * 卡片 body 的异常态：为什么没有数据 + 一次重试（热榜卡与整页榜单共用）。
 *
 * 用警告琥珀而不是错误红：这个界面里红/绿表示涨跌方向，故障不是一次行情。
 * 状态词归外框的状态章（`status-chip`），这里只答原因与下一步。
 *
 * @module dsh-invest-home/client/discover/card-state
 */

import { createElement, type ReactElement } from 'react';
import type { HomeCardData } from '../../shared/cards.ts';
import { DICT_EN } from '../i18nEn.ts';
import { DICT_ZH, type DictKey } from '../i18nZh.ts';

type Dict = Readonly<Record<DictKey, string>>;

function dictOf(locale: string | undefined): Dict {
  return locale !== undefined && locale.toLowerCase().startsWith('en') ? DICT_EN : DICT_ZH;
}

/** `HomeCardData` 的失败分片。 */
export type HomeCardError = Extract<HomeCardData, { status: 'error' }>;

/**
 * 失败态：原因（两行以内）+ 重试；重试走同一条 dataset 订阅，不新开请求。
 * @param props - 失败分片与界面语言。
 * @returns 状态块。
 */
export function CardErrorState(props: {
  readonly data: HomeCardError;
  readonly locale?: string;
}): ReactElement {
  const dict = dictOf(props.locale);
  const message = props.data.message.trim() === '' ? dict['card.failed'] : props.data.message.trim();
  return createElement('div', { className: 'dsh-invest-home-card-state', role: 'status' },
    createElement('p', {
      className: 'dsh-invest-home-card-state-text',
      title: message,
    }, message),
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-home-card-state-action',
      'data-card-interactive': 'true',
      onClick: () => { props.data.retry(); },
    }, dict['card.retry']));
}

/**
 * 读取态：与真行同样高的几根骨架；可读文本仍在（视觉上隐藏）。
 * @param props - 界面语言。
 * @returns 骨架块。
 */
export function CardLoadingState(props: { readonly locale?: string }): ReactElement {
  return createElement('div', { className: 'dsh-invest-home-card-skeleton', role: 'status' },
    createElement('span', { className: 'dsh-invest-home-sr' }, dictOf(props.locale)['card.loading']),
    [0, 1, 2].map((index) => createElement('span', {
      key: index,
      className: 'dsh-invest-home-card-skeleton-line',
      'aria-hidden': 'true',
    })));
}
