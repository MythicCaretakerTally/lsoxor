/**
 * 宿主机设置页里的偏好卡片。
 *
 * 数据态约定与核心一致:**编辑面**在没读到值时只说「正在读取」,不把默认值画成
 * 「当前设置」;读不到时给可重试说明(这里由 `configForms` 的快照状态表达)。
 *
 * 控件用原生 `<select>`/`<input>`:不 value-import 宿主 UI 原语(依赖它会让 harness
 * 的插件兼容预检开始审查本插件)。
 *
 * @module dsh-invest-watchlist/client/components/settings-card
 */

import { createElement, type ReactElement } from 'react';
import { useWatchlistKit, type LocaleSource } from '../viewkit.ts';
import { useWatchlistSettings, type WatchlistSettingsStore } from '../settings.ts';

/** 卡片 props。 */
export interface SettingsCardProps {
  readonly settings: WatchlistSettingsStore;
  readonly localeSource: LocaleSource;
}

/** 一行。 */
function row(label: string, control: ReactElement): ReactElement {
  return createElement('label', {
    className: 'dsh-invest-watchlist-check',
    style: { justifyContent: 'space-between', gap: '10px' },
  }, createElement('span', null, label), control);
}

/**
 * 造一张偏好卡片。
 * @param settings - 偏好 store。
 * @param localeSource - 语言面。
 * @returns 组件。
 */
export function makeSettingsCard(
  settings: WatchlistSettingsStore,
  localeSource: LocaleSource,
): () => ReactElement {
  return function WatchlistSettingsCard(): ReactElement {
    const { t } = useWatchlistKit(localeSource);
    const state = useWatchlistSettings(settings);
    if (state.status === 'loading') {
      return createElement('div', { className: 'dsh-invest-watchlist-error' }, t('settings.loading'));
    }
    return createElement('div', { className: 'dsh-invest-watchlist-root', style: { padding: '10px' } },
      createElement('div', { className: 'dsh-invest-watchlist-title', style: { marginBottom: '6px' } }, t('settings.title')),
      row(t('settings.refreshSec'), createElement('input', {
        type: 'number',
        min: 1,
        max: 300,
        value: state.refreshSec,
        disabled: !state.writable,
        'aria-label': t('settings.refreshSec'),
        onChange: (event: { target: { value: string } }) => settings.set('refreshSec', Number(event.target.value)),
      })),
      createElement('div', { className: 'dsh-invest-watchlist-hint' }, t('settings.refreshSecHint')),
      row(t('settings.density'), createElement('select', {
        value: state.density,
        disabled: !state.writable,
        'aria-label': t('settings.density'),
        onChange: (event: { target: { value: string } }) => settings.set('density', event.target.value),
      },
      createElement('option', { value: 'comfortable' }, t('settings.densityComfortable')),
      createElement('option', { value: 'compact' }, t('settings.densityCompact')))),
      row(t('settings.colorScheme'), createElement('select', {
        value: state.colorScheme,
        disabled: !state.writable,
        'aria-label': t('settings.colorScheme'),
        onChange: (event: { target: { value: string } }) => settings.set('colorScheme', event.target.value),
      },
      createElement('option', { value: 'cn' }, t('settings.colorSchemeCn')),
      createElement('option', { value: 'intl' }, t('settings.colorSchemeIntl')))),
      row(t('settings.defaultGroup'), createElement('input', {
        type: 'text',
        value: state.defaultGroup,
        disabled: !state.writable,
        'aria-label': t('settings.defaultGroup'),
        onChange: (event: { target: { value: string } }) => settings.set('defaultGroup', event.target.value),
      })),
      state.status === 'unavailable'
        ? createElement('div', { className: 'dsh-invest-watchlist-hint' }, t('settings.unavailable'))
        : null);
  };
}
