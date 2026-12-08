// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页账号:`dsh-invest-home` 的登录协议由 Token Plan 提供。
 *
 * 首页只画头像与账号弹层,登录态、登录表单与退出都来自本包的 store。注册只在
 * 站点完成,面板底部给「在网页注册」。
 *
 * @module dsh-invest-ai/client/account
 */

import { useSyncExternalStore, type ComponentType, type ReactElement } from 'react';
import type {
  InvestHomeAccountProps,
  InvestHomeAccountProtocol,
  InvestHomeAccountSnapshot,
} from 'dsh-invest-home/client/service';
import { failureText } from './format.ts';
import { boundTranslate, translateWith, type LocaleSource, type Translate } from './i18n.ts';
import { LoginForm } from './components/login-form.tsx';
import type { TokenPlanSnapshot, TokenPlanStore } from './store.ts';

/** 账号协议依赖。 */
export interface TokenPlanAccountDeps {
  readonly store: TokenPlanStore;
  readonly localeSource: LocaleSource;
}

/** store 快照 → 首页认识的登录态。 */
function snapshotOf(snapshot: TokenPlanSnapshot, t: Translate): InvestHomeAccountSnapshot {
  const status = snapshot.value;
  if (status.loggedIn) {
    const user = status.user;
    if (user === undefined || user.username === '') {
      return { status: 'unavailable', detail: t('account.noUser') };
    }
    return {
      status: 'authenticated',
      user: {
        id: String(user.id),
        name: user.displayName === undefined || user.displayName === '' ? user.username : user.displayName,
        handle: user.username,
      },
    };
  }
  if (snapshot.status === 'loading') return { status: 'loading' };
  if (snapshot.status === 'error') {
    return {
      status: 'unavailable',
      detail: failureText(t, snapshot.error ?? status.error?.code ?? 'server'),
    };
  }
  return { status: 'anonymous' };
}

/**
 * 造登录面板。
 * @param deps - store 与语言面。
 * @returns 首页账号弹层里的表单。
 */
function makeAuthPanel(deps: TokenPlanAccountDeps): ComponentType<InvestHomeAccountProps> {
  return function TokenPlanAuthPanel(props: InvestHomeAccountProps): ReactElement {
    const face = useSyncExternalStore(deps.localeSource.subscribe, deps.localeSource.getSnapshot);
    const snapshot = useSyncExternalStore(deps.store.subscribe, deps.store.getSnapshot);
    const t = boundTranslate(face);
    return <LoginForm t={t} status={snapshot.value} store={deps.store} onSignedIn={props.onSignedIn} />;
  };
}

/**
 * 造一个首页登录协议。
 * @param deps - store 与语言面。
 * @returns 协议。
 */
export function createTokenPlanAccount(deps: TokenPlanAccountDeps): InvestHomeAccountProtocol {
  return {
    id: 'dsh-invest-ai',
    order: 0,
    label: () => translateWith(deps.localeSource, 'account.label'),
    getSnapshot: () => snapshotOf(deps.store.getSnapshot(), boundTranslate(deps.localeSource.getSnapshot())),
    subscribe: deps.store.subscribe,
    AuthPanel: makeAuthPanel(deps),
    signOut: async () => {
      await deps.store.logout();
    },
    refresh: () => {
      void deps.store.refresh(true);
    },
  };
}
