// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * jsdom 与 React 的测试环境准备。
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = function scrollIntoView(): void {
    /* jsdom 没有布局 */
  };
}

// jsdom 没有 ResizeObserver;Grid 替身与布局代码都可能碰它。
if (typeof globalThis.ResizeObserver === 'undefined') {
  class FakeResizeObserver {
    observe(): void { /* noop */ }
    unobserve(): void { /* noop */ }
    disconnect(): void { /* noop */ }
  }
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
}

// Node 25 自带一个实验性 `localStorage`（没有 clear/setItem），会遮住 jsdom 的实现。
// 浏览器半的用例要的是 jsdom 那份完整的 Storage。
function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear() { values.clear(); },
    getItem(key: string) { return values.get(key) ?? null; },
    key(index: number) { return [...values.keys()][index] ?? null; },
    removeItem(key: string) { values.delete(key); },
    setItem(key: string, value: string) { values.set(key, String(value)); },
  };
}

if (typeof window !== 'undefined') {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    const current = window[name] as Storage | undefined;
    const storage = current !== undefined && typeof current.removeItem === 'function' ? current : memoryStorage();
    Object.defineProperty(window, name, { value: storage, configurable: true });
    Object.defineProperty(globalThis, name, { value: storage, configurable: true });
  }
}
