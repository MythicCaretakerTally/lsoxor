// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「打开偏好对话框」的请求面（`ctx.invest.preferences`）。
 *
 * 对话框的宿主按席位各挂一份（见 `components/preferences-host.tsx`），同一时刻
 * 只有发请求的那一席会画。入口分散在各个一级页面里：图表页、策略页、资产页都
 * 可能让用户去补设置。页面不拥有对话框，只发出「打开哪一页、开在哪一席」的请求；
 * 宿主读完设置再画。
 *
 * 快照引用只在内容真的变化时换新（`useSyncExternalStore` 的契约）；重复 `open`
 * 也换对象，让已经挂着的宿主重新读一次页签。
 *
 * 请求带**席位**：左右两个席位可能同时挂着（左栏全局面板默认开），设置是
 * 按工作区读写的，对话框必须开在发请求的那一边，否则会拿另一边的会话去读写。
 *
 * @module dsh-invest/client/invest/preferences
 */

import type { PageSeat } from '../../shared/pages.ts';

/** 偏好对话框的页签；顺序即侧栏顺序。 */
export const PREFERENCES_TABS = [
  'general',
  'replay',
  'proxy',
  'providers',
  'trading',
  'about',
] as const;

/** 页签 id。 */
export type PreferencesTabId = (typeof PREFERENCES_TABS)[number];

/** 当前请求。 */
export interface PreferencesSnapshot {
  readonly open: boolean;
  readonly tab: PreferencesTabId;
  /** 要开在哪个席位；缺省右侧栏 tab。 */
  readonly seat: PageSeat;
}

/** 打开请求面。 */
export interface InvestPreferencesApi {
  /**
   * 请求打开偏好对话框。
   * @param tab - 停在哪个页签；缺省「通用」。
   * @param seat - 开在哪个席位；缺省右侧栏 tab。页面应传自己的席位。
   */
  open(tab?: PreferencesTabId, seat?: PageSeat): void;
  /** 请求关闭（对话框自己关掉时调用，让所有宿主同步收起）。 */
  close(): void;
  /** 当前请求；引用稳定。 */
  getSnapshot(): PreferencesSnapshot;
  /** 订阅请求。 */
  subscribe(listener: () => void): () => void;
}

/** 没有请求时的稳定快照（`useSyncExternalStore` 不能每次拿到新对象）。 */
export const CLOSED_PREFERENCES: PreferencesSnapshot = { open: false, tab: 'general', seat: 'tab' };

/**
 * 造一个请求 store。
 * @returns 请求面。
 */
export function createInvestPreferences(): InvestPreferencesApi {
  let snapshot: PreferencesSnapshot = CLOSED_PREFERENCES;
  const listeners = new Set<() => void>();

  const publish = (next: PreferencesSnapshot): void => {
    snapshot = next;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // 单个订阅者抛错不连累其它入口。
      }
    }
  };

  return {
    open(tab = 'general', seat = 'tab') {
      publish({ open: true, tab, seat });
    },
    close() {
      if (!snapshot.open) return;
      publish({ open: false, tab: snapshot.tab, seat: snapshot.seat });
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
