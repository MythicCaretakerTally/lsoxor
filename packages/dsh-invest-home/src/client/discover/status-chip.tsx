/**
 * 卡片的数据状态章：实时 / 缓存 / 读取中 / 离线 / 空。
 *
 * 卡片外框与卡片详情页的 header 共用同一枚章：状态到文案的映射只写在 {@link chipOf}
 * 一处，两个面不会各说各话。缓存/过期章带 `role="status"`，因为卡片 body 已经不
 * 重复那句过期提示，它和详情页 header 的章就是读屏唯一的状态出口。
 *
 * @module dsh-invest-home/client/discover/status-chip
 */

import { createElement, type ReactElement } from 'react';
import type { HomeCardData } from '../../shared/cards.ts';
import { DICT_EN } from '../i18nEn.ts';
import { interpolate } from '../i18n.ts';
import { DICT_ZH, type DictKey } from '../i18nZh.ts';

/** 状态章的显示状态。 */
export interface StatusChipState {
  readonly label: string;
  readonly title: string;
  readonly tone: 'live' | 'cached' | 'loading' | 'error' | 'empty';
}

/** `HH:MM`；非法时间给空串（宁可没有，也不画一个假时间）。 */
function clockOf(asOf: number): string {
  if (!Number.isFinite(asOf)) return '';
  const date = new Date(asOf);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * 把数据五态折成状态章。
 *
 * `static` 是「这张卡没有 dataset」（数据中心），不画章：它没有「现在新不新」这件事。
 * @param data - 数据五态。
 * @param t - 文案函数。
 * @returns 状态章；静态卡为 undefined。
 */
export function chipOf(
  data: HomeCardData | undefined,
  t: (key: DictKey) => string,
): StatusChipState | undefined {
  if (data === undefined || data.status === 'static') return undefined;
  if (data.status === 'loading') {
    return { label: t('card.loading'), title: t('card.loading'), tone: 'loading' };
  }
  if (data.status === 'error') {
    return { label: t('card.failed'), title: data.message, tone: 'error' };
  }
  if (data.status === 'empty') {
    return { label: t('card.empty'), title: t('card.empty'), tone: 'empty' };
  }
  const time = clockOf(data.asOf);
  if (data.cached === true) {
    return {
      label: t('card.cached'),
      title: time === '' ? t('card.cached') : interpolate(t('card.cachedHint'), { time }),
      tone: 'cached',
    };
  }
  if (data.stale === true) {
    return { label: t('card.staleShort'), title: t('card.stale'), tone: 'cached' };
  }
  return { label: t('card.live'), title: t('card.live'), tone: 'live' };
}

/**
 * 画一枚状态章；没有状态（数据面缺席 / 静态卡）时什么都不画。
 * @param props - 数据五态与界面语言。
 * @returns 章元素或 null。
 */
export function StatusChip(props: {
  readonly data?: HomeCardData;
  readonly locale?: string;
}): ReactElement | null {
  const dictionary = props.locale === 'en' ? DICT_EN : DICT_ZH;
  const chip = chipOf(props.data, (key) => dictionary[key]);
  if (chip === undefined) return null;
  return createElement('span', {
    className: 'dsh-invest-home-card-chip',
    'data-tone': chip.tone,
    title: chip.title,
    role: chip.tone === 'cached' ? 'status' : undefined,
  },
  createElement('span', { className: 'dsh-invest-home-card-chip-dot', 'aria-hidden': 'true' }),
  createElement('span', { className: 'dsh-invest-home-card-chip-text' }, chip.label));
}
