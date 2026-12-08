// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 偏好对话框的宿主：每个席位最多一份。
 *
 * 对话框本体是 `SettingsDialog`（读设置 / 存设置 / 交易账户），这里只做三件事：
 *
 * 1. 订阅 `ctx.invest.preferences` 的打开请求；
 * 2. 只画**开给自己这一席**的请求。左右两个席位（右侧栏 tab 与左侧栏全局面板）
 *    可能同时挂着 `InvestTab`，而设置按工作区读写，所以请求里带席位——两个宿主
 *    各认各的，同时挂载也只会有一份 `Modal`；
 * 3. 关闭时把请求收回 store，让另一席的宿主也同步收起（对话框自己负责 Esc / 遮罩）。
 *
 * 没有请求面（老核心）时什么都不画，入口由调用方按 `features` 隐藏。
 *
 * @module dsh-invest/client/components/preferences-host
 */

import {
  createElement,
  useCallback,
  useSyncExternalStore,
  type ReactElement,
} from 'react';
import type { PageSeat } from '../../shared/pages.ts';
import type { Translate } from '../i18n.ts';
import { currentInvestService } from '../invest/current.ts';
import { CLOSED_PREFERENCES, type InvestPreferencesApi } from '../invest/preferences.ts';
import type { SettingsApi } from '../settings-api.ts';
import type { TradingApi } from '../trading-api.ts';
import { SettingsDialog } from './settings-dialog.tsx';

/** 宿主入参。 */
export interface PreferencesHostProps {
  /** 翻译函数。 */
  readonly t: Translate;
  /** 本宿主画在哪个席位；只画开给这个席位的请求。 */
  readonly seat: PageSeat;
  /** 请求面；缺省取本页的 `ctx.invest.preferences`（测试注入）。 */
  readonly api?: InvestPreferencesApi;
  /** 设置客户端；缺省取壳上的（测试注入）。 */
  readonly settingsApi?: SettingsApi;
  /** 交易运行时；缺省取壳上的。 */
  readonly trading?: TradingApi;
}

/**
 * 偏好对话框宿主。
 * @param props - 见 {@link PreferencesHostProps}。
 * @returns 没有打开请求、或请求不是开给这一席时什么都不画。
 */
export function PreferencesHost({ t, seat, api, settingsApi, trading }: PreferencesHostProps): ReactElement | null {
  const preferences = api ?? currentInvestService()?.preferences;
  const subscribe = useCallback(
    (listener: () => void) => preferences?.subscribe(listener) ?? (() => { /* 没有请求面 */ }),
    [preferences],
  );
  const getSnapshot = useCallback(
    () => preferences?.getSnapshot() ?? CLOSED_PREFERENCES,
    [preferences],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  if (preferences === undefined || !snapshot.open || snapshot.seat !== seat) return null;
  return createElement(SettingsDialog, {
    key: snapshot.tab,
    t,
    initialTab: snapshot.tab,
    ...(settingsApi === undefined ? {} : { api: settingsApi }),
    ...(trading === undefined ? {} : { trading }),
    onClose: () => { preferences.close(); },
  });
}
