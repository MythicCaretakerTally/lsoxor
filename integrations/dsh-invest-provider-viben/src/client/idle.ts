// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 空闲调度。
 *
 * `warm` 只表示「这一页马上就到」，不是「现在就去请求」——立即预热等于把相邻页的
 * 请求并到首帧里。没有 `requestIdleCallback` 的环境（Safari、jsdom）退一个短定时。
 *
 * @module dsh-invest-provider-viben/client/idle
 */

/**
 * 空闲时跑一次。
 * @param fn - 要跑的事（已经由调用方守卫过「只跑一次」）。
 * @returns 取消函数：面板卸载后不该还有一次迟到的请求。
 */
export function onIdle(fn: () => void): () => void {
  const scope = globalThis as {
    requestIdleCallback?: (cb: () => void, options?: { timeout?: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  if (typeof scope.requestIdleCallback === 'function') {
    const handle = scope.requestIdleCallback(fn, { timeout: 800 });
    return () => { scope.cancelIdleCallback?.(handle); };
  }
  const timer = setTimeout(fn, 200);
  return () => { clearTimeout(timer); };
}
