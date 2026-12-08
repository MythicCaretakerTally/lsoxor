/**
 * jsdom 与 React 的测试环境准备。
 *
 * 由 `vitest.config.ts` 的 client 项目通过 `setupFiles` 引入。
 */

import { beforeEach } from 'vitest';
import { barsHistory } from '../../src/client/history/bars-store.ts';

/*
 * React 需要一个显式的 act 环境标志。没有它,每次 `act()` 都会打印
 * 「The current testing environment is not configured to support act(...)」,
 * 而且更新不会被同步刷新 —— 断言会随机地看到上一帧。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 31 会按媒体查询报告可悬停的精细指针，旧版一律 false。测试环境没有真实指针，
// 默认按「不能悬停」处理；需要悬停行为的用例自己 stub matchMedia。
Object.defineProperty(globalThis, 'matchMedia', {
  configurable: true,
  writable: true,
  value: (query: string): MediaQueryList => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => { /* 不看变化 */ },
    removeEventListener: () => { /* 不看变化 */ },
    addListener: () => { /* 旧内核 */ },
    removeListener: () => { /* 旧内核 */ },
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList,
});

// CodeMirror 的测量层会读 Range 的矩形;jsdom 只给了空实现,补成「零矩形」。
if (typeof Range !== 'undefined') {
  if (typeof Range.prototype.getClientRects !== 'function') {
    Range.prototype.getClientRects = function getClientRects(): DOMRectList {
      return { length: 0, item: () => null } as unknown as DOMRectList;
    };
  }
  if (typeof Range.prototype.getBoundingClientRect !== 'function') {
    Range.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
      return new DOMRect();
    };
  }
}

// jsdom 没有实现 scrollIntoView;界面里一旦用到它就会抛 "not a function"。
if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = function scrollIntoView(): void {
    /* jsdom 没有布局,滚动是空操作 */
  };
}

/**
 * 静默 WebSocket。
 *
 * 页面级 `apply` 现在会立即建连接。测试环境里没有宿主,所以默认实现必须**什么都不做**
 * (不触发 open/close):否则每个 apply 用例都会拨一条真连接,断线还会留下重连定时器。
 * 需要通道行为的用例自己注入 `WebSocketImpl`(见 tests/client/channel.spec.ts)。
 */
class SilentWebSocket {
  constructor(readonly url: string) {
    /* 只记录端点;不拨号 */
  }

  addEventListener(_type: string, _listener: (event: unknown) => void): void {
    /* 静默:不派发任何事件 */
  }

  send(_data: string): void {
    /* 静默 */
  }

  close(): void {
    /* 静默 */
  }
}

(globalThis as { WebSocket?: unknown }).WebSocket = SilentWebSocket;

/*
 * Node 25 自带一个全局 localStorage（在 `--localstorage-file` 缺路径时只有空壳，
 * 连 `clear` 都没有），而且会比 jsdom 的那份先挂在 global 上。测试需要的是
 * 可用的存储：优先用 jsdom 实现，没有就补一个内存版。
 */
if (typeof (globalThis as { localStorage?: { clear?: unknown } }).localStorage?.clear !== 'function') {
  const fromWindow = typeof window === 'undefined' ? undefined : window.localStorage;
  const store = new Map<string, string>();
  const memory = {
    get length() { return store.size; },
    clear() { store.clear(); },
    getItem(key: string) { return store.get(key) ?? null; },
    key(index: number) { return [...store.keys()][index] ?? null; },
    removeItem(key: string) { store.delete(key); },
    setItem(key: string, value: string) { store.set(key, String(value)); },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: typeof fromWindow?.clear === 'function' ? fromWindow : memory,
    configurable: true,
  });
}

/*
 * 页面历史库是模块级单例；用例之间不清会让「上一条用例拉到的 bars」进入下一条。
 * 测试环境没有 IndexedDB，清的是内存面。
 */
beforeEach(async () => { await barsHistory().clear(); });
