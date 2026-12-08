// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把宿主推来的 `view` 请求落成页面栈里的整页。
 *
 * 宿主在「创建执行会话成功」之后会推一条 `ViewRequest`(见 `shared/actions.ts` 与
 * `host/trading/reveal.ts`)。落点必须是**页面栈**:底页换内容不会播放入场动画,
 * 用户的视线也没有「这一页是从右边推进来的」这个线索。只有 `pages.open` 会经过
 * `PageStackView` 的 `AnimatePresence`。
 *
 * 这里刻意只认 `executor-session`:先把一条真实的自动展示做通。别的 kind 先
 * 静默忽略 —— 比拿一个半懂的 params 去 open 一个页面安全。
 *
 * @module dsh-invest/client/view-request
 */

import type { ViewRequest } from '../shared/actions.ts';
import { EXECUTOR_SESSION_PAGE } from '../shared/pages.ts';
import type { InvestPagesApi } from './invest/pages.ts';

/** 一次展示请求的落点。 */
export interface ViewApplied {
  /** 页面栈有没有真的压入新的一页。已经开着同一页时为 false(不重播动画)。 */
  readonly opened: boolean;
}

/**
 * 把一条视图请求应用成页面栈里的整页。
 *
 * 已经有同一个执行会话的整页时**不再压第二页**:重复压栈会让同一页在栈里出现
 * 两次,退栈一次还在原地,而且入场动画会在用户眼前重播一遍。已经开着就当作
 * 「已经在看」,什么都不做。
 * @param view - 宿主给的视图请求。
 * @param pages - 页面栈。
 * @returns 是否压入了新页;不认识的 kind/参数时为 false。
 */
export function applyViewRequest(view: ViewRequest, pages: InvestPagesApi): ViewApplied {
  if (view.kind !== EXECUTOR_SESSION_PAGE) return { opened: false };
  const raw = view.params?.['executorSessionId'];
  const executorSessionId = typeof raw === 'string' && raw.trim() !== '' ? raw : undefined;
  if (executorSessionId === undefined) return { opened: false };
  const already = pages.stack().some((entry) => {
    if (entry.kind !== EXECUTOR_SESSION_PAGE) return false;
    const params = entry.params as { executorSessionId?: unknown } | undefined;
    return params?.executorSessionId === executorSessionId;
  });
  if (already) return { opened: false };
  pages.open({
    kind: EXECUTOR_SESSION_PAGE,
    params: { executorSessionId },
    title: view.title ?? executorSessionId,
  });
  return { opened: true };
}
