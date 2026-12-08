// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:把「交易动态」页签注入执行会话的页签条。
 *
 * ## 为什么可以不改核心
 *
 * `dsh-invest-executor-ui` 的注册表挂在 `globalThis` 的 Symbol 上:provider / 子插件
 * 的 client bundle 与核心的 client bundle 各自打包同一个包,却在运行期共享同一张表。
 * 本插件只做三件事:注册页签、注册字典、注入样式。页签正文拿到的 `view` /
 * `selectedAccountIds` / `stats` 由 session-ui 在轮询时传入,所以这里不取数、不轮询。
 *
 * ## 语言
 *
 * 语言服务可能晚到或不存在:动态 `ctx.inject(['locale'])` + 形状再证,缺席时回退
 * 本地字典。页签标题是**注册时求值**的字符串,所以语言切换时要重注册一次
 * (同一个组件身份,React 不会重挂,筛选状态不丢)。
 *
 * @module dsh-invest-executor-context/client
 */

import {
  executorSessionTabs,
  executorTradeSections,
  registerExecutorSessionTab,
  registerExecutorTradeSection,
  type ExecutorSessionTabProps,
} from 'dsh-invest-executor-ui';
import { createElement, type ReactElement } from 'react';
import { ActionsTab } from './components/actions-tab.tsx';
import { DynamicsTab } from './components/dynamics-tab.tsx';
import { ACTIONS_TAB_ID, ACTIONS_TAB_ORDER, TAB_ID, TAB_ORDER } from './constants.ts';
import { createLocaleHub, DICT_EN, DICT_ZH, localeFaceOf, NAMESPACE } from './i18n.ts';
import { ensureDynamicsStyles } from './styles.ts';
import type { ClientCtx } from './types.ts';

/** Cordis 插件名(宿主 loader 诊断用)。 */
export const name = 'dsh-invest-executor-context';

/**
 * 浏览器半入口。
 * @param ctx - 浏览器插件上下文。
 */
export function apply(ctx: ClientCtx): void {
  ensureDynamicsStyles();
  const hub = createLocaleHub();
  // 组件身份只造一次:语言切换重注册时 React 不会把整棵子树重挂。
  const DynamicsSection = (props: ExecutorSessionTabProps): ReactElement => createElement(DynamicsTab, { ...props, hub, embedded: true });
  const Actions = (props: ExecutorSessionTabProps): ReactElement => createElement(ActionsTab, { ...props, hub });

  const register = (): (() => void) => {
    const contributions = [
      { id: ACTIONS_TAB_ID, label: hub.t('executor.actions.contextTab'), order: ACTIONS_TAB_ORDER, component: Actions },
    ];
    const disposers: Array<() => void> = [];
    for (const contribution of contributions) {
      if (executorSessionTabs().some((entry) => entry.id === contribution.id)) continue;
      try {
        disposers.push(registerExecutorSessionTab(contribution));
      } catch (error) {
        console.warn(`[${name}] 页签注册被拒:${String(error)}`);
      }
    }
    return () => {
      for (const dispose of disposers.reverse()) dispose();
    };
  };

  const mount = (): (() => void) => {
    let dispose: (() => void) | undefined;
    let disposeSection: (() => void) | undefined;
    if (!executorTradeSections().some((entry) => entry.id === TAB_ID)) {
      try {
        disposeSection = registerExecutorTradeSection({ id: TAB_ID, order: TAB_ORDER, component: DynamicsSection });
      } catch (error) {
        console.warn(`[${name}] 交易详情区块注册被拒:${String(error)}`);
      }
    }
    const sync = (): void => {
      if (typeof dispose === 'function') dispose();
      dispose = register();
    };
    sync();
    // 语言面到达/切换 → 用新语言重注册标题(同 id,先撤后注)。
    const offLocale = hub.subscribe(sync);
    return () => {
      offLocale();
      if (typeof dispose === 'function') dispose();
      if (typeof disposeSection === 'function') disposeSection();
    };
  };

  if (typeof ctx.effect === 'function') ctx.effect(mount, `${name}: tabs`);
  else mount();

  if (typeof ctx.inject !== 'function') return;
  ctx.inject(['locale'], (injected) => {
    const face = localeFaceOf(injected.get('locale'));
    if (face === undefined) return;
    let disposeDict = (): void => { /* 未注册成功时无事可撤 */ };
    try {
      disposeDict = face.register(NAMESPACE, { zh: DICT_ZH, en: DICT_EN });
    } catch (error) {
      console.warn(`[${name}] 字典注册被拒(回退本地字典):${String(error)}`);
    }
    hub.attach(face);
    return () => {
      hub.attach(undefined);
      disposeDict();
    };
  });
}
