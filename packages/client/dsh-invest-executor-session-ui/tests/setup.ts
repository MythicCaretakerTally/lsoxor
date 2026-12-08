// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { afterEach } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** jsdom 没有 PointerEvent 构造器；悬停用例只需要它冒泡到 React。 */
if (typeof globalThis.PointerEvent === 'undefined') {
  globalThis.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}

afterEach(() => { document.body.replaceChildren(); });
