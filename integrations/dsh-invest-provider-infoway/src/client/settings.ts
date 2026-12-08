// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半:在「设置 → 插件 → Infoway」的详情页上渲染**设置**。
 *
 * 宿主不会替已安装的插件画配置表单 —— 它只提供 `plugins.bundle.config` 席位与
 * `configForms` 服务。所以这里自己画:
 *
 *  - `apiKeyEnv` / `requestIntervalMs` / `catalogTtlMinutes` 三个字段来自 host 半
 *    的 `Config` schema(`configForms.get(包名)`),保存时由宿主写入 profile 的
 *    `config:`;下次请求立即生效(host 半每次请求重新读)。
 *  - API Key **不走 Config**(明文进 profile 不合适),而是写官方凭据域:与
 *    「投资 → 设置 → 数据源 → Infoway」那张卡是同一个后端
 *    (`POST /dsh-invest/provider-config/infoway`),密码框只显示「已配置/未配置」。
 *
 * 失败开放:`configForms` / `slots` 缺席或形状不符时什么都不挂,插件其余部分照常。
 *
 * @module dsh-invest-provider-infoway/client
 */

import { createElement, type ReactElement } from 'react';
import {
  SettingsForm,
  SettingsSecretField,
  SettingsValueField,
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
  type SettingsFieldState,
  type SettingsFormActions,
  type SettingsFormShell,
  type SettingsFormScope,
} from '@deepseek-ai/dsh-client-ui-primitives';
import { labels } from './labels.ts';
import type { SettingsApi } from './settings-api.ts';


/** 一个最小的可订阅快照;席位系统只要求 `getSnapshot` + `subscribe`。 */
interface Observable<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

/** 造一个只读快照。 */
function createObservable<T>(initial: T): { store: Observable<T>; set(value: T): void } {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    store: {
      getSnapshot: () => value,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
    set: (next) => {
      value = next;
      for (const listener of listeners) listener();
    },
  };
}

/** host 半 `Config` 的字段(settings section 里可编辑的那三个)。 */
export interface InfowayFields {
  apiKeyEnv: string;
  requestIntervalMs: number;
  catalogTtlMinutes: number;
}

/** 表单状态:三个普通字段 + 一个只写的 secret。 */
export interface InfowayFormState extends SettingsFormShell {
  apiKey: SettingsFieldState;
  apiKeyEnv: SettingsFieldState;
  requestIntervalMs: SettingsFieldState;
  catalogTtlMinutes: SettingsFieldState;
}

/** 隐藏的 Key 状态(是否已配置)。 */
export interface InfowaySecretState {
  configured: boolean;
}

/** 注入给组件的东西(`hooks` 会变成 `useInfowaySettings` / `useInfowaySecret`)。 */
export interface InfowaySettingsInjected extends SettingsFormActions {
  hooks: {
    infowaySettings: Observable<InfowayFormState>;
    infowaySecret: Observable<InfowaySecretState>;
  };
}

/** 组件拿到的 props(结构重述:不依赖宿主的槽位类型)。 */
export interface InfowaySettingsProps {
  readonly view?: 'summary' | 'page';
  readonly useInfowaySettings?: <T>(selector: (state: InfowayFormState) => T) => T;
  readonly useInfowaySecret?: <T>(selector: (state: InfowaySecretState) => T) => T;
  readonly edit?: (field: string, text: string) => void;
  readonly resetField?: (field: string) => void;
  readonly save?: () => void;
  readonly discard?: () => void;
}

/**
 * 造表单模型。
 * @param scope - 宿主的配置命名空间(`configForms.get(包名)`)。
 * @param api - 凭据域的读/写。
 * @returns 注入面与释放函数。
 */
