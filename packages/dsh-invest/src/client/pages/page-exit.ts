// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面栈给页面内部提供的退出口。
 *
 * 页面自己画的返回键只在正常渲染时存在；页面内部还有一层错误边界（执行会话）。
 * 那一层要能在页面崩掉时仍然退栈/回首页，所以退出口由页面栈直接放进 context，
 * 不要求页面再从服务单例里取一遍。
 *
 * @module dsh-invest/client/pages/page-exit
 */

import { createContext, useContext } from 'react';

/** 页面栈的退出口。 */
export interface PageExit {
  /** 退栈顶。 */
  readonly back: () => void;
  /** 清栈并回首页。 */
  readonly home: () => void;
}

/** 只有页面栈渲染的页面能读到；独立挂载的页面为 `undefined`。 */
export const PageExitContext = createContext<PageExit | undefined>(undefined);

/** @returns 本页所在的页面栈退出口。 */
export function usePageExit(): PageExit | undefined {
  return useContext(PageExitContext);
}
