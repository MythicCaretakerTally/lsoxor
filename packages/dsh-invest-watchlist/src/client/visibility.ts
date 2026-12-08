// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 面板可见性(自选包内的一份)。
 *
 * 为什么不复用核心的 `dsh-invest/client` 导出:客户端插件是按包**各自打包**的,
 * 引用另一个插件的入口会把它的整个模块图(React 之外的图表栈、宿主的单例状态)
 * 再求值一遍 —— 那份单例状态会变成两份。核心侧有同一个实现
 * (`packages/dsh-invest/src/client/panel-visibility.ts`),两边都短,重复这点代码比
 * 共享模块状态便宜。
 *
 * @module dsh-invest-watchlist/client/visibility
 */

/** 可见性面。 */
export interface PanelVisibility {
  isVisible(): boolean;
  subscribe(listener: (visible: boolean) => void): () => void;
  dispose(): void;
}

/**
 * 观察一个元素的可见性。
 * @param element - 取当前挂载元素;还没挂时返回 null。
 * @returns 可见性面。
 */
export function observePanelVisibility(element: () => HTMLElement | null): PanelVisibility {
  const listeners = new Set<(visible: boolean) => void>();
  let intersecting = true;
  let disposed = false;
  let observer: IntersectionObserver | undefined;
  let observed: HTMLElement | null = null;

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
        /* 一个订阅者抛错不该让其余的收不到 */
      }
    }
  };

  const intersect = (visible: boolean): void => {
    if (visible === intersecting) return;
    intersecting = visible;
    notify();
  };

  const attach = (): void => {
    if (disposed) return;
    const node = element();
    if (node === observed) return;
    observer?.disconnect();
    observed = node;
    if (node === null || typeof IntersectionObserver !== 'function') {
      intersect(true);
      return;
    }
    observer = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1];
      if (last !== undefined) intersect(last.isIntersecting);
    });
    observer.observe(node);
  };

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
