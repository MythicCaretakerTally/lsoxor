// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 榜单显示设置：逐类目/逐榜切换显示，勾选即写本地偏好。
 *
 * @module dsh-invest-home/client/rankings/settings
 */

import { createElement, type ReactElement } from 'react';
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type { DictKey } from '../i18nZh.ts';
import { localizedText } from './format.ts';
import type { RankingCategory } from './read.ts';
import { toggleId, type RankingDisplayPrefs } from './prefs.ts';

/** 设置弹窗 props。 */
export interface RankingSettingsProps {
  readonly categories: readonly RankingCategory[];
  readonly prefs: RankingDisplayPrefs;
  readonly onChange: (prefs: RankingDisplayPrefs) => void;
  readonly onClose: () => void;
  readonly locale?: string;
  readonly t: (key: DictKey, params?: Record<string, string | number>) => string;
}

/** 一个开关按钮。 */
function Toggle(props: {
  readonly label: string;
  readonly checked: boolean;
  readonly className?: string;
  readonly onClick: () => void;
}): ReactElement {
  return createElement('button', {
    type: 'button',
    role: 'switch',
    'aria-checked': props.checked,
    className: `dsh-invest-home-ranking-settings-switch${props.className === undefined ? '' : ` ${props.className}`}`,
    onClick: props.onClick,
  }, createElement('span', { className: 'dsh-invest-home-ranking-settings-switch-label' }, props.label));
}

/** 榜单显示设置。 */
export function RankingSettings(props: RankingSettingsProps): ReactElement {
  const { categories, prefs, onChange, onClose, locale, t } = props;
  const body = createElement('div', { className: 'dsh-invest-home-ranking-settings' },
    categories.map((category) => createElement('section', {
      key: category.id,
      className: 'dsh-invest-home-ranking-settings-group',
    },
    createElement('div', { className: 'dsh-invest-home-ranking-settings-head' },
      createElement(Toggle, {
        label: localizedText(locale, category.label),
        checked: !prefs.hiddenCategories.includes(category.id),
        className: 'is-category',
        onClick: () => {
          onChange({
            ...prefs,
            hiddenCategories: toggleId(prefs.hiddenCategories, category.id),
          });
        },
      })),
    createElement('div', { className: 'dsh-invest-home-ranking-settings-list' },
      category.rankings.map((one) => createElement(Toggle, {
        key: one.entry.id,
        label: localizedText(locale, one.entry.label),
        checked: !prefs.hiddenRankings.includes(one.entry.id),
        onClick: () => {
          onChange({
            ...prefs,
            hiddenRankings: toggleId(prefs.hiddenRankings, one.entry.id),
          });
        },
      }))))));
  return createElement(Modal, {
    open: true,
    title: t('ranking.settings.title'),
    closeLabel: t('ranking.settings.done'),
    onClose,
    className: 'dsh-invest-home-ranking-settings-dialog',
    footer: createElement('div', { className: 'dsh-invest-home-ranking-settings-foot' },
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-home-ranking-settings-done',
        onClick: onClose,
      }, t('ranking.settings.done'))),
  }, body);
}
