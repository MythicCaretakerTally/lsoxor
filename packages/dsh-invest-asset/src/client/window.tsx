// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `asset:overview` 工作台窗口。
 *
 * 窗口与资产页是**同一个** `AssetSurface`。差别有两处：
 *
 * - 窗口带 `win.visible`(最小化时停订阅)。
 * - 窗口只有作用域**id**(`WindowComponentProps.scope`),没有工作区路径,所以它不带
 *   `workspace`：订阅按宿主默认解析，缓存键落到空串。其余入口(实盘、标的详情、
 *   空态引导)都由 `props.invest` 接上，和页面一致。
 *
 * @module dsh-invest-asset/client/window
 */

import { createElement, useMemo, type ReactElement } from 'react';
import type {
  InvestPortfoliosApi,
  InvestQuotesApi,
  WindowComponentProps,
} from 'dsh-invest/client/service';
import { AssetSurface } from './components/asset-surface.tsx';
import { EXECUTOR_SESSION_PAGE, LIVE_EXECUTOR_SESSION_ID } from './constants.ts';
import { createLiveSessionApi, type LiveSessionApi } from './live-session-api.ts';
import type { LocaleSource } from './viewkit.ts';
import type { AssetSettingsStore } from './settings.ts';

/** 窗口组件需要的额外依赖。 */
export interface AssetWindowDeps {
  readonly localeSource: LocaleSource;
  readonly settings: AssetSettingsStore;
  /** 组合订阅面；缺席时窗口显示订阅不可用。 */
  readonly portfolios?: InvestPortfoliosApi;
  /** 现价订阅面；缺席时用宿主快照里的标记价。 */
  readonly quotes?: InvestQuotesApi;
  readonly onNotify?: (message: string) => void;
  /** 实盘面；缺省由窗口按自己的会话 id 现造（测试/宿主可注入）。 */
  readonly liveSession?: LiveSessionApi;
}

/**
 * 造窗口组件。
 * @param deps - 语言/偏好/通知。
 * @returns 组件。
 */
export function makeAssetWindow(
  deps: AssetWindowDeps,
): (props: WindowComponentProps) => ReactElement {
  return function AssetWindow(props: WindowComponentProps): ReactElement {
    const { invest, scope, win } = props;
    const preferences = invest.features.includes('preferences') ? invest.preferences : undefined;
    const liveSession = useMemo(() => deps.liveSession ?? createLiveSessionApi({
      sessionId: () => scope.sessionId ?? undefined,
    }), [deps.liveSession, scope.sessionId]);
    return createElement(AssetSurface, {
      localeSource: deps.localeSource,
      settings: deps.settings,
      visible: win.visible,
      liveSession,
      ...(scope.sessionId === null ? {} : { sessionId: scope.sessionId }),
      ...(deps.portfolios === undefined ? {} : { portfolios: deps.portfolios }),
      ...(deps.quotes === undefined ? {} : { quotes: deps.quotes }),
      ...(deps.onNotify === undefined ? {} : { onNotify: deps.onNotify }),
      ...(preferences === undefined ? {} : {
        // 窗口层挂在右栏 tab 的 overlay 上，所以请求也归那个席位。
        onConnectAccount: () => { preferences.open('trading', 'tab'); },
      }),
      onOpenExecutorSession: () => {
        invest.pages?.open({
          kind: EXECUTOR_SESSION_PAGE,
          params: { executorSessionId: LIVE_EXECUTOR_SESSION_ID },
        });
      },
      onOpenInstrument: (target) => {
        void invest.instrumentDetail?.open(target);
      },
      onRestartGuide: () => { invest.onboarding.request(); },
    });
  };
}
