// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `onboarding` 页面（D-18）：窄屏下首跑引导走页面栈，而不是弹窗。
 *
 * 页面只做壳：`PageHeader` + 共享的 `OnboardingForm`。状态与提交仍在
 * `OnboardingHost`，经 `onboarding-surface` 投影进来；页面卸载不会改引导状态，
 * 用户点 header 返回 / Esc 才写 dismissed。
 *
 * @module dsh-invest/client/pages/onboarding-page
 */

import { createElement, useSyncExternalStore, type ReactNode } from 'react';
import type { PageRenderProps } from '../invest/pages.ts';
import { PageHeader } from './page-header.tsx';
import { OnboardingForm } from '../components/onboarding-dialog.tsx';
import {
  onboardingFlow,
  subscribeOnboardingFlow,
  type OnboardingFlowValue,
} from '../onboarding-surface.ts';

/** 订阅宿主投影过来的表单面。 */
function useOnboardingFlow(): OnboardingFlowValue | undefined {
  return useSyncExternalStore(subscribeOnboardingFlow, onboardingFlow, onboardingFlow);
}

/**
 * 引导整页。没有宿主投影时什么都不画（只有宿主会 open 这一页）。
 * @param _props - 页面栈入参；本页不需要 params。
 * @returns 页面元素。
 */
export function OnboardingPageView(_props: PageRenderProps<unknown>): ReactNode {
  const flow = useOnboardingFlow();
  if (flow === undefined) return null;
  const { onClose, ...form } = flow;
  return createElement('div', {
    className: 'dsh-invest-onboarding-page',
    'data-testid': 'onboarding-page',
    onKeyDownCapture: (event: { key: string; defaultPrevented: boolean; preventDefault: () => void }) => {
      /*
       * Esc 默认会被 PageStackView 直接退栈，那样不会写 dismissed；这里先接管，
       * 让「返回」和 Later 走同一条状态写。菜单/Modal 已经 preventDefault 的不抢。
       */
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    },
  },
  createElement(PageHeader, {
    title: flow.t('onboarding.title'),
    back: onClose,
    t: flow.t,
  }),
  createElement('div', { className: 'dsh-invest-onboarding-page-body' },
    createElement(OnboardingForm, { ...form, variant: 'page' })));
}
