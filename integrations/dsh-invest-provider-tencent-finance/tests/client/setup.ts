// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * jsdom 与 React 的测试环境准备。
 *
 * 卡片是纯展示组件：没有布局、没有 ResizeObserver 也应当可渲染。这里只补 jsdom
 * 缺的几样（React 的 act 环境标记、滚动、ResizeObserver），不装任何宿主 UI 替身。
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = function scrollIntoView(): void {
    /* jsdom 没有布局 */
  };
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  class FakeResizeObserver {
    observe(): void { /* noop */ }
    unobserve(): void { /* noop */ }
    disconnect(): void { /* noop */ }
  }
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
}
