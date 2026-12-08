// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * jsdom 与 React 的测试环境准备。
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = function scrollIntoView(): void {
    /* jsdom 没有布局 */
  };
}

/*
 * 投递目标组件会读一次宿主的会话清单；jsdom 里没有后端，统一回空表。
 * 需要断言请求本身的用例自己 stub fetch。
 */
if (typeof globalThis.fetch === 'function') {
  globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, value: { sessions: [] } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })) as typeof fetch;
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  class FakeResizeObserver {
    observe(): void { /* noop */ }
    unobserve(): void { /* noop */ }
    disconnect(): void { /* noop */ }
  }
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
}

if (typeof globalThis.AbortSignal !== 'undefined' && typeof AbortSignal.timeout !== 'function') {
  (AbortSignal as unknown as { timeout(ms: number): AbortSignal }).timeout = () => new AbortController().signal;
}

/*
 * Node 22 的全局 localStorage 在 jsdom 里会覆盖 window.localStorage，且没有
 * removeItem/clear。测试只需要一个内存实现，避免依赖运行时实验特性。
 */
if (typeof window !== 'undefined' && typeof window.localStorage?.removeItem !== 'function') {
  const entries = new Map<string, string>();
  const storage: Storage = {
    get length() { return entries.size; },
    clear: () => { entries.clear(); },
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => { entries.delete(key); },
    setItem: (key: string, value: string) => { entries.set(key, String(value)); },
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
}