export function createSettingsForm(
  scope: SettingsFormScope<InfowayFields>,
  api: SettingsApi,
): { inject(): InfowaySettingsInjected; dispose(): void } {
  const secret = createObservable<InfowaySecretState>({ configured: false });
  const form = new SettingsFormModel<InfowayFields>(
    scope,
    [settingsTextField('apiKeyEnv'), settingsNumberField('requestIntervalMs'), settingsNumberField('catalogTtlMinutes')],
    [{
      field: 'apiKey',
      write: async (text) => {
        const ok = await api.writeSecret(text);
        if (ok) secret.set({ configured: true });
        return ok;
      },
    }],
  );
  const state = form.bind(() => ({
    ...form.shell(),
    apiKey: form.field('apiKey'),
    apiKeyEnv: form.field('apiKeyEnv'),
    requestIntervalMs: form.field('requestIntervalMs'),
    catalogTtlMinutes: form.field('catalogTtlMinutes'),
  }));
  void api.readConfigured().then((configured) => { secret.set({ configured }); });
  return {
    inject: () => ({ hooks: { infowaySettings: state, infowaySecret: secret.store }, ...form.actions() }),
    dispose: () => { form.dispose(); },
  };
}

/**
 * `plugins.bundle.config` 的正文。
 * @param props - 视图、注入的表单状态与动作。
 * @returns 设置表单(或摘要一行)。
 */
export function InfowaySettings(props: InfowaySettingsProps): ReactElement | null {
  const copy = labels();
  const useForm = props.useInfowaySettings;
  const useSecret = props.useInfowaySecret;
  if (useForm === undefined || useSecret === undefined) return null;
  const state = useForm((value) => value);
  const secret = useSecret((value) => value);
  const disabled = !state.writable || state.saving;
  const edit = props.edit ?? (() => { /* 没有注入动作时不编辑 */ });
  const resetField = props.resetField ?? (() => { /* 同上 */ });
  const onSave = props.save ?? (() => { /* 同上 */ });
  const onDiscard = props.discard ?? (() => { /* 同上 */ });

  if (props.view === 'summary') {
    return createElement('span', { className: 'dsh-invest-infoway-settings-summary' },
      `${state.apiKeyEnv.text} · ${state.requestIntervalMs.text} ms · ${state.catalogTtlMinutes.text} min`);
  }
  const children = [
    createElement('h4', { className: 'dsh-invest-infoway-settings-title', key: 'title' }, copy.title),
    createElement(SettingsSecretField, {
      key: 'secret',
      id: 'dsh-invest-infoway-api-key',
      label: copy.apiKey,
      hint: copy.apiKeyHint,
      text: state.apiKey.text,
      configured: secret.configured,
      stateLabel: secret.configured ? copy.apiKeyConfigured : copy.apiKeyMissing,
      disabled,
      onEdit: (text: string) => { edit('apiKey', text); },
    }),
    ...[
      ['apiKeyEnv', copy.env, copy.envHint, false],
      ['requestIntervalMs', copy.interval, copy.intervalHint, true],
      ['catalogTtlMinutes', copy.ttl, copy.ttlHint, true],
    ].map(([field, label, hint, numeric]) => createElement(SettingsValueField, {
      key: field as string,
      id: `dsh-invest-infoway-${String(field)}`,
      label: label as string,
      hint: hint as string,
      text: state[field as 'apiKeyEnv' | 'requestIntervalMs' | 'catalogTtlMinutes'].text,
      overridden: state[field as 'apiKeyEnv' | 'requestIntervalMs' | 'catalogTtlMinutes'].overridden,
      invalid: state[field as 'apiKeyEnv' | 'requestIntervalMs' | 'catalogTtlMinutes'].invalid,
      overriddenLabel: copy.overridden,
      resetLabel: copy.reset,
      invalidLabel: copy.invalid,
      disabled,
      numeric: numeric === true,
      onEdit: (text: string) => { edit(field as string, text); },
      onReset: () => { resetField(field as string); },
    })),
  ];
  return createElement(SettingsForm, {
    labels: {
      unavailable: copy.unavailable,
      readOnly: copy.readOnly,
      saveFailed: copy.saveFailed,
      save: copy.save,
      saving: copy.saving,
    },
    state,
    onSave,
    onDiscard,
    children,
  });
}
