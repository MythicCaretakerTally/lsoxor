/**
 * 导航浮层 ↔ 图表页的切图请求。
 *
 * 浮层画在导航条里，而「先 flush 再切」的顺序只有图表页知道（`switchToChart`）。
 * 浮层写完图库索引后广播一个 slug；挂着的图表页接住它、走与标签条相同的切换
 * 路径。页面还没挂载时请求先存着，等它取走 —— 导航会紧接着把路径切过去。
 *
 * 用模块级订阅而不是 DOM 事件：两个席位（右栏 tab / 左栏全局面板）可能各挂一个
 * 图表页，它们应该都收到；DOM 事件同样能广播，但这里没有跨 window 的需求。
 *
 * @module dsh-invest/client/invest/chart-activation
 */

/** 一个等待图表页接手的 slug。 */
let pending: string | undefined;

/** 当前挂着的图表页监听器。 */
const listeners = new Set<(slug: string) => void>();

/**
 * 请求把图表页切到某张图。
 *
 * 没有监听器（页面还没挂载）时先记下来；{@link takePendingChartActivation} 会取走。
 * 监听器抛错要隔离：一个页面坏掉不该让浮层跟着不关。
 * @param slug - 目标图。
 */
export function requestChartActivation(slug: string): void {
  if (slug.trim() === '') return;
  if (listeners.size === 0) {
    pending = slug;
    return;
  }
  for (const listener of [...listeners]) {
    try {
      listener(slug);
    } catch {
      /* 图表页自己的错误由页面回答，浮层只负责把请求送到。 */
    }
  }
}

/**
 * 订阅切图请求。
 * @param listener - 收到目标 slug。
 * @returns 取消订阅。
 */
export function subscribeChartActivation(listener: (slug: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 取走「没有图表页时记下」的请求。
 * @returns 待处理的 slug；没有就是 undefined。
 */
export function takePendingChartActivation(): string | undefined {
  const slug = pending;
  pending = undefined;
  return slug;
}
