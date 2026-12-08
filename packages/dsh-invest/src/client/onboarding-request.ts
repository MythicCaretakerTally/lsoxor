/**
 * 「现在把引导打开」的请求面。
 *
 * 弹窗的自动出现由全局状态决定；这个 store 只处理**用户主动重开**：首页空态、
 * 自选空态、设置卡片各有一个入口，它们跨包，不能各自去改弹窗的 React 状态。
 * 所以把请求放在 `ctx.invest.onboarding` 上，由弹窗订阅。
 *
 * 快照引用保持稳定（`useSyncExternalStore` 的契约）：只有第一次 request 换对象。
 *
 * @module dsh-invest/client/onboarding-request
 */

/** 引导请求面。 */
export interface OnboardingRequest {
  /** 请求打开引导弹窗（重复调用也通知，用户点了就该有反应）。 */
  request(): void;
  /** 当前快照；引用稳定。 */
  getSnapshot(): { readonly open: boolean };
  /** 订阅请求。 */
  subscribe(listener: () => void): () => void;
}

/**
 * 造一个请求 store。
 * @returns 请求面。
 */
export function createOnboardingRequest(): OnboardingRequest {
  const snapshot = { open: false } as { open: boolean };
  let published: { readonly open: boolean } = snapshot;
  const listeners = new Set<() => void>();

  return {
    request() {
      if (!snapshot.open) {
        snapshot.open = true;
        published = { open: true };
      }
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          // 单个订阅者抛错不连累其它入口。
        }
      }
    },
    getSnapshot: () => published,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
