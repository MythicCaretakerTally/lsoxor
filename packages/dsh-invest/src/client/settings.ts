// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 本插件的用户偏好(浏览器半)。
 *
 * 偏好不住在这里 —— 真源是 host 半的 `Config`(见 `src/config.ts`),由
 * `ctx.configForms` 提供的 `dsh-invest` 命名空间承载。这个模块只做三件事:
 *
 *  1. 把宿主快照**再证一遍形状**并降级:读不懂的值退回默认值,永远不让一个
 *     配置问题把界面变成空白(失败开放);
 *  2. 提供一个可观察的 store 给 React(`useSyncExternalStore`);
 *  3. 写入走「先本地回显、再受围栏的写、被拒则回滚」——写失败不能留下一个
 *     只存在于屏幕上的假状态。
 *
 * 字段名与默认值都从 `src/shared/prefs.ts` 来,所以「host 校验的字段」与
 * 「客户端写的字段」不可能各写一份而悄悄分叉。
 * @module dsh-invest/client/settings
 */

import { useSyncExternalStore } from 'react';
import { DEFAULT_PREFS, PREF_FIELDS, type InvestPrefs } from '../shared/prefs.ts';
import { isUpdateChannel } from '../shared/update.ts';
import { asRecord } from './services.ts';
import type { SettingsScopeLike } from './types.ts';

export type { ExternalLinkOpening, PanelSwitch, SettingsField } from '../shared/prefs.ts';

/** 界面读到的偏好快照。 */
export interface InvestSettings extends InvestPrefs {
  /** `loading` 直到第一份 Host 分段到达;命名空间未被服务时为 `unavailable`。 */
  status: 'loading' | 'ready' | 'unavailable';
  writable: boolean;
}

/** 偏好 store。 */
export interface InvestSettingsStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): InvestSettings;
  /**
   * 绑定到 Host 的命名空间表单。
   * @param scope - 绑定到 `dsh-invest` 命名空间的表单。
   * @returns 解绑函数。
   */
  attach(scope: SettingsScopeLike): () => void;
  /**
   * 持久化一项偏好(先本地回显,再写)。
   *
   * resolve 时这次写入已经收场(成功,或被拒并已回滚);所以「写完再做下一件事」
   * 的调用方(切换更新通道后强制重查)不会看到宿主的旧值。
   * @param field - 字段名。
   * @param value - 新值(开关是布尔,下拉是字符串)。
   * @returns 写入收场后 resolve;不会被拒绝。
   */
  set(field: string, value: string | boolean): Promise<void>;
}

/** 可读的偏好子集(全是标量,所以浅比较就够)。 */
type Prefs = Partial<InvestPrefs>;

/**
 * 从任意值里捡出**认识**的偏好字段。
 *
 * 未知值一律**丢掉而不是报错**:一个过期或敌意的持久化值只该让那一项退回默认,
 * 不该让整个分段失败。
 * @param value - 宿主快照里的 `value`。
 * @returns 认出的偏好(可能为空)。
 */
export function prefsOf(value: unknown): Prefs {
  const record = asRecord(value);
  if (record === null) return {};
  const panelSwitch = record.panelSwitch;
  const pinToSidebar = record.pinToSidebar;
  const colorScheme = record.colorScheme;
  const externalLinkOpening = record.externalLinkOpening;
  const updateChannel = record.updateChannel;
  const experienceImprovement = record.experienceImprovement;
  return {
    ...(panelSwitch === 'switch' || panelSwitch === 'ask' ? { panelSwitch } : {}),
    ...(typeof pinToSidebar === 'boolean' ? { pinToSidebar } : {}),
    ...(colorScheme === 'cn' || colorScheme === 'intl' ? { colorScheme } : {}),
    ...(externalLinkOpening === 'browser' || externalLinkOpening === 'in-app' ? { externalLinkOpening } : {}),
    ...(isUpdateChannel(updateChannel) ? { updateChannel } : {}),
    ...(typeof experienceImprovement === 'boolean' ? { experienceImprovement } : {}),
  };
}

/**
 * 建立偏好 store。
 * @returns store 实例(全局一个,由 `apply` 持有)。
 */
export function createInvestSettings(): InvestSettingsStore {
  let state: InvestSettings = { ...DEFAULT_PREFS, status: 'loading', writable: false };
  let scope: SettingsScopeLike | undefined;
  const listeners = new Set<() => void>();

  /** 每个字段都是标量,所以浅比较就是 store 的身份判定。 */
  const unchanged = (a: InvestSettings, b: InvestSettings): boolean =>
    a.status === b.status
    && a.writable === b.writable
    && PREF_FIELDS.every((field) => a[field] === b[field]);

  const publish = (next: InvestSettings): void => {
    if (unchanged(state, next)) return;
    state = next;
    for (const listener of listeners) listener();
  };

  /** 把宿主快照同步进来。读不懂的字段保留当前值,而不是把界面清空。 */
  const sync = (bound: SettingsScopeLike): void => {
    let prefs: Prefs = {};
    let status: InvestSettings['status'] = 'loading';
    let writable = false;
    try {
      const snapshot = bound.getSnapshot();
      status = snapshot.status === 'ready' || snapshot.status === 'unavailable'
        ? snapshot.status
        : 'loading';
      writable = snapshot.writable;
      prefs = prefsOf(snapshot.value);
    } catch {
      /* 敌意/畸形的快照:保留当前状态,别让它抛进 React 的渲染路径 */
    }
    publish({
      ...state,
      ...prefs,
      status,
      writable,
    });
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => state,
    attach(bound) {
      scope = bound;
      sync(bound);
      const unsubscribe = bound.subscribe(() => { sync(bound); });
      return () => {
        unsubscribe();
        // 解绑之后到达的写入不得再落进一个已死的表单。
        if (scope === bound) scope = undefined;
      };
    },
    async set(field, value) {
      publish({ ...state, ...prefsOf({ [field]: value }) });
      const bound = scope;
      if (bound === undefined) return;
      // 传输失败时这个 promise 会 **reject**,所以绝不能让它悬着:
      // 回滚到宿主的真值,被拒的写入会通过订阅自行收敛。
      try {
        await bound.set(field, value);
      } catch {
        sync(bound);
      }
    },
  };
}

/**
 * 订阅偏好快照。
 * @param store - 偏好 store。
 * @returns 当前快照。
 */
export function useInvestSettings(store: InvestSettingsStore): InvestSettings {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
