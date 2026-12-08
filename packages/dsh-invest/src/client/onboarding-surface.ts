// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 引导表单的跨组件投影：页面栈整页由 core 注册，挂载在 `ShellBody` 里，
 * 而状态/提交逻辑在 `OnboardingHost`（tab 根）里。两者不在同一棵子树里传 props，
 * 所以用一个很小的外部 store 把「当前表单入参 + 关闭动作」投给页面。
 *
 * 只有 `OnboardingHost` 写；`OnboardingPage` 读。宿主卸载时清掉，避免页面读到上一条。
 *
 * @module dsh-invest/client/onboarding-surface
 */

import type { OnboardingFormProps } from './components/onboarding-dialog.tsx';

/** 页面能拿到的引导表单面。 */
export interface OnboardingFlowValue extends OnboardingFormProps {
  /** 页面 header 的返回：按表单当前选择写 dismissed 再退栈。 */
  readonly onClose: () => void;
}

let current: OnboardingFlowValue | undefined;
const listeners = new Set<() => void>();

/** 发布当前表单面；`undefined` 表示没有可画的引导。 */
export function setOnboardingFlow(next: OnboardingFlowValue | undefined): void {
  current = next;
  for (const listener of [...listeners]) listener();
}

/** 只在当前值仍是 `value` 时清空（宿主卸载用）。 */
export function clearOnboardingFlow(value: OnboardingFlowValue | undefined): void {
  if (current !== value) return;
  setOnboardingFlow(undefined);
}

/** 读当前表单面。 */
export function onboardingFlow(): OnboardingFlowValue | undefined {
  return current;
}

/** 订阅表单面变化。 */
export function subscribeOnboardingFlow(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
