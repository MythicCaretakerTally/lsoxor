(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * jsdom 缺少的浏览器能力：`ResizeObserver` 由 SwipePager / masonry 实测尺寸用。
 * 只补到「不抛错」，不对布局做任何断言。
 */

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void { /* jsdom 无布局 */ }
    unobserve(): void { /* jsdom 无布局 */ }
    disconnect(): void { /* jsdom 无布局 */ }
  } as unknown as typeof ResizeObserver;
}

if (typeof Element.prototype.scrollIntoView === 'undefined') {
  Element.prototype.scrollIntoView = function scrollIntoView(): void { /* jsdom 无布局 */ };
}

if (typeof globalThis.PointerEvent === 'undefined') {
  globalThis.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}
