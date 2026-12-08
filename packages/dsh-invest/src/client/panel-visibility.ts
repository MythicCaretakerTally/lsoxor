// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 面板可见性:隐藏就停表,是这一层唯一要做的事。
 *
 * 为什么要自己观察:右侧栏 tab 与浮动窗口都在**同一个**可见窗口里,`document.hidden`
 * 永远是 false —— 用 `visibilityState` 判断「面板关了没」在 Electron 里根本答不对。
 * 真正说明问题的是「挂载的那个元素还在不在视口里、有没有尺寸」。
 *
 * 三条边界:
 *  1. **失败开放**:探测不了就当作可见。宁可多轮询一次,也不让界面看起来像坏了。
 *  2. **同步给初值**:`subscribe` 立刻回调一次,调用方不用自己先取一遍。
 *  3. **幂等 dispose**:两次卸载(热重载、tab 重进)不能各留一个 observer。
 *
 * @module dsh-invest/client/panel-visibility
 */

/**
 * 现在这一拍该不该发请求。
 *
 * 定时器**不拆**,只跳过这一拍:隐藏时拆、恢复时重建会让「多久刷新一次」取决于你
 * 什么时候切回来。没有 document 时算该发(失败开放,与可见性同一套纪律)。
 * @returns 文档可见时为 true。
 */
export function shouldPollNow(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden';
}

/** 可见性面。 */
export interface PanelVisibility {
  isVisible(): boolean;
  /** 订阅;回调立刻收到一次当前值。返回退订函数。 */
  subscribe(listener: (visible: boolean) => void): () => void;
  dispose(): void;
}

/** 构造参数。 */
export interface PanelVisibilityOptions {
  /** 传给 IntersectionObserver 的根边距;缺省 `0px`。 */
  readonly rootMargin?: string;
}

/**
 * 观察一个元素的可见性。
 * @param element - 取当前挂载元素(还没挂时返回 null);为 null 时只按文档/在线状态判断。
 * @param options - 观察参数。
 * @returns 可见性面。
 */
export function observePanelVisibility(
  element: () => HTMLElement | null,
  options: PanelVisibilityOptions = {},
): PanelVisibility {
  const listeners = new Set<(visible: boolean) => void>();
  let intersecting = true;
  let disposed = false;
  let observer: IntersectionObserver | undefined;
  let observed: HTMLElement | null = null;

  /** 文档可见且在线;没有 document(`SSR`/jsdom 之外)时都算可见。 */
  const environmentVisible = (): boolean => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    return true;
  };

  const current = (): boolean => !disposed && intersecting && environmentVisible();

  const notify = (): void => {
    if (disposed) return;
    const value = current();
    for (const listener of [...listeners]) {
      try {
        listener(value);
      } catch {
        // 一个订阅者抛错不该让其余的收不到。
      }
    }
  };

  const attach = (): void => {
    if (disposed) return;
    const node = element();
    if (node === observed) return;
    observer?.disconnect();
    observed = node;
    if (node === null || typeof IntersectionObserver !== 'function') {
      intersect(false);
      return;
    }
    observer = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last !== undefined) intersect(!last.isIntersecting);
    }, { rootMargin: options.rootMargin ?? '0px' });
    observer.observe(node);
  };

  /** 由 IO 驱动;抽出来是为了「没有 IO 时」也能置位。 */
  const intersect = (hidden: boolean): void => {
    const next = !hidden;
    if (next === intersecting) return;
    intersecting = next;
    notify();
  };

  // 文档可见性 / 在线状态的变化都要通知。
  const onEnvironmentChange = (): void => { notify(); };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onEnvironmentChange);
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onEnvironmentChange);
    window.addEventListener('blur', onEnvironmentChange);
    window.addEventListener('online', onEnvironmentChange);
    window.addEventListener('offline', onEnvironmentChange);
  }

  attach();

  return {
    isVisible: current,
    subscribe(listener) {
      listeners.add(listener);
      listener(current());
      // 每来一个订阅者都试着重新挂一次:React 的 ref 可能比第一次 attach 晚就位。
      attach();
      return () => { listeners.delete(listener); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      observer?.disconnect();
      observer = undefined;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onEnvironmentChange);
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onEnvironmentChange);
        window.removeEventListener('blur', onEnvironmentChange);
        window.removeEventListener('online', onEnvironmentChange);
        window.removeEventListener('offline', onEnvironmentChange);
      }
    },
  };
}
