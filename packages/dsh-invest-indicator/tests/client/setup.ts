/** jsdom 与 React 的测试环境准备。 */
import { beforeEach } from 'vitest';
import { clearIndicatorCache } from '../../src/client/picker/cache.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof (globalThis as { localStorage?: { clear?: unknown } }).localStorage?.clear !== 'function') {
  const store = new Map<string, string>();
  const memory = {
    get length() { return store.size; },
    clear() { store.clear(); },
    getItem(key: string) { return store.get(key) ?? null; },
    key(index: number) { return [...store.keys()][index] ?? null; },
    removeItem(key: string) { store.delete(key); },
    setItem(key: string, value: string) { store.set(key, String(value)); },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: memory, configurable: true });
}

beforeEach(() => { localStorage.clear(); clearIndicatorCache(); });
