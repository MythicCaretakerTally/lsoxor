// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主机设置页里的偏好卡片。
 *
 * 数据态约定与核心一致:**编辑面**在没读到值时只说「正在读取」,不把默认值画成
 * 「当前设置」;读不到时给可重试说明(这里由 `configForms` 的快照状态表达)。
 *
 * 控件用原生 `<select>`/`<input>`:不 value-import 宿主 UI 原语。
 *
 * @module dsh-invest-asset/client/components/settings-card
 */

import { createElement, type ReactElement } from 'react';
import { useAssetKit, type LocaleSource } from '../viewkit.ts';
import { useAssetSettings, type AssetSettingsStore } from '../settings.ts';

/** 卡片 props。 */
export interface SettingsCardProps {
  readonly settings: AssetSettingsStore;
  readonly localeSource: LocaleSource;
}

/** 一行。 */
function row(label: string, control: ReactElement): ReactElement {
  return createElement('label', {
    className: 'dsh-invest-asset-check',
    style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '3px 0' },
  }, createElement('span', null, label), control);
}

/**
 * 造一张偏好卡片。
 * @param settings - 偏好 store。
 * @param localeSource - 语言面。
 * @returns 组件。
 */
export function makeSettingsCard(
  settings: AssetSettingsStore,
  localeSource: LocaleSource,
): () => ReactElement {
  return function AssetSettingsCard(): ReactElement {
    const { t } = useAssetKit(localeSource);
    const state = useAssetSettings(settings);
    if (state.status === 'loading') {
      return createElement('div', { className: 'dsh-invest-asset-error' }, t('settings.loading'));
    }
    return createElement('div', { className: 'dsh-invest-asset-root', style: { padding: '10px' } },
      createElement('div', { className: 'dsh-invest-asset-title', style: { marginBottom: '6px' } }, t('settings.title')),
      row(t('settings.density'), createElement('select', {
        value: state.density,
        disabled: !state.writable,
        'aria-label': t('settings.density'),
        onChange: (event: { target: { value: string } }) => settings.set('density', event.target.value),
      },
      createElement('option', { value: 'comfortable' }, t('settings.densityComfortable')),
      createElement('option', { value: 'compact' }, t('settings.densityCompact')))),
      row(t('settings.defaultSlice'), createElement('select', {
        value: state.defaultSlice,
        disabled: !state.writable,
        'aria-label': t('settings.defaultSlice'),
        onChange: (event: { target: { value: string } }) => settings.set('defaultSlice', event.target.value),
      },
      createElement('option', { value: 'account' }, t('settings.sliceAccount')),
      createElement('option', { value: 'strategy' }, t('settings.sliceStrategy')))),
      row(t('settings.showReconciliation'), createElement('input', {
        type: 'checkbox',
        checked: state.showReconciliation,
        disabled: !state.writable,
        'aria-label': t('settings.showReconciliation'),
        onChange: (event: { target: { checked: boolean } }) => settings.set('showReconciliation', event.target.checked),
      })),
      createElement('div', { className: 'dsh-invest-asset-empty-hint' }, t('settings.showReconciliationHint')),
      state.status === 'unavailable'
        ? createElement('div', { className: 'dsh-invest-asset-empty-hint' }, t('settings.unavailable'))
        : null);
  };
}
